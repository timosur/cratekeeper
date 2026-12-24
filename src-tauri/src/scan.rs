//! What the screens list: incoming tracks, duplicates, unrated tracks and every MP3.

use crate::library::{
    discover_genres, find_incoming_dir, genre_year_tracks, is_supported_media, Library,
};
use crate::tags::{file_stars, track_info_from_path, TrackInfo};
use crate::vinyl::library_files;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use walkdir::WalkDir;

#[derive(Serialize)]
pub(crate) struct ScanResult {
    tracks: Vec<TrackInfo>,
    genres: Vec<String>,
    incoming_path: String,
}

#[derive(Deserialize)]
pub(crate) struct ScanRequest {
    root: String,
}

/// For commands that depend on the folder layout.
#[derive(Deserialize)]
pub(crate) struct SortedRequest {
    pub(crate) library: Library,
    pub(crate) root: String,
}

#[derive(Serialize)]
pub(crate) struct DuplicateCopy {
    genre: String,
    year: String,
    track: TrackInfo,
}

#[derive(Serialize)]
pub(crate) struct LibraryTrack {
    /// Folder below the root: "Genre/Year", in Commercial "Genre" (or a subfolder), or the incoming folder.
    location: String,
    track: TrackInfo,
}

#[tauri::command]
pub(crate) fn scan_library(request: ScanRequest) -> Result<ScanResult, String> {
    let root = PathBuf::from(&request.root);
    let incoming_path = find_incoming_dir(&root)?;

    let tracks = WalkDir::new(&incoming_path)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_file())
        .filter(|entry| is_supported_media(entry.path()))
        .map(|entry| track_info_from_path(entry.path()))
        .collect::<Vec<_>>();

    let mut genres = discover_genres(&root)?;
    genres.sort();

    Ok(ScanResult {
        tracks,
        genres,
        incoming_path: incoming_path.to_string_lossy().to_string(),
    })
}

/// Files with the same name (case ignored) in more than one Genre/Year folder, or genre for Commercial.
#[tauri::command]
pub(crate) fn find_duplicates(request: SortedRequest) -> Result<Vec<Vec<DuplicateCopy>>, String> {
    let root = PathBuf::from(&request.root);
    let mut genres = discover_genres(&root)?;
    genres.sort();
    let mut by_name: std::collections::BTreeMap<String, Vec<(String, String, PathBuf)>> =
        Default::default();
    for (genre, year, paths) in genre_year_tracks(request.library, &root, &genres)? {
        for path in paths {
            let name = path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase();
            by_name
                .entry(name)
                .or_default()
                .push((genre.clone(), year.clone(), path));
        }
    }
    // Tags are read only for the duplicates, not the whole library.
    Ok(by_name
        .into_values()
        .filter(|copies| match request.library {
            Library::Electronic => copies.len() > 1,
            Library::Commercial => copies.iter().any(|(genre, _, _)| *genre != copies[0].0),
        })
        .map(|copies| {
            copies
                .into_iter()
                .map(|(genre, year, path)| DuplicateCopy {
                    genre,
                    year,
                    track: track_info_from_path(&path),
                })
                .collect()
        })
        .collect())
}

/// Sorted MP3s without a star rating; other formats can't store one.
// async: reads the tags of every MP3 in the library, so it must not block the window.
#[tauri::command(async)]
pub(crate) fn find_unrated(request: SortedRequest) -> Result<Vec<DuplicateCopy>, String> {
    let root = PathBuf::from(&request.root);
    let mut genres = discover_genres(&root)?;
    genres.sort();
    let mut unrated = Vec::new();
    for (genre, year, paths) in genre_year_tracks(request.library, &root, &genres)? {
        for path in paths {
            if path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("mp3"))
                && file_stars(&path) == 0
            {
                unrated.push(DuplicateCopy {
                    genre: genre.clone(),
                    year: year.clone(),
                    track: track_info_from_path(&path),
                });
            }
        }
    }
    Ok(unrated)
}

/// Every MP3 in the library, incoming ones included, ordered by path.
// async: reads the tags of every MP3 in the library, so it must not block the window.
#[tauri::command(async)]
pub(crate) fn library_mp3s(request: ScanRequest) -> Vec<LibraryTrack> {
    let root = PathBuf::from(&request.root);
    let mut paths: Vec<PathBuf> = library_files(&root)
        .filter(|path| {
            path.extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("mp3"))
        })
        .collect();
    paths.sort();
    paths
        .iter()
        .map(|path| LibraryTrack {
            location: path
                .parent()
                .and_then(|dir| dir.strip_prefix(&root).ok())
                .map(|dir| dir.to_string_lossy().to_string())
                .unwrap_or_default(),
            // The screen doesn't show the full tag list; leaving it out keeps the payload small.
            track: TrackInfo {
                tags: Vec::new(),
                ..track_info_from_path(path)
            },
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::Library;
    use crate::tags::write_mp3_rating;
    use crate::test_support::{temp_library, text, write_mp3};

    use std::fs;

    #[test]
    fn duplicates_are_same_file_names_across_genre_year_folders() {
        let root = std::env::temp_dir().join(format!("cratekeeper-dupes-{}", std::process::id()));
        for (dir, name) in [
            ("House/2024", "a.mp3"),
            ("Techno/2023", "A.mp3"),
            ("House/2024", "b.mp3"),
        ] {
            fs::create_dir_all(root.join(dir)).unwrap();
            fs::write(root.join(dir).join(name), b"").unwrap();
        }
        let groups = find_duplicates(SortedRequest {
            library: Library::Electronic,
            root: root.to_string_lossy().to_string(),
        })
        .unwrap();
        let found: Vec<Vec<(String, String)>> = groups
            .iter()
            .map(|g| {
                g.iter()
                    .map(|c| (c.genre.clone(), c.year.clone()))
                    .collect()
            })
            .collect();
        assert_eq!(
            found,
            [[
                ("House".to_string(), "2024".to_string()),
                ("Techno".to_string(), "2023".to_string())
            ]]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn unrated_lists_only_sorted_mp3s_without_stars() {
        let root = std::env::temp_dir().join(format!("cratekeeper-unrated-{}", std::process::id()));
        let mut frame = vec![0xFF, 0xFB, 0x90, 0x64];
        frame.resize(417, 0);
        for file in [
            "House/2024/rated.mp3",
            "House/2024/unrated.MP3",
            "House/2024/other.wav",
            "00 New/new.mp3",
        ] {
            let path = root.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, frame.repeat(20)).unwrap();
        }
        write_mp3_rating(&root.join("House/2024/rated.mp3"), 3).unwrap();

        let found = find_unrated(SortedRequest {
            library: Library::Electronic,
            root: root.to_string_lossy().to_string(),
        })
        .unwrap();
        let names: Vec<_> = found
            .iter()
            .map(|c| {
                (
                    c.genre.as_str(),
                    c.year.as_str(),
                    c.track.file_name.as_str(),
                )
            })
            .collect();
        assert_eq!(names, [("House", "2024", "unrated.MP3")]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn library_lists_every_mp3_by_folder_without_the_trash() {
        let root = std::env::temp_dir().join(format!("cratekeeper-library-{}", std::process::id()));
        for file in [
            "House/2024/b.MP3",
            "House/2024/a.mp3",
            "House/2024/c.wav",
            "00 New/new.mp3",
            "_BACKUP_ORGANIZE/_TRASH/gone.mp3",
        ] {
            let path = root.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, b"").unwrap();
        }
        let found = library_mp3s(ScanRequest {
            root: root.to_string_lossy().to_string(),
        });
        let names: Vec<_> = found
            .iter()
            .map(|t| (t.location.as_str(), t.track.file_name.as_str()))
            .collect();
        assert_eq!(
            names,
            [
                ("00 New", "new.mp3"),
                ("House/2024", "a.mp3"),
                ("House/2024", "b.MP3")
            ]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn commercial_duplicates_span_genres_and_unrated_lists_flat_tracks() {
        let root = temp_library(
            "flat-checks",
            &[
                "Pop/x.mp3",
                "Schlager/x.mp3",
                "Pop/a/same.mp3",
                "Pop/b/same.mp3",
            ],
        );
        write_mp3(&root.join("Pop/rated.mp3"), 4);
        let request = || SortedRequest {
            library: Library::Commercial,
            root: text(&root),
        };
        let places = |copies: &[DuplicateCopy]| -> Vec<(String, String, String)> {
            copies
                .iter()
                .map(|c| (c.genre.clone(), c.year.clone(), c.track.file_name.clone()))
                .collect()
        };
        let place = |genre: &str, name: &str| (genre.to_string(), String::new(), name.to_string());

        let duplicates = find_duplicates(request()).unwrap();
        assert_eq!(
            duplicates.len(),
            1,
            "two files of one genre are not duplicates"
        );
        assert_eq!(
            places(&duplicates[0]),
            [place("Pop", "x.mp3"), place("Schlager", "x.mp3")]
        );
        assert_eq!(
            places(&find_unrated(request()).unwrap()),
            [
                place("Pop", "same.mp3"),
                place("Pop", "same.mp3"),
                place("Pop", "x.mp3"),
                place("Schlager", "x.mp3")
            ]
        );
        fs::remove_dir_all(root).unwrap();
    }
}
