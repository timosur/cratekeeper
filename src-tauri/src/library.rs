//! The library folder: its two layouts, its genres and its incoming folder.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

pub(crate) const INCOMING_CANDIDATES: [&str; 2] = ["00 New", "00_NEW_IN"];

/// Electronic's recordings of DJ sets; reserved in both libraries.
pub(crate) const SETS_DIR: &str = "01 Sets";

const SKIP_TOP_LEVEL: [&str; 10] = [
    "00 New",
    "00_NEW_IN",
    SETS_DIR,
    "01 App",
    "Genre Sorter.app",
    "Cratekeeper.app",
    "_REKORDBOX_M3U",
    "_BACKUP_ORGANIZE",
    "genre-sorter",
    "cratekeeper",
];

/// A top-level name the scans may list as a genre: none they skip or take for something else.
pub(crate) fn could_be_genre(name: &str) -> bool {
    !name.starts_with(['.', '_'])
        && !SKIP_TOP_LEVEL
            .iter()
            .any(|skip| skip.eq_ignore_ascii_case(name))
}

const MEDIA_EXTENSIONS: [&str; 6] = ["mp3", "m4a", "wav", "aiff", "flac", "ogg"];

/// The two libraries; each has a fixed folder layout.
#[derive(Deserialize, serde::Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Library {
    /// `Genre/Year/<file>`
    Electronic,
    /// `Genre/<file>`
    Commercial,
}

impl Library {
    pub(crate) fn other(self) -> Library {
        match self {
            Library::Electronic => Library::Commercial,
            Library::Commercial => Library::Electronic,
        }
    }

    /// Tried first when the user has not set a root.
    fn default_root_in_home(self) -> &'static str {
        match self {
            Library::Electronic => "Music/Library/Electronic",
            Library::Commercial => "Music/Library/Commercial",
        }
    }
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum RootStatus {
    Ready,
    NoIncoming,
    Missing,
}

#[derive(Serialize)]
pub(crate) struct LibraryRoot {
    pub(crate) root: String,
    pub(crate) incoming_dir_name: String,
    pub(crate) status: RootStatus,
}

#[derive(Deserialize)]
pub(crate) struct GenreRequest {
    pub(crate) root: String,
    pub(crate) genre: String,
}

/// (genre, year, files) on disk, or (rekordbox folder, playlist, files) for an export.
pub(crate) type TrackGroup = (String, String, Vec<PathBuf>);

#[tauri::command]
pub(crate) fn detect_library_root(
    library: Library,
    root: Option<String>,
) -> Result<LibraryRoot, String> {
    // A root the user set is used as is, never swapped for a detected one.
    if let Some(root) = root.as_deref().map(str::trim).filter(|r| !r.is_empty()) {
        return Ok(library_root_at(Path::new(root)));
    }

    let home = std::env::var_os("HOME")
        .ok_or("No home folder found. Choose the library folder under Settings.")?;
    let default = library_root_at(&PathBuf::from(home).join(library.default_root_in_home()));
    if default.status == RootStatus::Ready || library == Library::Commercial {
        return Ok(default);
    }

    let mut candidates = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.extend(cwd.ancestors().map(Path::to_path_buf));
    }
    // Bundled macOS apps do not inherit the project directory as their CWD.
    if let Ok(executable) = std::env::current_exe() {
        candidates.extend(executable.ancestors().map(Path::to_path_buf));
    }
    Ok(candidates
        .iter()
        .map(|c| library_root_at(c))
        .find(|found| found.status == RootStatus::Ready)
        .unwrap_or(default))
}

fn library_root_at(candidate: &Path) -> LibraryRoot {
    let incoming = find_incoming_dir(candidate).ok();
    LibraryRoot {
        root: candidate.to_string_lossy().to_string(),
        status: match incoming {
            Some(_) => RootStatus::Ready,
            None if candidate.is_dir() => RootStatus::NoIncoming,
            None => RootStatus::Missing,
        },
        incoming_dir_name: incoming
            .and_then(|dir| dir.file_name().map(|v| v.to_string_lossy().to_string()))
            .unwrap_or_else(|| INCOMING_CANDIDATES[0].to_string()),
    }
}

/// The library next to this one, or None while it is not in use: a default folder that does not exist.
pub(crate) fn other_library(
    library: Library,
    other_root: Option<String>,
) -> Result<Option<(Library, LibraryRoot)>, String> {
    let other = library.other();
    let user_set = other_root.is_some();
    let found = detect_library_root(other, other_root)?;
    Ok((user_set || found.status != RootStatus::Missing).then_some((other, found)))
}

/// Refuses a root equal to, inside or above the other library's: an export of one would treat
/// the other's tracks as its own. `other_root` is the one the user set, if any.
#[tauri::command]
pub(crate) fn check_library_root(
    library: Library,
    root: String,
    other_root: Option<String>,
) -> Result<(), String> {
    let Some((other, found)) = other_library(library, other_root)? else {
        return Ok(());
    };
    let (this, that) = (
        resolve_path(Path::new(&root)),
        resolve_path(Path::new(&found.root)),
    );
    if this.starts_with(&that) || that.starts_with(&this) {
        return Err(format!(
            "{root} overlaps with the {other:?} library in {}. Choose a separate folder.",
            found.root
        ));
    }
    Ok(())
}

/// Canonical path; of a folder that is missing (disk not connected), as far as it exists.
fn resolve_path(path: &Path) -> PathBuf {
    fs::canonicalize(path).unwrap_or_else(|_| match (path.parent(), path.file_name()) {
        (Some(parent), Some(name)) => resolve_path(parent).join(name),
        _ => path.to_path_buf(),
    })
}

#[tauri::command]
pub(crate) fn create_incoming_dir(root: String) -> Result<(), String> {
    let root = Path::new(&root);
    if !root.is_dir() {
        return Err(format!("{} does not exist.", root.display()));
    }
    if let Ok(existing) = find_incoming_dir(root) {
        return Err(format!("{} already exists.", existing.display()));
    }
    let incoming = root.join(INCOMING_CANDIDATES[0]);
    fs::create_dir(&incoming).map_err(|e| format!("Creating {} failed: {e}", incoming.display()))
}

#[tauri::command]
pub(crate) fn create_genre(request: GenreRequest) -> Result<String, String> {
    let genre_name = request.genre.trim();
    if genre_name.is_empty() {
        return Err("Genre name cannot be empty.".to_string());
    }
    // One folder right in the library, and none the scans would skip or take for something else.
    if genre_name.contains('/') {
        return Err("A genre name can't contain \"/\".".to_string());
    }
    if !could_be_genre(genre_name) {
        return Err(format!(
            "\"{genre_name}\" is a reserved name. Choose another one."
        ));
    }
    let path = PathBuf::from(request.root).join(genre_name);
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

/// Every non-empty `Genre/Year` folder with its media files, years ascending.
/// Commercial has no years: one group per genre, with an empty year.
pub(crate) fn genre_year_tracks(
    library: Library,
    root: &Path,
    genres: &[String],
) -> Result<Vec<TrackGroup>, String> {
    let mut groups = Vec::new();
    for genre in genres {
        let genre_path = root.join(genre);
        if !genre_path.is_dir() {
            continue;
        }

        let mut year_dirs = match library {
            Library::Commercial => vec![(String::new(), genre_path)],
            Library::Electronic => fs::read_dir(&genre_path)
                .map_err(|e| e.to_string())?
                .filter_map(Result::ok)
                .filter(|e| e.path().is_dir())
                .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
                .filter(|(name, _)| is_valid_year(name))
                .collect::<Vec<_>>(),
        };
        year_dirs.sort();

        for (year, year_path) in year_dirs {
            let paths = WalkDir::new(year_path)
                .sort_by_file_name()
                .into_iter()
                // A folder that can't be read must not look empty: the export would delete its tracks.
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("Reading the library failed: {e}"))?
                .into_iter()
                .filter(|entry| entry.file_type().is_file())
                .filter(|entry| is_supported_media(entry.path()))
                .map(|entry| entry.into_path())
                .collect::<Vec<_>>();
            if !paths.is_empty() {
                groups.push((genre.clone(), year, paths));
            }
        }
    }
    Ok(groups)
}

pub(crate) fn find_incoming_dir(root: &Path) -> Result<PathBuf, String> {
    for candidate in INCOMING_CANDIDATES {
        let path = root.join(candidate);
        if path.is_dir() {
            return Ok(path);
        }
    }
    Err("No incoming folder found. Expected 00 New or 00_NEW_IN.".to_string())
}

/// The incoming folder of a library that new files go into; says so when the library itself is gone.
pub(crate) fn open_incoming_dir(root: &Path) -> Result<PathBuf, String> {
    if !root.is_dir() {
        return Err(format!(
            "{} was not found. Connect its disk.",
            root.display()
        ));
    }
    find_incoming_dir(root)
}

pub(crate) fn discover_genres(root: &Path) -> Result<Vec<String>, String> {
    let entries = fs::read_dir(root).map_err(|e| e.to_string())?;
    let mut genres = Vec::new();

    for entry in entries.filter_map(Result::ok) {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if !could_be_genre(&name) || is_app_workspace_dir(&path) {
            continue;
        }
        genres.push(name);
    }
    Ok(genres)
}

fn is_app_workspace_dir(path: &Path) -> bool {
    path.join("src-tauri").is_dir()
}

pub(crate) fn is_valid_year(value: &str) -> bool {
    value.len() == 4 && value.chars().all(|ch| ch.is_ascii_digit())
}

pub(crate) fn is_supported_media(path: &Path) -> bool {
    path.extension()
        .map(|ext| {
            let lower = ext.to_string_lossy().to_lowercase();
            MEDIA_EXTENSIONS.contains(&lower.as_str())
        })
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::export::xml::{export_rekordbox_xml, ExportXmlRequest};
    use crate::export::{export_groups, FAVS_PLAYLIST};
    use crate::scan::{
        find_duplicates, find_unrated, library_mp3s, scan_library, ScanRequest, SortedRequest,
    };
    use crate::test_support::{temp_library, text, write_mp3};
    use std::fs;
    use std::path::Path;

    #[test]
    fn a_genre_name_that_leaves_the_library_or_is_reserved_is_refused() {
        let base = crate::test_support::temp_library("genre-names", &[]);
        let root = base.join("library");
        fs::create_dir_all(root.join("00_NEW_IN")).unwrap();
        let create = |genre: &str| {
            create_genre(GenreRequest {
                root: root.to_string_lossy().into_owned(),
                genre: genre.into(),
            })
        };
        for genre in [
            "",
            "  ",
            "../x",
            "a/b",
            "/tmp/x",
            ".x",
            "..",
            "_TRASH",
            " _x ",
            "00 New",
            "00_new_in",
            "_BACKUP_ORGANIZE",
            "01 App",
        ] {
            assert!(create(genre).is_err(), "{genre:?} was created");
        }
        assert!(!base.join("x").exists() && !root.join("a").exists());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 1);

        assert!(create(" Dub Techno ").is_ok());
        assert!(root.join("Dub Techno").is_dir());
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn app_bundles_are_not_genres() {
        let root = std::env::temp_dir().join(format!("cratekeeper-test-{}", std::process::id()));
        fs::create_dir_all(root.join("Genre Sorter.app")).unwrap();
        fs::create_dir_all(root.join("Cratekeeper.app")).unwrap();
        fs::create_dir_all(root.join("Techno")).unwrap();

        assert_eq!(discover_genres(&root).unwrap(), vec!["Techno"]);

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn configured_root_is_used_as_is_never_replaced() {
        let root = std::env::temp_dir().join(format!("cratekeeper-root-{}", std::process::id()));
        fs::create_dir_all(root.join("00 New")).unwrap();

        let status = |path: &Path| {
            let path = path.to_string_lossy().to_string();
            let found = detect_library_root(Library::Commercial, Some(path.clone())).unwrap();
            assert_eq!(
                (found.root, found.incoming_dir_name.as_str()),
                (path, "00 New")
            );
            found.status
        };
        assert_eq!(status(&root), RootStatus::Ready);
        assert_eq!(status(&root.join("00 New")), RootStatus::NoIncoming);
        assert_eq!(status(&root.join("nope")), RootStatus::Missing);
        let default = detect_library_root(Library::Commercial, None).unwrap().root;
        assert!(default.ends_with("/Music/Library/Commercial"), "{default}");

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn commercial_walk_has_one_group_per_genre_with_subfolders() {
        let root = temp_library(
            "flat",
            &[
                "Pop/a.mp3",
                "Pop/2020/deep/b.MP3",
                "Schlager/c.mp3",
                "00 New/new.mp3",
            ],
        );
        fs::create_dir_all(root.join("Trance/empty")).unwrap();
        fs::write(root.join("Pop/cover.jpg"), b"").unwrap();
        let genres = ["Pop", "Schlager", "Trance"].map(String::from);
        let groups = genre_year_tracks(Library::Commercial, &root, &genres).unwrap();
        assert_eq!(
            groups,
            [
                (
                    "Pop".into(),
                    String::new(),
                    vec![root.join("Pop/2020/deep/b.MP3"), root.join("Pop/a.mp3")]
                ),
                (
                    "Schlager".into(),
                    String::new(),
                    vec![root.join("Schlager/c.mp3")]
                ),
            ]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn incoming_folder_is_created_only_where_it_is_missing() {
        let root = temp_library("incoming", &["Pop/a.mp3"]);
        assert!(create_incoming_dir(text(&root.join("nope"))).is_err());
        assert!(!root.join("nope").exists());
        create_incoming_dir(text(&root)).unwrap();
        assert!(root.join("00 New").is_dir());
        assert!(create_incoming_dir(text(&root)).is_err());
        fs::rename(root.join("00 New"), root.join("00_NEW_IN")).unwrap();
        assert!(create_incoming_dir(text(&root)).is_err());
        assert!(!root.join("00 New").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn overlapping_library_roots_are_refused() {
        let base = temp_library("overlap", &["one/Pop/a.mp3", "one-more/Pop/a.mp3"]);
        std::os::unix::fs::symlink(base.join("one"), base.join("link")).unwrap();
        let check = |root: &str| {
            check_library_root(
                Library::Commercial,
                text(&base.join(root)),
                Some(text(&base.join("one"))),
            )
        };
        for overlapping in ["one", "one/Pop", "", "link", "link/Pop"] {
            assert!(check(overlapping).is_err(), "{overlapping}");
        }
        check("one-more").unwrap();
        // The other root is on a disk that is not connected, reached through a symlink.
        let missing = Some(text(&base.join("link/gone")));
        assert!(check_library_root(Library::Commercial, text(&base.join("one")), missing).is_err());
        // No root set for the other library: its default counts, if that folder exists.
        let default = detect_library_root(Library::Commercial, None).unwrap();
        let refused = check_library_root(Library::Electronic, default.root, None).is_err();
        assert_eq!(refused, default.status != RootStatus::Missing);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn reserved_folder_names_are_not_genres() {
        let root = temp_library("reserved", &["00 new/new.mp3", "Pop/a.mp3"]);
        assert_eq!(discover_genres(&root).unwrap(), ["Pop"]);
        write_mp3(&root.join(FAVS_PLAYLIST).join("x.mp3"), 0);
        assert!(export_groups(Library::Commercial, &root).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn sets_are_no_genre_and_in_no_track_list_or_export() {
        let set = "01 Sets/2024/2024-11-22 einstein.mp3";
        // One filed, one still to file; the track shares the filed set's name.
        let base = temp_library(
            "sets",
            &[
                "e/01 Sets/2024/2024-11-22 einstein.mp3",
                "e/01 Sets/ZOOM0004.mp3",
                "e/House/2024/2024-11-22 einstein.mp3",
                "e/00 New/new.mp3",
                "c/01 SETS/x.mp3",
                "c/Pop/a.mp3",
            ],
        );
        let root = base.join("e");
        let sorted = || SortedRequest {
            library: Library::Electronic,
            root: text(&root),
        };
        let scan = scan_library(ScanRequest { root: text(&root) }).unwrap();
        assert_eq!((scan.genres, scan.tracks.len()), (vec!["House".into()], 1));
        let listed = |root: &Path| {
            library_mp3s(ScanRequest { root: text(root) })
                .iter()
                .map(|t| t.track.path.clone())
                .collect::<Vec<_>>()
        };
        let track = text(&root.join("House/2024/2024-11-22 einstein.mp3"));
        assert_eq!(
            listed(&root),
            [text(&root.join("00 New/new.mp3")), track.clone()]
        );
        assert_eq!(listed(&base.join("c")), [text(&base.join("c/Pop/a.mp3"))]);
        let unrated = find_unrated(sorted()).unwrap();
        assert_eq!(unrated.len(), 1);
        assert_eq!(unrated[0].track.path, track);
        assert!(find_duplicates(sorted()).unwrap().is_empty());

        for library in ["e", "c"] {
            let refused = create_genre(GenreRequest {
                root: text(&base.join(library)),
                genre: "01 sets".into(),
            });
            assert_eq!(
                refused,
                Err("\"01 sets\" is a reserved name. Choose another one.".into())
            );
        }

        let (genres, groups) = export_groups(Library::Electronic, &root).unwrap();
        assert_eq!(genres, ["House"]);
        assert!(groups
            .iter()
            .flat_map(|group| &group.2)
            .all(|path| *path != root.join(set)));
        let output = base.join("rekordbox.xml");
        let xml = export_rekordbox_xml(ExportXmlRequest {
            library: Library::Electronic,
            root: text(&root),
            output_path: text(&output),
        })
        .unwrap();
        assert_eq!(xml.track_count, 1);
        let xml = fs::read_to_string(&output).unwrap();
        assert!(!xml.contains("01 Sets") && !xml.contains("ZOOM0004"));
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn release_year_must_be_four_digits() {
        assert!(is_valid_year("1999"));
        assert!(!is_valid_year("2024-01-01"));
    }
}
