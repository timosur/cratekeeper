//! Drafts under `<root>/_VINYL/drafts/<id>/` and the record IDs they get.

use crate::library::{other_library, Library, RootStatus};
use crate::moves::{lock_files, unique_candidate, wait_for_lock};
use crate::vinyl::discogs::{discogs_get, draft_from_release};
use crate::vinyl::recording::{forget_recordings, refuse_while_recording};
use crate::vinyl::{library_vinyl_files, vinyl_id_of};
use lofty::file::TaggedFileExt;
use lofty::prelude::ItemKey;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};
use walkdir::WalkDir;

pub(crate) const DRAFTS_DIR: [&str; 2] = ["_VINYL", "drafts"];

const DRAFT_FILE: &str = "draft.json";

pub(crate) const GONE: &str = "This draft no longer exists.";

/// Held from loading a draft until it is saved, finished or deleted, so no change is made to an
/// old copy and a draft that is gone stays gone. Taken after `lock_files`, never before.
pub(crate) fn lock_drafts() -> MutexGuard<'static, ()> {
    static DRAFTS: Mutex<()> = Mutex::new(());
    wait_for_lock(&DRAFTS)
}

/// Held from picking an ID until its draft is saved, so two releases never get the same one.
static NEW_ID: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(default)]
pub(crate) struct Video {
    pub(crate) url: String,
    pub(crate) title: String,
    pub(crate) channel: String,
    pub(crate) duration_seconds: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(default)]
pub(crate) struct DraftTrack {
    pub(crate) position: String,
    pub(crate) artist: String,
    pub(crate) title: String,
    /// File name of the cut snippet inside the draft folder.
    pub(crate) snippet: Option<String>,
    /// Carried over from vinyl-manager; written into the MP3 at Finish.
    pub(crate) rating: Option<u8>,
    pub(crate) bpm: Option<u32>,
    pub(crate) key: Option<String>,
}

/// Also the format the one-off vinyl-manager migration writes, so every field is optional.
#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(default)]
pub(crate) struct Draft {
    pub(crate) id: String,
    pub(crate) discogs_id: Option<u64>,
    pub(crate) discogs_url: String,
    pub(crate) artist: String,
    pub(crate) title: String,
    pub(crate) label: String,
    pub(crate) catno: String,
    pub(crate) year: String,
    pub(crate) format: String,
    pub(crate) styles: String,
    pub(crate) notes: String,
    pub(crate) cover_url: String,
    pub(crate) videos: Vec<Video>,
    pub(crate) tracks: Vec<DraftTrack>,
    /// Goes up with every change; a save from an older one is refused.
    pub(crate) revision: u64,
    /// When it was made, in milliseconds; tells it from a deleted draft whose ID it got.
    pub(crate) created: u64,
}

pub(crate) fn valid_id(id: &str) -> Result<(), String> {
    // The ID becomes a folder name: never let it climb out of the drafts folder.
    if id.len() == 6 && id.bytes().all(|b| b.is_ascii_digit()) {
        Ok(())
    } else {
        Err(format!("Invalid record ID \"{id}\"."))
    }
}

fn drafts_dir(root: &Path) -> PathBuf {
    DRAFTS_DIR
        .iter()
        .fold(root.to_path_buf(), |path, part| path.join(part))
}

pub(crate) fn draft_dir(root: &Path, id: &str) -> Result<PathBuf, String> {
    valid_id(id)?;
    Ok(drafts_dir(root).join(id))
}

/// The folder of a draft that exists.
pub(crate) fn existing_draft_dir(root: &Path, id: &str) -> Result<PathBuf, String> {
    let dir = draft_dir(root, id)?;
    if dir.join(DRAFT_FILE).is_file() {
        Ok(dir)
    } else {
        Err(GONE.to_string())
    }
}

fn draft_ids(root: &Path) -> Vec<String> {
    let mut ids: Vec<String> = fs::read_dir(drafts_dir(root))
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .map(|entry| entry.file_name().to_string_lossy().to_string())
        .filter(|name| valid_id(name).is_ok())
        .collect();
    ids.sort();
    ids
}

/// One sequence over all `roots`, so an ID on a sleeve names one record whichever library it is in.
pub(crate) fn next_id(roots: &[PathBuf]) -> String {
    // Trash included on purpose: a deleted record's ID may already be on a sleeve sticker.
    let in_library = roots
        .iter()
        .flat_map(WalkDir::new)
        .filter_map(Result::ok)
        .filter_map(|entry| vinyl_id_of(&entry.file_name().to_string_lossy()));
    let in_drafts = roots
        .iter()
        .flat_map(|root| draft_ids(root))
        .filter_map(|id| id.parse().ok());
    format!("{:06}", in_library.chain(in_drafts).max().unwrap_or(0) + 1)
}

pub(crate) fn load_draft(root: &Path, id: &str) -> Result<Draft, String> {
    let path = existing_draft_dir(root, id)?.join(DRAFT_FILE);
    let text = fs::read_to_string(&path).map_err(|e| format!("Could not read draft {id}: {e}"))?;
    let mut draft: Draft =
        serde_json::from_str(&text).map_err(|e| format!("Draft {id} is damaged: {e}"))?;
    draft.id = id.to_string();
    Ok(draft)
}

/// The draft a change was meant for, not a newer one under its ID.
pub(crate) fn load_this_draft(root: &Path, id: &str, created: u64) -> Result<Draft, String> {
    let draft = load_draft(root, id)?;
    if draft.created == created {
        Ok(draft)
    } else {
        Err(GONE.to_string())
    }
}

pub(crate) fn save_draft(root: &Path, draft: &Draft) -> Result<(), String> {
    let dir = draft_dir(root, &draft.id)?;
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create draft folder: {e}"))?;
    let json = serde_json::to_string_pretty(draft).map_err(|e| e.to_string())?;
    fs::write(dir.join(DRAFT_FILE), json)
        .map_err(|e| format!("Could not save draft {}: {e}", draft.id))?;
    // Snippets no track points to any more (track removed or re-cut) are dropped.
    let kept: HashSet<&str> = draft
        .tracks
        .iter()
        .filter_map(|t| t.snippet.as_deref())
        .collect();
    for entry in fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
    {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with("snippet-") && !kept.contains(name.as_str()) {
            let _ = fs::remove_file(entry.path());
        }
    }
    Ok(())
}

pub(crate) fn millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// Only files directly inside the draft folder may be read or cut.
pub(crate) fn file_in_draft(root: &Path, id: &str, path: &str) -> Result<PathBuf, String> {
    let dir = draft_dir(root, id)?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let file = Path::new(path)
        .canonicalize()
        .map_err(|e| format!("Audio file not found: {e}"))?;
    if file.parent() == Some(dir.as_path()) {
        Ok(file)
    } else {
        Err("Audio file is not part of this draft.".to_string())
    }
}

#[tauri::command]
pub(crate) fn vinyl_list_drafts(root: String) -> Result<Vec<Draft>, String> {
    let root = PathBuf::from(root);
    draft_ids(&root)
        .iter()
        // A folder without its draft is none, for example one a download created after deleting.
        .filter(|id| existing_draft_dir(&root, id).is_ok())
        .map(|id| load_draft(&root, id))
        .collect()
}

#[tauri::command(async)]
pub(crate) fn vinyl_save_draft(root: String, mut draft: Draft) -> Result<Draft, String> {
    let root = PathBuf::from(root);
    let _drafts = lock_drafts();
    let stored = load_this_draft(&root, &draft.id, draft.created)?;
    if stored.revision != draft.revision {
        return Err("This draft was changed on another device. Open it again.".to_string());
    }
    // Leaving a field saves too; without a change it must not lock out another device.
    if stored == draft {
        return Ok(stored);
    }
    draft.revision += 1;
    // Snippet names come from the backend; refuse anything else so a draft cannot point outside its folder.
    for track in &draft.tracks {
        if let Some(name) = &track.snippet {
            if !name.starts_with("snippet-")
                || name.contains('/')
                || !draft_dir(&root, &draft.id)?.join(name).is_file()
            {
                return Err(format!(
                    "Unknown snippet \"{name}\" for {}.",
                    track.position
                ));
            }
        }
    }
    save_draft(&root, &draft)?;
    Ok(draft)
}

// async: waits for the locks.
#[tauri::command(async)]
pub(crate) fn vinyl_delete_draft(root: String, id: String, created: u64) -> Result<(), String> {
    let _lock = lock_files();
    let _drafts = lock_drafts();
    let root = Path::new(&root);
    let dir = existing_draft_dir(root, &id)?;
    load_this_draft(root, &id, created)?;
    refuse_while_recording(root, &id, false)?;
    let target = trashed_draft_dir(root, &id)?;
    fs::rename(&dir, &target).map_err(|e| format!("Could not delete draft {id}: {e}"))?;
    forget_recordings(root, &id);
    Ok(())
}

/// A free `_BACKUP_ORGANIZE/_TRASH/draft-<id>` for what is kept of a draft; not created yet.
pub(crate) fn trashed_draft_dir(root: &Path, id: &str) -> Result<PathBuf, String> {
    let trash = root.join("_BACKUP_ORGANIZE").join("_TRASH");
    fs::create_dir_all(&trash).map_err(|e| format!("Could not create the trash folder: {e}"))?;
    Ok(unique_candidate(&trash.join(format!("draft-{id}"))))
}

pub(crate) fn same(a: &str, b: &str) -> bool {
    a.trim().eq_ignore_ascii_case(b.trim())
}

/// Record ID of a vinyl with this label and catalog number, in drafts or the library.
pub(crate) fn existing_release(root: &Path, label: &str, catno: &str) -> Option<String> {
    if catno.trim().is_empty() || same(catno, "none") {
        return None;
    }
    for id in draft_ids(root) {
        if let Ok(draft) = load_draft(root, &id) {
            if same(&draft.catno, catno) && same(&draft.label, label) {
                return Some(id);
            }
        }
    }
    let mut seen = HashSet::new();
    for (id, path) in library_vinyl_files(root) {
        // One track per record is enough to know its label and catalog number.
        if !seen.insert(id) {
            continue;
        }
        let Ok(file) = lofty::read_from_path(&path) else {
            continue;
        };
        let Some(tag) = file.primary_tag().or(file.first_tag()) else {
            continue;
        };
        let tag_label = tag.get_string(&ItemKey::Label).unwrap_or_default();
        let tag_catno = tag.get_string(&ItemKey::CatalogNumber).unwrap_or_default();
        if same(tag_catno, catno) && same(tag_label, label) {
            return Some(format!("{id:06}"));
        }
    }
    None
}

#[derive(Serialize)]
pub(crate) struct CreatedDraft {
    draft: Option<Draft>,
    existing_id: Option<String>,
}

/// This library's root and, when it is in use, the other's. A missing one is an error:
/// without its records a new one could get an ID that is already on a sleeve.
fn vinyl_roots(
    library: Library,
    root: String,
    other_root: Option<String>,
) -> Result<Vec<PathBuf>, String> {
    let mut roots = vec![PathBuf::from(root)];
    if let Some((other, found)) = other_library(library, other_root)? {
        if found.status == RootStatus::Missing {
            return Err(format!(
                "The {other:?} folder {} is missing, and its vinyls share the record IDs. Connect its disk or choose the folder again under Settings.",
                found.root
            ));
        }
        roots.push(PathBuf::from(found.root));
    }
    Ok(roots)
}

/// `other_root` is the other library's root if the user set one.
#[tauri::command(async)]
pub(crate) fn vinyl_create_draft(
    library: Library,
    root: String,
    other_root: Option<String>,
    discogs_id: u64,
    allow_duplicate: bool,
) -> Result<CreatedDraft, String> {
    create_draft(
        library,
        root,
        other_root,
        discogs_id,
        allow_duplicate,
        release,
    )
}

pub(crate) fn release(discogs_id: u64) -> Result<Value, String> {
    discogs_get(&format!("/releases/{discogs_id}"), &[])
}

/// `fetch` asks Discogs for the release.
pub(crate) fn create_draft(
    library: Library,
    root: String,
    other_root: Option<String>,
    discogs_id: u64,
    allow_duplicate: bool,
    fetch: impl FnOnce(u64) -> Result<Value, String>,
) -> Result<CreatedDraft, String> {
    let roots = vinyl_roots(library, root, other_root)?;
    let release = fetch(discogs_id)?;
    let mut draft = draft_from_release(String::new(), &release);
    if !allow_duplicate {
        if let Some(existing_id) = roots
            .iter()
            .find_map(|root| existing_release(root, &draft.label, &draft.catno))
        {
            return Ok(CreatedDraft {
                draft: None,
                existing_id: Some(existing_id),
            });
        }
    }
    let _guard = NEW_ID.lock().map_err(|e| e.to_string())?;
    draft.id = next_id(&roots);
    draft.created = millis() as u64;
    save_draft(&roots[0], &draft)?;
    Ok(CreatedDraft {
        draft: Some(draft),
        existing_id: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::test_support::temp_root;
    use std::fs;
    use std::path::Path;

    #[test]
    fn next_id_counts_library_files_and_drafts() {
        let root = temp_root("ids");
        assert_eq!(next_id(std::slice::from_ref(&root)), "000001");
        fs::create_dir_all(root.join("House/2019")).unwrap();
        fs::write(root.join("House/2019/[VINYL 000140-A1] A - B.mp3"), b"").unwrap();
        fs::write(root.join("00 New/[VINYL 000007-B2] A - B.mp3"), b"").unwrap();
        assert_eq!(next_id(std::slice::from_ref(&root)), "000141");
        save_draft(
            &root,
            &Draft {
                id: "000141".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(next_id(std::slice::from_ref(&root)), "000142");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn both_libraries_share_one_id_sequence() {
        use crate::library::Library::{Commercial, Electronic};
        let (electronic, commercial) = (temp_root("ids-electronic"), temp_root("ids-commercial"));
        let text = |path: &Path| path.to_string_lossy().to_string();
        fs::write(electronic.join("00 New/[VINYL 000140-A1] A - B.mp3"), b"").unwrap();
        save_draft(
            &commercial,
            &Draft {
                id: "000141".into(),
                ..Default::default()
            },
        )
        .unwrap();
        for (library, this, other) in [
            (Commercial, &commercial, &electronic),
            (Electronic, &electronic, &commercial),
        ] {
            let roots = vinyl_roots(library, text(this), Some(text(other))).unwrap();
            assert_eq!(&roots[0], this);
            assert_eq!(next_id(&roots), "000142");
        }
        // The other library's disk is not connected: no ID rather than one that may be taken.
        fs::remove_dir_all(&electronic).unwrap();
        assert!(
            vinyl_roots(Commercial, text(&commercial), Some(text(&electronic)))
                .unwrap_err()
                .contains("Electronic")
        );
        fs::remove_dir_all(commercial).unwrap();
    }

    #[test]
    fn draft_round_trips_and_ids_are_validated() {
        let root = temp_root("drafts");
        let draft = Draft {
            id: "000005".into(),
            title: "Lux EP".into(),
            tracks: vec![DraftTrack {
                position: "A1".into(),
                title: "Raven".into(),
                ..Default::default()
            }],
            ..Default::default()
        };
        save_draft(&root, &draft).unwrap();
        assert_eq!(
            vinyl_list_drafts(root.to_string_lossy().to_string()).unwrap(),
            vec![draft]
        );
        assert!(draft_dir(&root, "../../etc").is_err());
        vinyl_delete_draft(root.to_string_lossy().to_string(), "000005".into(), 0).unwrap();
        assert!(draft_ids(&root).is_empty());
        fs::remove_dir_all(root).unwrap();
    }

    fn draft_with_snippet(root: &Path) -> Draft {
        let draft = Draft {
            id: "000001".into(),
            tracks: vec![DraftTrack {
                title: "Raven".into(),
                ..Default::default()
            }],
            ..Default::default()
        };
        save_draft(root, &draft).unwrap();
        draft
    }

    #[test]
    fn a_save_from_an_older_revision_is_refused_and_keeps_the_snippet_saved_elsewhere() {
        for name in ["rev-electronic", "rev-commercial"] {
            let root = temp_root(name);
            let text = root.to_string_lossy().to_string();
            let opened = draft_with_snippet(&root);
            let mut elsewhere = opened.clone();
            elsewhere.tracks[0].snippet = Some("snippet-1.mp3".into());
            let dir = draft_dir(&root, "000001").unwrap();
            fs::write(dir.join("snippet-1.mp3"), b"audio").unwrap();
            let saved = vinyl_save_draft(text.clone(), elsewhere).unwrap();
            assert_eq!(saved.revision, 1);

            let mut edited = opened;
            edited.tracks[0].title = "Lux".into();
            assert_eq!(
                vinyl_save_draft(text.clone(), edited),
                Err("This draft was changed on another device. Open it again.".to_string())
            );
            assert_eq!(load_draft(&root, "000001").unwrap(), saved);
            assert_eq!(fs::read(dir.join("snippet-1.mp3")).unwrap(), b"audio");
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn a_draft_without_a_revision_counts_as_zero() {
        let root = temp_root("rev-none");
        let dir = draft_dir(&root, "000001").unwrap();
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(DRAFT_FILE), r#"{"title": "Lux EP"}"#).unwrap();
        let mut loaded = load_draft(&root, "000001").unwrap();
        assert_eq!(loaded.revision, 0);
        // Leaving a field without a change must not lock out the other device.
        let same = vinyl_save_draft(root.to_string_lossy().to_string(), loaded.clone()).unwrap();
        assert_eq!(same.revision, 0);
        loaded.title = "Lux".into();
        let saved = vinyl_save_draft(root.to_string_lossy().to_string(), loaded).unwrap();
        assert_eq!(saved.revision, 1);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_draft_that_is_gone_is_not_created_again() {
        let root = temp_root("rev-gone");
        let text = root.to_string_lossy().to_string();
        let draft = draft_with_snippet(&root);
        let dir = draft_dir(&root, "000001").unwrap();
        fs::remove_dir_all(&dir).unwrap();
        let gone = Err("This draft no longer exists.".to_string());
        assert_eq!(vinyl_save_draft(text.clone(), draft).map(|_| ()), gone);
        assert_eq!(existing_draft_dir(&root, "000001").map(|_| ()), gone);
        assert!(!dir.exists());
        // A folder left without its draft, for example by a download that ran on.
        fs::create_dir_all(&dir).unwrap();
        assert_eq!(vinyl_list_drafts(text), Ok(vec![]));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_deleted_draft_is_in_the_trash_with_its_audio_and_frees_only_the_highest_id() {
        for name in ["trash-electronic", "trash-commercial"] {
            let root = temp_root(name);
            let text = root.to_string_lossy().to_string();
            let trash = root.join("_BACKUP_ORGANIZE/_TRASH");
            let roots = std::slice::from_ref(&root);
            let delete = |audio: &str| {
                draft_with_snippet(&root);
                let dir = draft_dir(&root, "000001").unwrap();
                fs::write(dir.join("source-1.wav"), audio).unwrap();
                vinyl_delete_draft(text.clone(), "000001".into(), 0).unwrap();
                assert!(!dir.exists());
            };
            delete("first");
            delete("second");
            for (folder, audio) in [("draft-000001", "first"), ("draft-000001 (1)", "second")] {
                let kept = trash.join(folder);
                assert_eq!(
                    fs::read_to_string(kept.join("source-1.wav")).unwrap(),
                    audio
                );
                assert!(kept.join(DRAFT_FILE).is_file());
            }
            // The highest ID is free again, a lower one stays taken by the higher.
            assert_eq!(next_id(roots), "000001");
            save_draft(
                &root,
                &Draft {
                    id: "000002".into(),
                    ..Default::default()
                },
            )
            .unwrap();
            draft_with_snippet(&root);
            vinyl_delete_draft(text.clone(), "000001".into(), 0).unwrap();
            assert_eq!(next_id(roots), "000003");
            assert_eq!(
                vinyl_delete_draft(text, "000001".into(), 0),
                Err("This draft no longer exists.".to_string())
            );
            fs::remove_dir_all(root).unwrap();
        }
    }
}
