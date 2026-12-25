//! Finished releases as tagged `[VINYL <id>-<position>] …` MP3s in the incoming folder.

use crate::library::find_incoming_dir;
use crate::moves::lock_files;
use crate::tags::write_mp3_rating;
use crate::vinyl::discogs::download_cover;
use crate::vinyl::drafts::{
    draft_dir, load_this_draft, lock_drafts, trashed_draft_dir, Draft, DraftTrack,
};
use crate::vinyl::recording::refuse_while_recording;
use lofty::config::WriteOptions;
use lofty::picture::{Picture, PictureType};
use lofty::prelude::{Accessor, ItemKey, TagExt};
use lofty::tag::{Tag, TagType};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

fn vinyl_title(draft: &Draft, track: &DraftTrack) -> String {
    format!("[VINYL {}-{}] {}", draft.id, track.position, track.title)
}

fn vinyl_file_name(draft: &Draft, track: &DraftTrack) -> String {
    let name = format!(
        "[VINYL {}-{}] {} - {}.mp3",
        draft.id, track.position, track.artist, track.title
    );
    safe_file_name(&name)
}

/// Without the characters a macOS file name can't have.
pub(crate) fn safe_file_name(name: &str) -> String {
    name.replace(['/', ':', '\0'], "-")
}

pub(crate) fn write_vinyl_tags(
    path: &Path,
    draft: &Draft,
    track: &DraftTrack,
    cover: Option<&[u8]>,
) -> Result<(), String> {
    let mut tag = Tag::new(TagType::Id3v2);
    tag.set_title(vinyl_title(draft, track));
    tag.set_artist(track.artist.clone());
    tag.set_album(draft.title.clone());
    let comment = [
        &draft.notes,
        &draft.discogs_url,
        &draft.format,
        &draft.styles,
    ]
    .iter()
    .filter(|s| !s.trim().is_empty())
    .map(|s| s.trim())
    .collect::<Vec<_>>()
    .join("\n");
    let bpm = track
        .bpm
        .filter(|b| *b > 0)
        .map(|b| b.to_string())
        .unwrap_or_default();
    let key = track.key.clone().unwrap_or_default();
    for (key, value) in [
        (ItemKey::RecordingDate, &draft.year),
        (ItemKey::Label, &draft.label),
        (ItemKey::CatalogNumber, &draft.catno),
        (ItemKey::Comment, &comment),
        (ItemKey::IntegerBpm, &bpm),
        (ItemKey::InitialKey, &key),
    ] {
        if !value.trim().is_empty() {
            tag.insert_text(key, value.trim().to_string());
        }
    }
    if let Some(bytes) = cover {
        if let Ok(mut picture) = Picture::from_reader(&mut &bytes[..]) {
            picture.set_pic_type(PictureType::CoverFront);
            tag.push_picture(picture);
        }
    }
    tag.save_to_path(path, WriteOptions::default())
        .map_err(|e| format!("Could not tag {}: {e}", path.display()))?;
    // The generic tag has no POPM; the rating goes through the same writer as stars in Sort.
    match track.rating.filter(|r| (1..=5).contains(r)) {
        Some(stars) => write_mp3_rating(path, stars)
            .map_err(|e| format!("Could not save rating for {}: {e}", path.display())),
        None => Ok(()),
    }
}

/// Writes the finished release into the incoming folder; writes nothing when any target name is taken.
fn finish_draft(root: &Path, draft: &Draft, cover: Option<&[u8]>) -> Result<Vec<String>, String> {
    let dir = draft_dir(root, &draft.id)?;
    if draft.tracks.is_empty() {
        return Err("The draft has no tracks.".to_string());
    }
    let missing: Vec<&str> = draft
        .tracks
        .iter()
        .filter(|t| !t.snippet.as_ref().is_some_and(|s| dir.join(s).is_file()))
        .map(|t| t.position.as_str())
        .collect();
    if !missing.is_empty() {
        return Err(format!("Missing snippets: {}", missing.join(", ")));
    }
    let incoming = find_incoming_dir(root)?;
    let targets: Vec<PathBuf> = draft
        .tracks
        .iter()
        .map(|t| incoming.join(vinyl_file_name(draft, t)))
        .collect();
    let mut names = HashSet::new();
    for target in &targets {
        let name = target
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string();
        if target.exists() {
            return Err(format!(
                "\"{name}\" already exists in the incoming folder. Nothing was written."
            ));
        }
        if !names.insert(name.clone()) {
            return Err(format!(
                "Two tracks would both be named \"{name}\". Change a position or title."
            ));
        }
    }
    let mut written = Vec::new();
    for (track, target) in draft.tracks.iter().zip(&targets) {
        let snippet = dir.join(track.snippet.as_deref().unwrap_or_default());
        let result = fs::copy(&snippet, target)
            .map_err(|e| format!("Could not write {}: {e}", target.display()))
            .and_then(|_| write_vinyl_tags(target, draft, track, cover));
        if let Err(e) = result {
            // All or nothing: a half-written release would be hard to finish later.
            let _ = fs::remove_file(target);
            for path in &written {
                let _ = fs::remove_file(path);
            }
            return Err(e);
        }
        written.push(target.clone());
    }
    if let Err(e) = trash_left_audio(root, &draft.id, &dir) {
        for path in &written {
            let _ = fs::remove_file(path);
        }
        return Err(format!("Nothing was finished: {e}"));
    }
    fs::remove_dir_all(&dir).map_err(|e| {
        format!(
            "Release written, but draft {} could not be removed: {e}",
            draft.id
        )
    })?;
    Ok(written
        .iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect())
}

/// Recorded or downloaded audio that never became a snippet goes to the trash, not away with the draft.
fn trash_left_audio(root: &Path, id: &str, dir: &Path) -> Result<(), String> {
    let left: Vec<PathBuf> = fs::read_dir(dir)
        .map_err(|e| format!("Could not read draft {id}: {e}"))?
        .filter_map(Result::ok)
        .filter(|entry| entry.file_name().to_string_lossy().starts_with("source-"))
        .map(|entry| entry.path())
        .collect();
    if left.is_empty() {
        return Ok(());
    }
    let why = |e: std::io::Error| format!("the draft's audio could not be moved to the trash: {e}");
    let kept = trashed_draft_dir(root, id)?;
    fs::create_dir(&kept).map_err(why)?;
    for file in left {
        fs::rename(&file, kept.join(file.file_name().unwrap_or_default())).map_err(why)?;
    }
    Ok(())
}

#[tauri::command(async)]
pub(crate) fn vinyl_finish(root: String, id: String, created: u64) -> Result<Vec<String>, String> {
    let root = PathBuf::from(root);
    // The download stays outside the locks, so a slow server doesn't hold up sorting.
    let cover = download_cover(&load_this_draft(&root, &id, created)?.cover_url);
    let _lock = lock_files();
    // Read again: it may have been edited or deleted during the download.
    let _drafts = lock_drafts();
    let draft = load_this_draft(&root, &id, created)?;
    refuse_while_recording(&root, &id, true)?;
    finish_draft(&root, &draft, cover.as_deref())
}

#[cfg(test)]
#[allow(clippy::too_many_lines)]
mod tests {
    use super::*;

    use crate::test_support::{run_after_lock, temp_root};
    use crate::vinyl::drafts::{
        draft_dir, existing_release, next_id, save_draft, Draft, DraftTrack,
    };
    use crate::vinyl::records::{collect_records, vinyl_delete_record};
    use crate::vinyl::snippets::{vinyl_cut, Cut};
    use crate::vinyl::tools::find_tool;
    use std::fs;
    use std::path::Path;
    use std::process::Command;

    #[test]
    fn finishing_and_deleting_a_record_wait_for_other_file_changes() {
        let root = temp_root("wait-vinyl");
        let draft = Draft {
            id: "000001".into(),
            ..Default::default()
        };
        save_draft(&root, &draft).unwrap();
        let root_s = root.to_string_lossy().to_string();
        let finished = run_after_lock(|| vinyl_finish(root_s.clone(), "000001".into(), 0));
        assert_eq!(finished, Err("The draft has no tracks.".to_string()));

        crate::test_support::write_mp3(&root.join("Pop/[VINYL 000002-A1] A - B.mp3"), 0);
        let deleted = run_after_lock(|| vinyl_delete_record(root_s.clone(), "000002".into()));
        assert_eq!(deleted, Ok(1));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn finish_writes_tagged_mp3s_or_nothing() {
        let Some(ffmpeg) = find_tool("ffmpeg") else {
            return;
        }; // needs ffmpeg to make a real MP3
        let root = temp_root("finish");
        let mut draft = Draft {
            id: "000016".into(),
            title: "Lux EP".into(),
            label: "Definition:Music".into(),
            catno: "DEF016".into(),
            year: "2019".into(),
            discogs_url: "https://www.discogs.com/release/123".into(),
            tracks: vec![
                DraftTrack {
                    position: "A1".into(),
                    artist: "Definition".into(),
                    title: "Raven".into(),
                    ..Default::default()
                },
                DraftTrack {
                    position: "B1".into(),
                    artist: "Definition".into(),
                    title: "Odyssee".into(),
                    rating: Some(4),
                    bpm: Some(122),
                    key: Some("7A".into()),
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        save_draft(&root, &draft).unwrap();
        let dir = draft_dir(&root, "000016").unwrap();
        let source = dir.join("source-1.wav");
        let made = Command::new(&ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=3",
            ])
            .arg(&source)
            .status()
            .unwrap();
        assert!(made.success());
        assert!(finish_draft(&root, &draft, None)
            .unwrap_err()
            .starts_with("Missing snippets: A1, B1"));

        let src = source.to_string_lossy().to_string();
        let root_s = root.to_string_lossy().to_string();
        let cut = |track: usize, start: f64, end: Option<f64>| Cut {
            root: root_s.clone(),
            id: "000016".into(),
            created: 0,
            track,
            position: draft.tracks[track].position.clone(),
            source: src.clone(),
            start,
            end,
        };
        vinyl_cut(cut(0, 0.5, Some(2.5))).unwrap();
        draft = vinyl_cut(cut(1, 0.0, None)).unwrap();
        let a1 = dir.join(draft.tracks[0].snippet.as_ref().unwrap());
        let seconds = crate::tags::track_info_from_path(&a1)
            .duration_seconds
            .unwrap();
        assert!((1.9..=2.1).contains(&seconds), "cut is {seconds}s");
        // Without an end the whole 3 s source is kept.
        let whole = dir.join(draft.tracks[1].snippet.as_ref().unwrap());
        let seconds = crate::tags::track_info_from_path(&whole)
            .duration_seconds
            .unwrap();
        assert!((2.9..=3.1).contains(&seconds), "whole is {seconds}s");

        // A taken name writes nothing and keeps the draft.
        let taken = root.join("00 New/[VINYL 000016-B1] Definition - Odyssee.mp3");
        fs::write(&taken, b"x").unwrap();
        assert!(finish_draft(&root, &draft, None)
            .unwrap_err()
            .contains("already exists"));
        assert!(!root
            .join("00 New/[VINYL 000016-A1] Definition - Raven.mp3")
            .exists());
        fs::remove_file(&taken).unwrap();

        let written = finish_draft(&root, &draft, None).unwrap();
        assert_eq!(written.len(), 2);
        assert!(!dir.exists());
        let info = crate::tags::track_info_from_path(Path::new(&written[0]));
        assert_eq!(info.title.as_deref(), Some("[VINYL 000016-A1] Raven"));
        assert_eq!(info.artist.as_deref(), Some("Definition"));
        assert_eq!(info.album.as_deref(), Some("Lux EP"));
        assert_eq!(info.year.as_deref(), Some("2019"));
        assert_eq!(info.rating, 0);
        let b1 = crate::tags::track_info_from_path(Path::new(&written[1]));
        assert_eq!(
            (b1.rating, b1.bpm.as_deref(), b1.musical_key.as_deref()),
            (4, Some("122"), Some("7A"))
        );
        assert_eq!(
            existing_release(&root, "definition:music", "def016"),
            Some("000016".to_string())
        );

        // The Vinyls view groups both tracks under one record, read from the tags.
        let records = collect_records(&root);
        assert_eq!(records.len(), 1);
        let record = &records[0];
        assert_eq!(
            (
                record.id.as_str(),
                record.release.as_str(),
                record.catno.as_str(),
                record.year.as_str()
            ),
            ("000016", "Lux EP", "DEF016", "2019")
        );
        let tracks: Vec<_> = record
            .tracks
            .iter()
            .map(|t| (t.position.as_str(), t.title.as_str(), t.location.as_str()))
            .collect();
        assert_eq!(
            tracks,
            vec![("A1", "Raven", "00 New"), ("B1", "Odyssee", "00 New")]
        );

        // Deleting moves the files to the trash: no longer listed or "already added", but the ID stays taken.
        assert!(vinyl_delete_record(root_s.clone(), "000099".into()).is_err());
        assert_eq!(
            vinyl_delete_record(root_s.clone(), "000016".into()).unwrap(),
            2
        );
        assert!(root
            .join("_BACKUP_ORGANIZE/_TRASH/[VINYL 000016-A1] Definition - Raven.mp3")
            .is_file());
        assert!(collect_records(&root).is_empty());
        assert_eq!(existing_release(&root, "Definition:Music", "DEF016"), None);
        assert_eq!(next_id(std::slice::from_ref(&root)), "000017");
        fs::remove_dir_all(root).unwrap();
    }
}
