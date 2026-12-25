//! rekordbox's beat grid of a track, for auto mix. Only reads; also how a file is found in rekordbox's library.

use rbl_anlz::phrase::SongStructure;
use serde::Serialize;
use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::Path;

const UNREADABLE: &str =
    "Auto mix can't read rekordbox's beat grids, so tracks are only crossfaded.";

const FEWEST_BEATS: usize = 32;

/// Opens rekordbox's library read-only, which works while rekordbox runs.
pub(crate) fn open_library(location: rbl_db::LibraryLocation) -> Result<rbl_db::Library, String> {
    rbl_db::Library::open(location, rbl_db::OpenMode::ReadOnly).map_err(|e| e.to_string())
}

/// The file itself (device and inode): rekordbox may spell its path differently (drive prefix, composed umlauts).
pub(crate) fn file_id(path: &str) -> Option<(u64, u64)> {
    fs::metadata(path).ok().map(|m| (m.dev(), m.ino()))
}

/// rekordbox's rows, given by their `FolderPath`, keyed by file instead. Rows whose file is gone are left out.
pub(crate) fn by_file<'a, T: 'a>(
    library: &'a rbl_db::Library,
    rows: Vec<(String, T)>,
) -> impl Iterator<Item = ((u64, u64), T)> + 'a {
    rows.into_iter().filter_map(move |(folder_path, row)| {
        Some((file_id(&library.real_folder_path(&folder_path))?, row))
    })
}

#[derive(Debug, PartialEq, Serialize)]
pub(crate) struct Beat {
    seconds: f64,
    /// The first beat of a bar.
    bar: bool,
}

/// A track's beats, and as indexes into them where its intro and outro are.
#[derive(Debug, PartialEq, Serialize)]
pub(crate) struct Grid {
    beats: Vec<Beat>,
    /// The first beat after the intro, 0 without one; `None` when rekordbox has no phrases.
    intro_end: Option<usize>,
    /// The outro's first beat and the one after its last, both the number of beats without one.
    outro: Option<(usize, usize)>,
}

/// The beats of a track as rekordbox has analysed them, `None` when it has no usable grid for it.
#[tauri::command(async)]
pub(crate) fn track_beats(path: String) -> Result<Option<Grid>, String> {
    beats_from(rbl_db::detect().map_err(|_| UNREADABLE)?, &path)
}

fn beats_from(location: rbl_db::LibraryLocation, path: &str) -> Result<Option<Grid>, String> {
    let share_root = location.share_root.clone();
    let library = open_library(location).map_err(|_| UNREADABLE)?;
    let analysis = analysis_path(&library, path).map_err(|_| UNREADABLE)?;
    Ok(analysis.and_then(|stored| grid(&share_root, &stored)))
}

/// `AnalysisDataPath` of the row for `path`.
fn analysis_path(library: &rbl_db::Library, path: &str) -> Result<Option<String>, String> {
    let mut rows: Vec<(String, String)> = library
        .connection()
        .prepare(
            "SELECT FolderPath, AnalysisDataPath FROM djmdContent
             WHERE rb_local_deleted = 0 AND FolderPath <> '' AND AnalysisDataPath <> ''",
        )
        .and_then(|mut stmt| {
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect()
        })
        .map_err(|e| e.to_string())?;
    // As spelled first, so that a large library isn't `stat`ed for every track.
    let spelled = rows
        .iter()
        .position(|(folder_path, _)| library.real_folder_path(folder_path) == path);
    if let Some(found) = spelled {
        return Ok(Some(rows.swap_remove(found).1));
    }
    let Some(wanted) = file_id(path) else {
        return Ok(None);
    };
    Ok(by_file(library, rows)
        .find(|(id, _)| *id == wanted)
        .map(|(_, analysis)| analysis))
}

/// The grid in the analysis file and the phrases in the one beside it, which are untrusted.
fn grid(share_root: &Path, stored: &str) -> Option<Grid> {
    let dat = rbl_anlz::resolve(share_root, stored).ok()?;
    let anlz = rbl_anlz::Anlz::read(&dat).ok()?;
    let beats = anlz.beat_grid()?;
    if beats.len() < FEWEST_BEATS || beats.windows(2).any(|w| w[1].time_ms <= w[0].time_ms) {
        return None;
    }
    let offset = f64::from(anlz.grid_offset().unwrap_or(0));
    let beats: Vec<Beat> = beats
        .iter()
        .map(|b| Beat {
            seconds: (f64::from(b.time_ms) + offset) / 1000.0,
            bar: b.beat_number == 1,
        })
        .collect();
    let structure = rbl_anlz::Anlz::read(&rbl_anlz::sibling(&dat, "EXT"))
        .ok()
        .and_then(|ext| ext.song_structure())
        .filter(|structure| !structure.phrases.is_empty());
    Some(Grid {
        intro_end: structure.as_ref().and_then(|s| intro_end(s, &beats)),
        outro: structure.as_ref().and_then(|s| outro(s, &beats)),
        beats,
    })
}

/// Phrases count beats from 1.
fn index(beat: u16) -> Option<usize> {
    usize::from(beat).checked_sub(1)
}

fn intro_end(structure: &SongStructure, beats: &[Beat]) -> Option<usize> {
    let phrases = &structure.phrases;
    match phrases.iter().position(|p| !p.label.starts_with("INTRO")) {
        Some(0) => Some(0),
        Some(after) => index(phrases[after].beat).filter(|end| *end < beats.len()),
        None => None,
    }
}

fn outro(structure: &SongStructure, beats: &[Beat]) -> Option<(usize, usize)> {
    let phrases = &structure.phrases;
    let first = phrases
        .iter()
        .rposition(|p| !p.label.starts_with("OUTRO"))
        .map_or(0, |before| before + 1);
    let Some(phrase) = phrases.get(first) else {
        return Some((beats.len(), beats.len()));
    };
    let start = index(phrase.beat)?;
    // The audio can go on after the last phrase, and the grid with it.
    let end = usize::from(structure.end_beat).min(beats.len());
    (start < end && beats[start].bar).then_some((start, end))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{temp_root, text};
    use rbl_db::{fixture, LibraryLocation};
    use std::path::PathBuf;

    /// A grid at 120 BPM whose first beat, at 100 ms, is the third of its bar.
    fn grid(count: u16) -> Vec<rbl_anlz::Beat> {
        (0..count)
            .map(|i| rbl_anlz::Beat {
                beat_number: (i + 2) % 4 + 1,
                tempo_x100: 12_000,
                time_ms: 100 + u32::from(i) * 500,
            })
            .collect()
    }

    fn dat(beats: &[rbl_anlz::Beat]) -> Vec<u8> {
        rbl_anlz::AnlzBuilder::new().beat_grid(beats).finish()
    }

    /// An `.EXT` with mid-mood phrases of (first beat, kind): 1 is an intro, 2 a verse, 10 an outro.
    fn ext(phrases: &[(u16, u16)], end_beat: u16) -> Vec<u8> {
        let mut raw = 24_u32.to_be_bytes().to_vec();
        raw.extend((phrases.len() as u16).to_be_bytes());
        raw.extend(2_u16.to_be_bytes());
        raw.extend([0; 6]);
        raw.extend(end_beat.to_be_bytes());
        raw.extend([0; 4]);
        for (i, (beat, kind)) in phrases.iter().enumerate() {
            let mut entry = [0_u8; 24];
            entry[0..2].copy_from_slice(&(i as u16 + 1).to_be_bytes());
            entry[2..4].copy_from_slice(&beat.to_be_bytes());
            entry[4..6].copy_from_slice(&kind.to_be_bytes());
            raw.extend(entry);
        }
        let section = rbl_anlz::Section::new(b"PSSI", raw[..20].to_vec(), raw[20..].to_vec());
        let mut anlz = rbl_anlz::parse(&dat(&grid(32))).unwrap();
        anlz.sections.push(section);
        anlz.to_bytes()
    }

    struct Fixture {
        root: PathBuf,
        location: LibraryLocation,
    }

    impl Fixture {
        fn new(name: &str) -> Self {
            let root = temp_root(name);
            fs::create_dir_all(root.join("_db")).unwrap();
            let location = fixture::build(&root.join("_db"), Default::default()).unwrap();
            Self { root, location }
        }

        /// A file in the library that rekordbox knows as `spelled`, with `analysis` as its `.DAT`.
        fn track(
            &self,
            index: usize,
            file: &str,
            spelled: &str,
            analysis: Option<&[u8]>,
        ) -> String {
            let path = self.root.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, "audio").unwrap();
            let spelled = text(&self.root.join(spelled));
            fixture::point_at_audio(&self.location, index, &spelled, 300).unwrap();
            let stored = format!("/PIONEER/USBANLZ/{index}/ANLZ0000.DAT");
            fixture::set_analysis_path(&self.location, index, &stored).unwrap();
            if let Some(bytes) = analysis {
                let dat = self.dat_path(index);
                fs::create_dir_all(dat.parent().unwrap()).unwrap();
                fs::write(dat, bytes).unwrap();
            }
            text(&path)
        }

        fn dat_path(&self, index: usize) -> PathBuf {
            self.location
                .share_root
                .join(format!("PIONEER/USBANLZ/{index}/ANLZ0000.DAT"))
        }

        fn grid(&self, path: &str) -> Option<Grid> {
            beats_from(self.location.clone(), path).unwrap()
        }

        fn beats(&self, path: &str) -> Option<Vec<Beat>> {
            self.grid(path).map(|grid| grid.beats)
        }
    }

    #[test]
    fn beats_have_the_grid_offset_added_and_bar_starts_marked() {
        let fixture = Fixture::new("beats-offset");
        let shifted = rbl_anlz::parse(&dat(&grid(32)))
            .unwrap()
            .with_grid_offset(25)
            .unwrap();
        let file = "Deep House/2019/a.mp3";
        let path = fixture.track(0, file, file, Some(&shifted));
        let beats = fixture.beats(&path).unwrap();
        assert_eq!(beats.len(), 32);
        let found: Vec<_> = beats[..3].iter().map(|b| (b.seconds, b.bar)).collect();
        assert_eq!(found, [(0.125, false), (0.625, false), (1.125, true)]);
        fs::remove_dir_all(fixture.root).unwrap();
    }

    #[test]
    fn beats_are_found_in_both_library_layouts_and_under_composed_umlauts() {
        let fixture = Fixture::new("beats-layouts");
        let analysis = dat(&grid(32));
        for (index, file, spelled) in [
            (0, "Deep House/2019/a.mp3", "Deep House/2019/a.mp3"),
            (1, "Pop/b.mp3", "Pop/b.mp3"),
            (2, "Pop/Lu\u{308}x.mp3", "Pop/L\u{fc}x.mp3"),
        ] {
            let path = fixture.track(index, file, spelled, Some(&analysis));
            assert_eq!(fixture.beats(&path).map(|b| b.len()), Some(32), "{file}");
        }
        fs::remove_dir_all(fixture.root).unwrap();
    }

    #[test]
    fn a_track_without_a_usable_grid_has_no_beats() {
        let fixture = Fixture::new("beats-none");
        let mut unsorted = grid(32);
        unsorted.swap(4, 5);
        let analysis = dat(&grid(32));
        let damaged = &analysis[..analysis.len() / 2];
        for (index, case, bytes) in [
            (0, "missing", None),
            (1, "damaged", Some(damaged)),
            (2, "too short", Some(&dat(&grid(31))[..])),
            (3, "unsorted", Some(&dat(&unsorted)[..])),
            (4, "no analysis", Some(&analysis[..])),
        ] {
            let file = format!("Pop/{index}.mp3");
            let path = fixture.track(index, &file, &file, bytes);
            if case == "no analysis" {
                fixture::set_analysis_path(&fixture.location, index, "").unwrap();
            }
            assert_eq!(fixture.beats(&path), None, "{case}");
        }
        let unknown = fixture.root.join("Pop/unknown.mp3");
        fs::write(&unknown, "audio").unwrap();
        assert_eq!(fixture.beats(&text(&unknown)), None, "not in rekordbox");
        assert_eq!(fixture.beats("/no/such/file.mp3"), None, "no file");
        fs::remove_dir_all(fixture.root).unwrap();
    }

    #[test]
    fn the_intro_and_outro_are_found_by_their_beats() {
        let fixture = Fixture::new("beats-phrases");
        let path = fixture.track(0, "Pop/a.mp3", "Pop/a.mp3", Some(&dat(&grid(128))));
        let phrases = |bytes: Option<&[u8]>| {
            let file = fixture.dat_path(0).with_extension("EXT");
            match bytes {
                Some(bytes) => fs::write(file, bytes).unwrap(),
                None => drop(fs::remove_file(file)),
            }
            let grid = fixture.grid(&path).unwrap();
            assert_eq!(grid.beats.len(), 128);
            (grid.intro_end, grid.outro)
        };
        let whole = ext(&[(1, 1), (19, 1), (35, 2), (67, 10), (83, 10)], 114);
        for (case, bytes, expected) in [
            ("no file", None, (None, None)),
            ("damaged", Some(&whole[..60]), (None, None)),
            ("both", Some(&whole[..]), (Some(34), Some((66, 114)))),
            (
                "neither",
                Some(&ext(&[(1, 2), (35, 2)], 128)[..]),
                (Some(0), Some((128, 128))),
            ),
            (
                "outside the grid",
                Some(&ext(&[(1, 1), (900, 2), (950, 10)], 990)[..]),
                (None, None),
            ),
            (
                "outro off the bar",
                Some(&ext(&[(1, 1), (35, 2), (68, 10)], 128)[..]),
                (Some(34), None),
            ),
            (
                "ends after the grid",
                Some(&ext(&[(1, 1), (35, 2), (67, 10)], 200)[..]),
                (Some(34), Some((66, 128))),
            ),
        ] {
            assert_eq!(phrases(bytes), expected, "{case}");
        }
        fs::remove_dir_all(fixture.root).unwrap();
    }

    #[test]
    fn an_analysis_path_that_leaves_the_share_folder_reads_nothing() {
        let fixture = Fixture::new("beats-escape");
        let path = fixture.track(0, "Pop/a.mp3", "Pop/a.mp3", None);
        fs::write(fixture.root.join("_db/outside.DAT"), dat(&grid(32))).unwrap();
        fixture::set_analysis_path(&fixture.location, 0, "/../outside.DAT").unwrap();
        assert_eq!(fixture.beats(&path), None);
        fs::remove_dir_all(fixture.root).unwrap();
    }

    #[test]
    fn a_library_that_cannot_be_opened_gives_a_message_without_a_path() {
        let fixture = Fixture::new("beats-missing");
        let mut gone = fixture.location.clone();
        gone.master_db = fixture.root.join("_db/missing.db");
        assert_eq!(beats_from(gone, "/a.mp3"), Err(UNREADABLE.to_string()));
        assert!(!fixture.root.join("_db/missing.db").exists());
        fs::remove_dir_all(fixture.root).unwrap();
    }

    #[test]
    fn reading_beats_changes_neither_the_library_nor_the_analysis_file() {
        let fixture = Fixture::new("beats-untouched");
        let path = fixture.track(0, "Pop/a.mp3", "Pop/a.mp3", Some(&dat(&grid(32))));
        let phrases = fixture.dat_path(0).with_extension("EXT");
        fs::write(&phrases, ext(&[(1, 1), (17, 10)], 32)).unwrap();
        let bytes = |p: &Path| fs::read(p).unwrap();
        let files = [
            phrases,
            fixture.location.master_db.clone(),
            fixture.dat_path(0),
            PathBuf::from(&path),
        ];
        let before: Vec<_> = files.iter().map(|f| bytes(f)).collect();
        assert!(fixture.beats(&path).is_some());
        assert_eq!(files.iter().map(|f| bytes(f)).collect::<Vec<_>>(), before);
        fs::remove_dir_all(fixture.root).unwrap();
    }
}
