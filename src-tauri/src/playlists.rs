//! The user's own playlists of a library, kept in `playlists.json` in its root.

use crate::moves::wait_for_lock;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

const FILE: &str = "playlists.json";
const STALE: &str =
    "Playlists were changed on another device. They have been read again; try once more.";
const OUTSIDE: &str = "A playlist names a file outside the library.";
const MAX_PLAYLISTS: usize = 1_000;
const MAX_TRACKS: usize = 10_000;
const MAX_NAME: usize = 100;

/// Held from reading the file to renaming the new one over it.
fn lock_playlists() -> MutexGuard<'static, ()> {
    static PLAYLISTS: Mutex<()> = Mutex::new(());
    wait_for_lock(&PLAYLISTS)
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub(crate) struct Playlist {
    pub(crate) name: String,
    /// Paths below the root, with `/`.
    pub(crate) tracks: Vec<String>,
}

#[derive(Serialize, Deserialize, Default, Debug, PartialEq)]
#[serde(default)]
pub(crate) struct Playlists {
    revision: u64,
    pub(crate) playlists: Vec<Playlist>,
}

pub(crate) fn read(root: &Path) -> Result<Playlists, String> {
    match fs::read(root.join(FILE)) {
        Ok(bytes) => {
            serde_json::from_slice(&bytes).map_err(|e| format!("playlists.json can't be read: {e}"))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Playlists::default()),
        Err(e) => Err(format!("playlists.json can't be read: {e}")),
    }
}

pub(crate) fn invalid_track(track: &str) -> bool {
    track.starts_with('/')
        || track.contains('\0')
        || track.split('/').any(|part| matches!(part, "" | "." | ".."))
}

fn validate(playlists: &[Playlist]) -> Result<(), String> {
    if playlists.len() > MAX_PLAYLISTS {
        return Err(format!("At most {MAX_PLAYLISTS} playlists are allowed."));
    }
    let mut seen = HashSet::new();
    for playlist in playlists {
        let name = &playlist.name;
        if name.is_empty() || name.chars().count() > MAX_NAME || name.contains(['/', '\\']) {
            return Err(format!(
                "A playlist name has 1 to {MAX_NAME} characters and no / or \\."
            ));
        }
        if !seen.insert(name.to_lowercase()) {
            return Err(format!("A playlist named {name} already exists."));
        }
        if playlist.tracks.len() > MAX_TRACKS {
            return Err(format!("{name} can hold at most {MAX_TRACKS} tracks."));
        }
        if playlist.tracks.iter().any(|track| invalid_track(track)) {
            return Err(OUTSIDE.to_string());
        }
    }
    Ok(())
}

/// The new file is written whole next to the old one and renamed over it.
fn write(root: &Path, stored: &Playlists) -> Result<(), String> {
    let failed = |e: std::io::Error| format!("Could not save playlists: {e}");
    let bytes = serde_json::to_vec_pretty(stored).map_err(|e| e.to_string())?;
    let partial = root.join(format!("{FILE}.tmp"));
    let mut file = fs::File::create(&partial).map_err(failed)?;
    file.write_all(&bytes)
        .and_then(|()| file.sync_all())
        .and_then(|()| fs::rename(&partial, root.join(FILE)))
        .map_err(failed)
}

#[tauri::command(async)]
pub(crate) fn playlists_load(root: String) -> Result<Playlists, String> {
    read(&PathBuf::from(root))
}

#[tauri::command(async)]
pub(crate) fn playlists_save(
    root: String,
    revision: u64,
    playlists: Vec<Playlist>,
) -> Result<Playlists, String> {
    let root = PathBuf::from(root);
    let _playlists = lock_playlists();
    let stored = read(&root)?;
    if stored.revision != revision {
        return Err(STALE.to_string());
    }
    validate(&playlists)?;
    let saved = Playlists {
        revision: revision + 1,
        playlists,
    };
    write(&root, &saved)?;
    Ok(saved)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::export::export_groups;
    use crate::library::{discover_genres, Library};
    use crate::scan::{find_duplicates, library_mp3s, scan_library, ScanRequest, SortedRequest};
    use crate::test_support::{temp_library, text};

    fn list(name: &str, tracks: &[&str]) -> Playlist {
        Playlist {
            name: name.to_string(),
            tracks: tracks.iter().map(ToString::to_string).collect(),
        }
    }

    fn root(name: &str) -> PathBuf {
        let root = temp_library(name, &[]);
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn save(root: &Path, revision: u64, playlists: Vec<Playlist>) -> Result<Playlists, String> {
        playlists_save(text(root), revision, playlists)
    }

    #[test]
    fn a_missing_file_loads_empty_and_writes_nothing() {
        let root = root("playlists-missing");
        assert_eq!(playlists_load(text(&root)).unwrap(), Playlists::default());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
    }

    #[test]
    fn a_save_is_loaded_again_with_the_next_revision() {
        let root = root("playlists-roundtrip");
        let saved = save(&root, 0, vec![list("Car", &["Techno/2024/a.mp3"])]).unwrap();
        assert_eq!(saved.revision, 1);
        assert_eq!(playlists_load(text(&root)).unwrap(), saved);
    }

    #[test]
    fn a_stale_revision_is_refused_and_writes_nothing() {
        let root = root("playlists-stale");
        save(&root, 0, vec![list("Car", &[])]).unwrap();
        let error = save(&root, 0, vec![list("Home", &[])]).unwrap_err();
        assert_eq!(error, STALE);
        assert_eq!(
            playlists_load(text(&root)).unwrap().playlists[0].name,
            "Car"
        );
    }

    #[test]
    fn an_invalid_file_is_refused_and_not_overwritten() {
        let root = root("playlists-invalid");
        fs::write(root.join(FILE), "{ nope").unwrap();
        for error in [
            playlists_load(text(&root)).map(|_| ()),
            save(&root, 0, vec![]).map(|_| ()),
        ] {
            assert!(error
                .unwrap_err()
                .starts_with("playlists.json can't be read: "));
        }
        assert_eq!(fs::read_to_string(root.join(FILE)).unwrap(), "{ nope");
    }

    #[test]
    fn a_track_outside_the_library_is_refused() {
        let root = root("playlists-outside");
        for track in [
            "../../etc/passwd",
            "/etc/passwd",
            "a/../b.mp3",
            "a//b.mp3",
            "./a.mp3",
        ] {
            let error = save(&root, 0, vec![list("Car", &[track])]).unwrap_err();
            assert_eq!(error, OUTSIDE, "{track}");
        }
        assert!(!root.join(FILE).exists());
    }

    #[test]
    fn a_name_taken_in_any_case_is_refused() {
        let root = root("playlists-taken");
        let error = save(&root, 0, vec![list("Car", &[]), list("car", &[])]).unwrap_err();
        assert_eq!(error, "A playlist named car already exists.");
        for name in ["", "a/b", "a\\b", &"x".repeat(101)] {
            assert!(save(&root, 0, vec![list(name, &[])]).is_err(), "{name}");
        }
        assert!(!root.join(FILE).exists());
    }

    #[test]
    fn a_leftover_tmp_file_does_not_break_a_save() {
        let root = root("playlists-tmp");
        fs::write(root.join("playlists.json.tmp"), "half").unwrap();
        save(&root, 0, vec![list("Car", &[])]).unwrap();
        assert!(!root.join("playlists.json.tmp").exists());
        assert_eq!(playlists_load(text(&root)).unwrap().playlists.len(), 1);
    }

    #[test]
    fn each_library_keeps_its_own_playlists() {
        let electronic = root("playlists-own-e");
        let commercial = root("playlists-own-c");
        save(&electronic, 0, vec![list("Car", &[])]).unwrap();
        assert!(playlists_load(text(&commercial))
            .unwrap()
            .playlists
            .is_empty());
    }

    #[test]
    fn the_playlists_file_is_no_genre_track_duplicate_or_export() {
        for library in [Library::Electronic, Library::Commercial] {
            let files = match library {
                Library::Electronic => ["00 New/a.mp3", "Techno/2020/b.mp3"],
                Library::Commercial => ["00 New/a.mp3", "Pop/b.mp3"],
            };
            let root = temp_library(&format!("playlists-ignored-{library:?}"), &files);
            let look = |root: &Path| {
                let request = || ScanRequest { root: text(root) };
                let sorted = || SortedRequest {
                    library,
                    root: text(root),
                };
                (
                    discover_genres(root).unwrap(),
                    scan_library(request()).unwrap().tracks.len(),
                    library_mp3s(request()).len(),
                    find_duplicates(sorted()).unwrap().len(),
                    export_groups(library, root).unwrap(),
                )
            };
            let before = look(&root);
            save(&root, 0, vec![list("Car", &[files[1]])]).unwrap();
            assert_eq!(look(&root), before, "{library:?}");
        }
    }
}
