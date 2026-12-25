//! Recorded DJ sets in Electronic's `01 Sets`: the list, adding, and filing by date.

use crate::intake::files::{add_each, AddedFiles};
use crate::library::{is_supported_media, is_valid_year, SETS_DIR};
use crate::moves::{is_taken, lock_files, move_as_planned, ExecuteMoveRequest};
use crate::tags::{rewrite_id3, track_info_from_path, TrackInfo};
use crate::vinyl::finish::safe_file_name;
use lofty::config::ParseOptions;
use lofty::file::AudioFile;
use lofty::id3::v2::{Frame, FrameId, Id3v2Tag, TimestampFrame, UnsynchronizedTextFrame};
use lofty::mpeg::MpegFile;
use lofty::prelude::Accessor;
use lofty::tag::items::Timestamp;
use lofty::TextEncoding;
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use std::{fs, io, thread};
use walkdir::WalkDir;

/// Room for ".mp3" and the number of a taken name within the 255 bytes of a file name.
const NAME_BYTES: usize = 200;

const MAX_TRACK_LIST_CHARS: usize = 100_000;

#[derive(Serialize)]
pub(crate) struct SetEntry {
    track: TrackInfo,
    /// "2024-11-22", of an MP3 that has a full date.
    date: Option<String>,
    track_list: String,
    /// Directly in a year folder.
    filed: bool,
}

/// What the user saves; an empty optional field removes its frame.
#[derive(Deserialize, Clone, Default)]
pub(crate) struct SetDetails {
    date: String,
    name: String,
    event: String,
    style: String,
    players: String,
    track_list: String,
}

fn sets_dir(root: &Path) -> Result<PathBuf, String> {
    if !root.is_dir() {
        return Err(format!(
            "{} was not found. Connect its disk.",
            root.display()
        ));
    }
    Ok(root.join(SETS_DIR))
}

fn is_mp3(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("mp3"))
}

fn is_filed(sets: &Path, path: &Path) -> bool {
    path.parent().is_some_and(|folder| {
        folder.parent() == Some(sets)
            && folder
                .file_name()
                .is_some_and(|name| is_valid_year(&name.to_string_lossy()))
    })
}

/// Date and track list; the other details are read with every track.
fn date_and_track_list(path: &Path) -> (Option<String>, String) {
    let tag = is_mp3(path)
        .then(|| fs::File::open(path).ok())
        .flatten()
        .and_then(|mut file| MpegFile::read_from(&mut file, ParseOptions::new()).ok())
        .and_then(|file| file.id3v2().cloned());
    let Some(tag) = tag else {
        return (None, String::new());
    };
    let date = match tag.get(&FrameId::Valid(Cow::Borrowed("TDRC"))) {
        Some(Frame::Timestamp(TimestampFrame {
            timestamp:
                Timestamp {
                    year,
                    month: Some(month),
                    day: Some(day),
                    ..
                },
            ..
        })) => Some(format!("{year:04}-{month:02}-{day:02}")),
        _ => None,
    };
    let track_list = tag.unsync_text().next().map(|text| text.content.clone());
    (date, track_list.unwrap_or_default())
}

/// Every audio file below `01 Sets`; a missing folder is no sets.
// async: reads the tags of every set, so it must not block the window.
#[tauri::command(async)]
pub(crate) fn list_sets(root: String) -> Result<Vec<SetEntry>, String> {
    let sets = sets_dir(Path::new(&root))?;
    match fs::symlink_metadata(&sets) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
        Ok(_) => {}
    }
    let visible = |entry: &walkdir::DirEntry| {
        entry.depth() == 0 || !entry.file_name().to_string_lossy().starts_with('.')
    };
    let mut result = Vec::new();
    for entry in WalkDir::new(&sets)
        .sort_by_file_name()
        .into_iter()
        .filter_entry(visible)
    {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if !entry.file_type().is_file() || !is_supported_media(path) {
            continue;
        }
        let (date, track_list) = date_and_track_list(path);
        let mut track = track_info_from_path(path);
        // The track list is among them, and too long to send twice.
        track.tags = Vec::new();
        result.push(SetEntry {
            track,
            date,
            track_list,
            filed: is_filed(&sets, path),
        });
    }
    Ok(result)
}

/// Copies picked recordings into `01 Sets`; the picked files are only read.
// async: copies whole files, so it must not block the window.
#[tauri::command(async)]
pub(crate) fn add_sets(root: String, paths: Vec<String>) -> Result<AddedFiles, String> {
    let root = Path::new(&root);
    let sets = sets_dir(root)?;
    fs::create_dir_all(&sets).map_err(|e| format!("Creating {} failed: {e}", sets.display()))?;
    add_each(root, &sets, paths, |source| {
        if is_mp3(source) {
            Ok(())
        } else {
            Err(io::Error::other("only MP3 files can be added"))
        }
    })
}

fn parse_date(text: &str) -> Option<Timestamp> {
    let shaped = text.len() == 10
        && text.bytes().enumerate().all(|(i, byte)| match i {
            4 | 7 => byte == b'-',
            _ => byte.is_ascii_digit(),
        });
    if !shaped {
        return None;
    }
    let year: u16 = text[..4].parse().ok()?;
    let month: u8 = text[5..7].parse().ok()?;
    let day: u8 = text[8..].parse().ok()?;
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => 28 + u8::from(leap),
        _ => return None,
    };
    (1..=days).contains(&day).then_some(Timestamp {
        year,
        month: Some(month),
        day: Some(day),
        ..Timestamp::default()
    })
}

fn write_details(tag: &mut Id3v2Tag, date: Timestamp, details: &SetDetails) {
    tag.set_title(details.name.trim().to_string());
    match details.players.trim() {
        "" => tag.remove_artist(),
        players => tag.set_artist(players.to_string()),
    }
    match details.event.trim() {
        "" => tag.remove_album(),
        event => tag.set_album(event.to_string()),
    }
    match details.style.trim() {
        "" => tag.remove_genre(),
        style => tag.set_genre(style.to_string()),
    }
    // `insert` replaces only an equal frame: another date would end up beside the old one.
    tag.retain(|frame| !matches!(frame.id_str(), "TDRC" | "USLT"));
    tag.insert(Frame::Timestamp(TimestampFrame::new(
        FrameId::Valid(Cow::Borrowed("TDRC")),
        TextEncoding::UTF8,
        date,
    )));
    if !details.track_list.is_empty() {
        tag.insert(Frame::UnsynchronizedText(UnsynchronizedTextFrame::new(
            TextEncoding::UTF8,
            *b"XXX",
            String::new(),
            details.track_list.clone(),
        )));
    }
}

/// Writes the details into a set and files it as `01 Sets/<year>/<date> <name>.mp3`; answers its
/// path. Never replaces another file.
// async: rewrites a whole recording, so it must not block the window.
#[tauri::command(async)]
pub(crate) fn save_set(root: String, path: String, details: SetDetails) -> Result<String, String> {
    save_set_after(Path::new(&root), Path::new(&path), &details, || {
        thread::sleep(Duration::from_secs(1))
    })
}

/// `save_set`; `wait` passes between the two looks at the size of a set not filed yet.
fn save_set_after(
    root: &Path,
    path: &Path,
    details: &SetDetails,
    wait: impl FnOnce(),
) -> Result<String, String> {
    const GONE: &str = "Source file no longer exists.";
    let sets = sets_dir(root)?;
    if !path.starts_with(&sets) || path.components().any(|part| part == Component::ParentDir) {
        return Err(format!("{} is not in {SETS_DIR}.", path.display()));
    }
    if !is_mp3(path) {
        return Err("Only MP3 can be filed. Convert this file to MP3 first.".to_string());
    }
    let date = parse_date(&details.date).ok_or("Enter a real date.")?;
    let name = details.name.trim();
    if name.is_empty() {
        return Err("Enter a name.".to_string());
    }
    if details.track_list.chars().count() > MAX_TRACK_LIST_CHARS {
        return Err("The track list is too long.".to_string());
    }
    let stem = safe_file_name(&format!("{} {name}", details.date)).replace(char::is_control, "-");
    if stem.len() > NAME_BYTES {
        return Err("The name is too long.".to_string());
    }
    let file_name = format!("{stem}.mp3");
    let target = sets.join(format!("{:04}", date.year)).join(&file_name);

    // A link is not listed, and writing through it would change a file elsewhere.
    let size = || match fs::symlink_metadata(path) {
        Ok(there) if there.is_file() => Ok(there.len()),
        _ => Err(GONE.to_string()),
    };
    let before = size()?;
    if !is_filed(&sets, path) {
        wait();
        if size()? != before {
            return Err("This file is still being copied. Try again when it is done.".to_string());
        }
    }

    let _lock = lock_files();
    size()?;
    if is_taken(path, &target).map_err(|e| e.to_string())? {
        return Err(format!("{file_name} already exists. Choose another name."));
    }
    rewrite_id3(path, |tag| write_details(tag, date, details))
        .map_err(|e| format!("Could not save the details: {e}"))?;
    let text = target.to_string_lossy().to_string();
    if target != path {
        move_as_planned(ExecuteMoveRequest {
            source_path: path.to_string_lossy().to_string(),
            target_path: text.clone(),
            rename_candidate: text.clone(),
            conflict: false,
            decision: None,
        })
        .map_err(|e| format!("The details are saved, but the file could not be moved: {e}"))?;
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tags::{file_stars, rewrite_id3};
    use crate::test_support::{run_after_lock, temp_library, text, write_mp3};
    use lofty::id3::v2::{BinaryFrame, Frame, FrameId};
    use lofty::picture::{MimeType, Picture, PictureType};
    use std::borrow::Cow;
    use std::fs;
    use std::io::Write;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;
    use std::time::{Duration, SystemTime};

    const RECORDING: &str = "einstein - boulderroom after hours 22-11-24.MP3";
    const FILED: &str = "01 Sets/2024/2024-11-22 einstein.mp3";

    /// The audio `write_mp3` puts after the tag.
    fn audio() -> Vec<u8> {
        let mut frame = vec![0xFF, 0xFB, 0x90, 0x64];
        frame.resize(417, 0);
        frame.repeat(200)
    }

    fn details(date: &str, name: &str) -> SetDetails {
        SetDetails {
            date: date.to_string(),
            name: name.to_string(),
            ..SetDetails::default()
        }
    }

    fn save(root: &Path, file: &str, details: &SetDetails) -> Result<String, String> {
        save_set_after(root, &root.join(file), details, || {})
    }

    fn list(root: &Path) -> Vec<SetEntry> {
        list_sets(text(root)).unwrap()
    }

    fn listed(root: &Path) -> Vec<(String, bool)> {
        list(root)
            .into_iter()
            .map(|set| {
                let path = Path::new(&set.track.path).strip_prefix(root).unwrap();
                (text(path), set.filed)
            })
            .collect()
    }

    /// Every file below `dir` with its content.
    fn snapshot(dir: &Path) -> Vec<(PathBuf, Vec<u8>)> {
        let mut files: Vec<_> = walkdir::WalkDir::new(dir)
            .into_iter()
            .map(Result::unwrap)
            .filter(|entry| entry.file_type().is_file())
            .map(|entry| (entry.path().to_path_buf(), fs::read(entry.path()).unwrap()))
            .collect();
        files.sort();
        files
    }

    #[test]
    fn a_set_is_filed_only_directly_in_a_year_folder() {
        let root = temp_library(
            "sets-filed",
            &[
                FILED,
                "01 Sets/loose.mp3",
                "01 Sets/old/a.mp3",
                "01 Sets/2024/more/b.mp3",
            ],
        );
        assert_eq!(
            listed(&root),
            [
                ("01 Sets/2024/2024-11-22 einstein.mp3".to_string(), true),
                ("01 Sets/2024/more/b.mp3".to_string(), false),
                ("01 Sets/loose.mp3".to_string(), false),
                ("01 Sets/old/a.mp3".to_string(), false),
            ]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn saved_details_and_the_track_list_are_read_back() {
        let root = temp_library("sets-read", &["01 Sets/x.mp3"]);
        let tracks = "0:00 Bicep - Glue\r\n1:02:30 Marsh - Belle\n";
        save(
            &root,
            "01 Sets/x.mp3",
            &SetDetails {
                event: "Boulderroom".into(),
                style: "Melodic".into(),
                players: "einstein".into(),
                track_list: tracks.into(),
                ..details("2024-11-22", "After / hours")
            },
        )
        .unwrap();

        let set = list(&root).remove(0);

        assert_eq!(set.date.as_deref(), Some("2024-11-22"));
        assert_eq!(set.track.title.as_deref(), Some("After / hours"));
        assert_eq!(set.track.artist.as_deref(), Some("einstein"));
        assert_eq!(set.track.album.as_deref(), Some("Boulderroom"));
        assert_eq!(set.track.genre.as_deref(), Some("Melodic"));
        assert_eq!(set.track_list, tracks);
        assert!(set.track.tags.is_empty() && set.filed);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_date_without_a_day_is_not_read_back() {
        let root = temp_library("sets-year-only", &["01 Sets/x.mp3"]);
        rewrite_id3(&root.join("01 Sets/x.mp3"), |tag| {
            lofty::prelude::Accessor::set_year(tag, 2024);
        })
        .unwrap();
        assert_eq!(list(&root)[0].date, None);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn other_audio_is_listed_and_hidden_and_partial_files_are_not() {
        let root = temp_library(
            "sets-hidden",
            &["01 Sets/.hidden.mp3", "01 Sets/.old/a.mp3"],
        );
        for file in ["STE-001.wav", ".cratekeeper-1-0.partial", "notes.txt"] {
            fs::write(root.join("01 Sets").join(file), "x").unwrap();
        }
        assert_eq!(listed(&root), [("01 Sets/STE-001.wav".to_string(), false)]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_missing_sets_folder_is_empty_and_is_not_created() {
        let root = temp_library("sets-none", &["00 New/x.mp3"]);
        assert!(list(&root).is_empty());
        assert!(!root.join("01 Sets").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_folder_that_cannot_be_read_is_an_error() {
        let root = temp_library("sets-locked", &[FILED]);
        let year = root.join("01 Sets/2024");
        fs::set_permissions(&year, fs::Permissions::from_mode(0o000)).unwrap();
        let locked = list_sets(text(&root));
        fs::set_permissions(&year, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(locked.is_err());

        let gone = list_sets(text(&root.join("unplugged"))).err().unwrap();
        assert!(gone.contains("was not found. Connect its disk."), "{gone}");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn added_recordings_are_identical_copies_with_their_modification_time() {
        let base = temp_library("sets-add", &["card/ZOOM0004.MP3"]);
        let (root, source) = (base.join("lib"), base.join("card/ZOOM0004.MP3"));
        fs::create_dir_all(&root).unwrap();
        let recorded = SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        let file = fs::File::options().write(true).open(&source).unwrap();
        file.set_modified(recorded).unwrap();
        let before = fs::read(&source).unwrap();

        let result = add_sets(text(&root), vec![text(&source)]).unwrap();

        let copy = root.join("01 Sets/ZOOM0004.MP3");
        assert_eq!(result.added.len(), 1);
        assert_eq!(fs::read(&copy).unwrap(), before);
        assert_eq!(fs::read(&source).unwrap(), before);
        assert_eq!(fs::metadata(&copy).unwrap().modified().unwrap(), recorded);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn adding_numbers_a_taken_name_and_skips_files_of_the_library() {
        let base = temp_library("sets-add-taken", &["card/a.mp3"]);
        let root = base.join("lib");
        write_mp3(&root.join("01 Sets/a.mp3"), 3);
        write_mp3(&root.join("Techno/2024/own.mp3"), 0);
        let there = fs::read(root.join("01 Sets/a.mp3")).unwrap();

        let picked = vec![
            text(&base.join("card/a.mp3")),
            text(&root.join("Techno/2024/own.mp3")),
        ];
        let result = add_sets(text(&root), picked).unwrap();

        assert_eq!(result.added[0].file_name, "a (1).mp3");
        assert_eq!(result.present, ["own.mp3"]);
        assert_eq!(fs::read(root.join("01 Sets/a.mp3")).unwrap(), there);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_file_that_cannot_be_added_leaves_nothing_and_the_others_are_added() {
        let base = temp_library("sets-add-fail", &["card/a.mp3", "card/locked.mp3"]);
        let (root, card) = (base.join("lib"), base.join("card"));
        fs::create_dir_all(&root).unwrap();
        fs::write(card.join("b.wav"), "wav").unwrap();
        fs::set_permissions(card.join("locked.mp3"), fs::Permissions::from_mode(0o000)).unwrap();

        let picked = ["b.wav", "locked.mp3", "a.mp3"].map(|name| text(&card.join(name)));
        let result = add_sets(text(&root), picked.to_vec()).unwrap();

        assert_eq!(result.failed[0], "b.wav: only MP3 files can be added");
        assert!(result.failed[1].starts_with("locked.mp3: "));
        let names: Vec<_> = fs::read_dir(root.join("01 Sets"))
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(names, ["a.mp3"]);
        fs::set_permissions(card.join("locked.mp3"), fs::Permissions::from_mode(0o644)).unwrap();
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn adding_without_the_library_creates_nothing() {
        let base = temp_library("sets-add-gone", &["card/a.mp3"]);
        let root = base.join("unplugged");
        let error = add_sets(text(&root), vec![text(&base.join("card/a.mp3"))]);
        assert!(error.err().unwrap().contains("Connect its disk."));
        assert!(!root.exists());
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn filing_moves_the_set_to_its_year_and_keeps_everything_else() {
        let source = format!("01 Sets/{RECORDING}");
        let root = temp_library("sets-file", &[]);
        write_mp3(&root.join(&source), 4);
        rewrite_id3(&root.join(&source), |tag| {
            tag.insert_picture(Picture::new_unchecked(
                PictureType::CoverFront,
                Some(MimeType::Png),
                None,
                b"cover".to_vec(),
            ));
            tag.insert(Frame::Binary(BinaryFrame::new(
                FrameId::Valid(Cow::Borrowed("GEOB")),
                b"cues".to_vec(),
            )));
        })
        .unwrap();

        let saved = save(
            &root,
            &source,
            &SetDetails {
                event: "Boulderroom".into(),
                ..details("2024-11-22", " einstein - boulderroom after hours ")
            },
        )
        .unwrap();

        let target = root.join("01 Sets/2024/2024-11-22 einstein - boulderroom after hours.mp3");
        assert_eq!(saved, text(&target));
        assert!(!root.join(&source).exists());
        assert_eq!(file_stars(&target), 4);
        assert!(fs::read(&target).unwrap().ends_with(&audio()));
        let mut frames = Vec::new();
        rewrite_id3(&target, |tag| {
            frames = tag
                .clone()
                .into_iter()
                .map(|f| f.id_str().to_string())
                .collect();
        })
        .unwrap();
        frames.sort();
        assert_eq!(frames, ["APIC", "GEOB", "POPM", "TALB", "TDRC", "TIT2"]);
        let set = list(&root).remove(0);
        assert_eq!(set.date.as_deref(), Some("2024-11-22"));
        assert_eq!(set.track.album.as_deref(), Some("Boulderroom"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn saving_a_filed_set_renames_it_only_for_a_new_date_or_name() {
        let root = temp_library("sets-again", &[FILED]);
        let mut wanted = SetDetails {
            style: "Chill".into(),
            event: "Club".into(),
            players: "me".into(),
            track_list: "ID".into(),
            ..details("2024-11-22", "einstein")
        };
        let filed = |root: &Path, file: &str, wanted: &SetDetails| {
            save_set_after(root, &root.join(file), wanted, || {
                panic!("a filed set is not waited for")
            })
            .unwrap()
        };
        assert_eq!(filed(&root, FILED, &wanted), text(&root.join(FILED)));
        assert_eq!(list(&root)[0].track.genre.as_deref(), Some("Chill"));

        // Emptied fields lose their frames.
        wanted = details("2023-11-22", "einstein");
        let moved = root.join("01 Sets/2023/2023-11-22 einstein.mp3");
        assert_eq!(filed(&root, FILED, &wanted), text(&moved));
        let set = list(&root).remove(0);
        assert_eq!(set.date.as_deref(), Some("2023-11-22"));
        let track = set.track;
        assert_eq!((track.album, track.artist, track.genre), (None, None, None));
        assert_eq!(set.track_list, "");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn characters_a_file_name_cannot_have_become_dashes() {
        let root = temp_library("sets-chars", &["01 Sets/x.mp3"]);
        let saved = save(&root, "01 Sets/x.mp3", &details("2024-02-29", "a/b:c\nd"));
        let target = root.join("01 Sets/2024/2024-02-29 a-b-c-d.mp3");
        assert_eq!(saved.unwrap(), text(&target));
        assert!(target.is_file());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_change_of_case_only_is_allowed() {
        let file = "01 Sets/2024/2024-11-22 einstein.MP3";
        let root = temp_library("sets-case", &[file]);
        save(&root, file, &details("2024-11-22", "einstein")).unwrap();
        let saved = save(&root, FILED, &details("2024-11-22", "Einstein")).unwrap();

        assert!(saved.ends_with("2024-11-22 Einstein.mp3"));
        let names: Vec<_> = fs::read_dir(root.join("01 Sets/2024"))
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(names, ["2024-11-22 Einstein.mp3"]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_refused_save_changes_no_file() {
        let base = temp_library("sets-refused", &["outside.mp3", "lib/00 New/x.mp3"]);
        let root = base.join("lib");
        write_mp3(&root.join("01 Sets/x.mp3"), 1);
        write_mp3(&root.join(FILED), 2);
        fs::write(root.join("01 Sets/x.wav"), "wav").unwrap();
        let before = snapshot(&base);
        let good = || details("2024-11-22", "new");
        let long_list = SetDetails {
            track_list: "x".repeat(100_001),
            ..good()
        };

        for (file, wanted, message) in [
            (
                "01 Sets/x.mp3",
                details("2024-11-22", "einstein"),
                "2024-11-22 einstein.mp3 already exists. Choose another name.",
            ),
            (
                "01 Sets/x.mp3",
                details("2024-11-22", "  "),
                "Enter a name.",
            ),
            (
                "01 Sets/x.mp3",
                details("2023-02-29", "a"),
                "Enter a real date.",
            ),
            (
                "01 Sets/x.mp3",
                details("2024-13-01", "a"),
                "Enter a real date.",
            ),
            (
                "01 Sets/x.mp3",
                details("22-11-24", "a"),
                "Enter a real date.",
            ),
            ("01 Sets/x.mp3", details("", "a"), "Enter a real date."),
            (
                "01 Sets/x.mp3",
                details("2024-11-22", &"ä".repeat(95)),
                "The name is too long.",
            ),
            ("01 Sets/x.mp3", long_list, "The track list is too long."),
            ("00 New/x.mp3", good(), "is not in 01 Sets."),
            ("01 Sets/../00 New/x.mp3", good(), "is not in 01 Sets."),
            ("../outside.mp3", good(), "is not in 01 Sets."),
            ("01 Sets/x.wav", good(), "Only MP3 can be filed."),
            ("01 Sets/gone.mp3", good(), "Source file no longer exists."),
        ] {
            let error = save(&root, file, &wanted).err().unwrap();
            assert!(error.contains(message), "{file}: {error}");
            assert_eq!(snapshot(&base), before, "{file}: {message}");
        }
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_file_that_is_still_growing_is_not_saved() {
        let root = temp_library("sets-growing", &["01 Sets/x.mp3"]);
        let file = root.join("01 Sets/x.mp3");
        let mut growing = fs::read(&file).unwrap();
        growing.extend(b"more");

        let error = save_set_after(&root, &file, &details("2024-11-22", "a"), || {
            let mut copying = fs::File::options().append(true).open(&file).unwrap();
            copying.write_all(b"more").unwrap();
        })
        .err()
        .unwrap();

        assert_eq!(
            error,
            "This file is still being copied. Try again when it is done."
        );
        assert_eq!(snapshot(&root), [(file, growing)]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn saving_waits_for_the_file_lock() {
        let root = temp_library("sets-lock", &[FILED]);
        run_after_lock(|| save(&root, FILED, &details("2024-11-22", "other"))).unwrap();
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_set_that_cannot_be_moved_stays_with_its_details_and_is_filed_later() {
        let root = temp_library("sets-halfway", &["01 Sets/x.mp3"]);
        let year = root.join("01 Sets/2024");
        fs::create_dir(&year).unwrap();
        fs::set_permissions(&year, fs::Permissions::from_mode(0o500)).unwrap();
        let wanted = details("2024-11-22", "einstein");

        let error = save(&root, "01 Sets/x.mp3", &wanted).err().unwrap();
        fs::set_permissions(&year, fs::Permissions::from_mode(0o755)).unwrap();

        assert!(
            error.starts_with("The details are saved, but the file could not be moved: "),
            "{error}"
        );
        let set = list(&root).remove(0);
        assert!(!set.filed && set.track.path.ends_with("01 Sets/x.mp3"));
        assert_eq!(set.date.as_deref(), Some("2024-11-22"));
        assert_eq!(set.track.title.as_deref(), Some("einstein"));
        assert!(fs::read(&set.track.path).unwrap().ends_with(&audio()));

        save(&root, "01 Sets/x.mp3", &wanted).unwrap();
        assert_eq!(listed(&root), [(FILED.to_string(), true)]);
        fs::remove_dir_all(root).unwrap();
    }
}
