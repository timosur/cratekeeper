//! The finished vinyls in the library.

use crate::library::INCOMING_CANDIDATES;
use crate::moves::{lock_files, unique_candidate};
use crate::tags::file_stars;
use crate::vinyl::drafts::valid_id;
use crate::vinyl::{library_vinyl_files, strip_vinyl_prefix};
use lofty::file::TaggedFileExt;
use lofty::prelude::ItemKey;
use serde::Serialize;
use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

#[derive(Serialize, Debug)]
pub(crate) struct VinylTrack {
    pub(crate) position: String,
    pub(crate) artist: String,
    pub(crate) title: String,
    pub(crate) path: String,
    /// "00 New" or "Genre/Year", wherever the file sits.
    pub(crate) location: String,
    /// The Genre folder; empty while the track is in the incoming folder.
    pub(crate) genre: String,
    pub(crate) stars: u8,
    /// Camelot where the tag can be read as a key.
    pub(crate) key: String,
    pub(crate) bpm: String,
}

#[derive(Serialize, Debug)]
pub(crate) struct VinylRecord {
    pub(crate) id: String,
    pub(crate) release: String,
    pub(crate) label: String,
    pub(crate) catno: String,
    pub(crate) year: String,
    pub(crate) tracks: Vec<VinylTrack>,
}

/// `A1` from `[VINYL 000123-A1] …`.
fn position_of(name: &str) -> String {
    name.get(14..)
        .and_then(|rest| rest.split_once(']'))
        .map(|(pos, _)| pos.to_string())
        .unwrap_or_default()
}

/// `Ebm` as `2A`, the notation on the stickers. Anything that is not a key stays as it is.
fn camelot(key: &str) -> String {
    use rbl_core::musickey::{parse, Mode};
    // Open Key (`1m` = Am = 8A, `1d` = C = 8B), which some taggers write, sits seven steps round the same wheel.
    if let Some((number, letter)) = key
        .strip_suffix('m')
        .map(|n| (n, 'A'))
        .or_else(|| key.strip_suffix('d').map(|n| (n, 'B')))
    {
        if let Some(n) = number.parse::<u8>().ok().filter(|n| (1..=12).contains(n)) {
            return format!("{}{letter}", (n + 6) % 12 + 1);
        }
    }
    let plain = key.replace('♯', "#").replace('♭', "b");
    // parse panics on a key that ends in a non-ASCII character.
    match Some(plain.as_str())
        .filter(|k| k.is_ascii())
        .and_then(parse)
    {
        Some(k) => rbl_analysis::MusicalKey {
            name: k.name(),
            tonic: k.pitch,
            minor: k.mode == Mode::Minor,
        }
        .camelot(),
        None => key.to_string(),
    }
}

/// `122.00` as `122`.
fn whole_bpm(bpm: &str) -> String {
    match bpm.parse::<f64>() {
        Ok(value) if value > 0.0 => format!("{value:.0}"),
        Ok(_) => String::new(),
        Err(_) => bpm.to_string(),
    }
}

/// Sorts A2 before A10: side letters first, then the number.
fn side_order(position: &str) -> (String, u32, String) {
    let digits = position
        .find(|c: char| c.is_ascii_digit())
        .unwrap_or(position.len());
    let (side, rest) = position.split_at(digits);
    let end = rest
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(rest.len());
    (
        side.to_string(),
        rest[..end].parse().unwrap_or(0),
        rest[end..].to_string(),
    )
}

pub(crate) fn collect_records(root: &Path) -> Vec<VinylRecord> {
    let mut records: std::collections::BTreeMap<u32, VinylRecord> = Default::default();
    for (id, path) in library_vinyl_files(root) {
        let name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string();
        let file = lofty::read_from_path(&path).ok();
        let tag = file
            .as_ref()
            .and_then(|f| f.primary_tag().or(f.first_tag()));
        let get = |key: ItemKey| {
            tag.and_then(|t| t.get_string(&key))
                .unwrap_or_default()
                .trim()
                .to_string()
        };
        let record = records.entry(id).or_insert_with(|| VinylRecord {
            id: format!("{id:06}"),
            release: String::new(),
            label: String::new(),
            catno: String::new(),
            year: String::new(),
            tracks: Vec::new(),
        });
        // Any track can fill in release data another track is missing.
        for (field, key) in [
            (&mut record.release, ItemKey::AlbumTitle),
            (&mut record.label, ItemKey::Label),
            (&mut record.catno, ItemKey::CatalogNumber),
            (&mut record.year, ItemKey::RecordingDate),
        ] {
            if field.is_empty() {
                *field = get(key);
            }
        }
        record.year.truncate(4);
        let location = path
            .parent()
            .and_then(|dir| dir.strip_prefix(root).ok())
            .map(|dir| dir.to_string_lossy().to_string())
            .unwrap_or_default();
        let folder = location.split('/').next().unwrap_or_default();
        let genre = if INCOMING_CANDIDATES.contains(&folder) {
            String::new()
        } else {
            folder.to_string()
        };
        // lofty maps ID3 TBPM to IntegerBpm, not Bpm.
        let bpm = Some(get(ItemKey::IntegerBpm))
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| get(ItemKey::Bpm));
        record.tracks.push(VinylTrack {
            position: position_of(&name),
            artist: get(ItemKey::TrackArtist),
            title: strip_vinyl_prefix(&get(ItemKey::TrackTitle)).to_string(),
            path: path.to_string_lossy().to_string(),
            location,
            genre,
            stars: file_stars(&path),
            key: camelot(&get(ItemKey::InitialKey)),
            bpm: whole_bpm(&bpm),
        });
    }
    let mut records: Vec<VinylRecord> = records.into_values().collect();
    for record in &mut records {
        record
            .tracks
            .sort_by_key(|track| side_order(&track.position));
    }
    records
}

#[tauri::command(async)]
pub(crate) fn vinyl_records(root: String) -> Vec<VinylRecord> {
    collect_records(Path::new(&root))
}

/// Fills empty keys and BPMs from rekordbox's analysis of the same file. Read-only, so it works while rekordbox runs.
pub(crate) fn fill_from_rekordbox(
    records: &mut [VinylRecord],
    location: rbl_db::LibraryLocation,
) -> Result<(), String> {
    let library =
        rbl_db::Library::open(location, rbl_db::OpenMode::ReadOnly).map_err(|e| e.to_string())?;
    let analysed: std::collections::HashMap<String, (i64, String)> = library
        .connection()
        .prepare(
            "SELECT c.FolderPath, COALESCE(c.BPM, 0), COALESCE(k.ScaleName, '')
             FROM djmdContent c LEFT JOIN djmdKey k ON k.ID = c.KeyID
             WHERE c.rb_local_deleted = 0 AND c.FolderPath LIKE '%[VINYL %'",
        )
        .and_then(|mut stmt| {
            stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, (r.get(1)?, r.get(2)?))))?
                .collect::<Result<_, _>>()
        })
        .map_err(|e| e.to_string())?;
    // Keyed by the file itself: rekordbox may spell the path differently (drive prefix, composed umlauts).
    let file_id = |path: &str| fs::metadata(path).ok().map(|m| (m.dev(), m.ino()));
    let analysed: std::collections::HashMap<_, _> = analysed
        .into_iter()
        .filter_map(|(path, found)| Some((file_id(&library.real_folder_path(&path))?, found)))
        .collect();
    for track in records.iter_mut().flat_map(|record| &mut record.tracks) {
        let Some((bpm_x100, key)) = file_id(&track.path).and_then(|id| analysed.get(&id)) else {
            continue;
        };
        if track.bpm.is_empty() {
            track.bpm = whole_bpm(&(*bpm_x100 as f64 / 100.0).to_string());
        }
        if track.key.is_empty() {
            track.key = camelot(key);
        }
    }
    Ok(())
}

/// Moves every track of a record to `_BACKUP_ORGANIZE/_TRASH`, like Delete in Sort. Returns how many were moved.
#[tauri::command(async)]
pub(crate) fn vinyl_delete_record(root: String, id: String) -> Result<usize, String> {
    valid_id(&id)?;
    let _lock = lock_files();
    let root = PathBuf::from(root);
    let id_number: u32 = id
        .parse()
        .map_err(|_| format!("Invalid record ID \"{id}\"."))?;
    // Paths come from the library walk, never from the caller, so only this record's files can move.
    let files: Vec<PathBuf> = library_vinyl_files(&root)
        .into_iter()
        .filter(|(found, _)| *found == id_number)
        .map(|(_, path)| path)
        .collect();
    if files.is_empty() {
        return Err(format!("No tracks of record {id} found in the library."));
    }
    let trash = root.join("_BACKUP_ORGANIZE").join("_TRASH");
    fs::create_dir_all(&trash).map_err(|e| format!("Could not create the trash folder: {e}"))?;
    for (done, path) in files.iter().enumerate() {
        let target = unique_candidate(&trash.join(path.file_name().unwrap_or_default()));
        fs::rename(path, &target).map_err(|e| {
            format!(
                "Moved {done} of {} tracks, then failed on {}: {e}",
                files.len(),
                path.display()
            )
        })?;
    }
    Ok(files.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::test_support::temp_root;
    use crate::vinyl::drafts::{Draft, DraftTrack};
    use crate::vinyl::finish::write_vinyl_tags;
    use std::fs;
    use std::path::Path;

    /// A silent MP3 with the tags Finish would write.
    fn write_track(path: &Path, id: &str, track: DraftTrack) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut frame = vec![0xFF, 0xFB, 0x90, 0x64];
        frame.resize(417, 0);
        fs::write(path, frame.repeat(200)).unwrap();
        let draft = Draft {
            id: id.into(),
            title: "Lux EP".into(),
            label: "Definition:Music".into(),
            ..Default::default()
        };
        write_vinyl_tags(path, &draft, &track, None).unwrap();
    }

    #[test]
    fn stickers_group_records_and_fall_back_to_rekordbox() {
        let root = temp_root("stickers");
        let track = |position: &str, title: &str| DraftTrack {
            position: position.into(),
            artist: "Definition".into(),
            title: title.into(),
            ..Default::default()
        };
        write_track(
            &root.join("Melodic Techno/2019/[VINYL 000017-A1] Definition - Raven.mp3"),
            "000017",
            DraftTrack {
                rating: Some(3),
                bpm: Some(122),
                key: Some("Ebm".into()),
                ..track("A1", "Raven")
            },
        );
        // "ü" decomposed on disk; rekordbox stores it composed.
        let a2 = root.join("Deep House/2019/[VINYL 000017-A2] Definition - Lu\u{308}x.mp3");
        write_track(&a2, "000017", track("A2", "Lux"));
        write_track(
            &root.join("00 New/[VINYL 000017-B1] Definition - Odyssee.mp3"),
            "000017",
            track("B1", "Odyssee"),
        );

        let mut records = collect_records(&root);
        assert_eq!(records.len(), 1);
        assert_eq!(
            (
                records[0].id.as_str(),
                records[0].label.as_str(),
                records[0].release.as_str()
            ),
            ("000017", "Definition:Music", "Lux EP")
        );
        let fields = |t: &VinylTrack| {
            [&t.position, &t.key, &t.bpm, &t.genre, &t.artist, &t.title].map(|v| v.to_string())
        };
        assert_eq!(records[0].tracks[0].stars, 3);
        assert_eq!(
            fields(&records[0].tracks[0]),
            ["A1", "2A", "122", "Melodic Techno", "Definition", "Raven"]
        );
        assert_eq!(
            fields(&records[0].tracks[1]),
            ["A2", "", "", "Deep House", "Definition", "Lux"]
        );
        assert_eq!(
            fields(&records[0].tracks[2]),
            ["B1", "", "", "", "Definition", "Odyssee"]
        );

        // rekordbox has analysed A1 (its tags win) and A2 (nothing in the tags), but not B1.
        fs::create_dir_all(root.join("_db")).unwrap();
        let location = rbl_db::fixture::build(&root.join("_db"), Default::default()).unwrap();
        for (index, path) in [
            records[0].tracks[0].path.clone(),
            a2.to_string_lossy().replace("u\u{308}", "\u{fc}"),
        ]
        .iter()
        .enumerate()
        {
            rbl_db::fixture::point_at_audio(&location, index, path, 5).unwrap();
            rbl_db::fixture::set_tempo(&location, index, 12_460).unwrap();
        }
        let library = rbl_db::Library::open(location.clone(), rbl_db::OpenMode::ReadWrite).unwrap();
        let sql = "INSERT INTO djmdKey (ID, ScaleName, created_at, updated_at) VALUES ('k1', 'Dm', '', '')";
        library.connection().execute(sql, []).unwrap();
        library
            .connection()
            .execute("UPDATE djmdContent SET KeyID = 'k1'", [])
            .unwrap();
        drop(library);
        let mut gone = location.clone();
        gone.master_db = root.join("_db/missing.db");
        assert!(fill_from_rekordbox(&mut records, gone).is_err());
        assert_eq!(fields(&records[0].tracks[1])[1..3], ["", ""]);
        fill_from_rekordbox(&mut records, location).unwrap();
        assert_eq!(fields(&records[0].tracks[0])[1..3], ["2A", "122"]);
        assert_eq!(fields(&records[0].tracks[1])[1..3], ["7A", "125"]);
        assert_eq!(fields(&records[0].tracks[2])[1..3], ["", ""]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn positions_sort_by_side_then_number() {
        let mut positions = ["B1", "A10", "A2", "10", "2", "A1", "AA1"];
        positions.sort_by_key(|p| side_order(p));
        assert_eq!(positions, ["2", "10", "A1", "A2", "A10", "AA1", "B1"]);
    }

    #[test]
    fn keys_become_camelot() {
        let found = [
            "Ebm",
            "8A",
            "C",
            "1m",
            "1d",
            "6m",
            "12d",
            "Am",
            "",
            "13m",
            "Off key",
            "F♯m",
            "B♭",
            "Tonalität é",
        ]
        .map(camelot);
        assert_eq!(
            found,
            [
                "2A",
                "8A",
                "8B",
                "8A",
                "8B",
                "1A",
                "7B",
                "8A",
                "",
                "13m",
                "Off key",
                "11A",
                "6B",
                "Tonalität é"
            ]
        );
    }
}
