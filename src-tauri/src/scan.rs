//! What the screens list: incoming tracks, duplicates, unrated tracks and every MP3.

use crate::library::{
    discover_genres, find_incoming_dir, genre_year_tracks, is_supported_media, Library, SETS_DIR,
};
use crate::tags::{file_stars, track_info_from_path, TrackInfo};
use crate::vinyl::library_files;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::time::Duration;
use walkdir::WalkDir;

#[derive(Serialize)]
pub(crate) struct ScanResult {
    pub(crate) tracks: Vec<TrackInfo>,
    pub(crate) genres: Vec<String>,
    incoming_path: String,
}

#[derive(Deserialize)]
pub(crate) struct ScanRequest {
    pub(crate) root: String,
}

/// For commands that depend on the folder layout.
#[derive(Deserialize)]
pub(crate) struct SortedRequest {
    pub(crate) library: Library,
    pub(crate) root: String,
}

#[derive(Clone, Serialize)]
pub(crate) struct DuplicateCopy {
    genre: String,
    pub(crate) year: String,
    pub(crate) track: TrackInfo,
}

#[derive(Serialize)]
pub(crate) struct LibraryTrack {
    /// Folder below the root: "Genre/Year", in Commercial "Genre" (or a subfolder), or the incoming folder.
    location: String,
    pub(crate) track: TrackInfo,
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

/// Lengths of copies may differ by this much.
const MAX_LENGTH_DIFFERENCE_MS: u128 = 2000;

/// Indexes of the files that share artist, title and length; case and surrounding spaces are ignored.
fn tag_matches(tracks: &[DuplicateCopy]) -> Vec<Vec<usize>> {
    let mut by_tags: BTreeMap<(String, String), Vec<(u128, usize)>> = Default::default();
    let key = |tag: &Option<String>| {
        tag.as_deref()
            .map(|t| t.trim().to_lowercase())
            .filter(|t| !t.is_empty())
    };
    for (index, copy) in tracks.iter().enumerate() {
        let track = &copy.track;
        let length = track
            .duration_seconds
            .map(|s| Duration::from_secs_f64(s).as_millis())
            .filter(|ms| *ms > 0);
        if let (Some(artist), Some(title), Some(length)) =
            (key(&track.artist), key(&track.title), length)
        {
            by_tags
                .entry((artist, title))
                .or_default()
                .push((length, index));
        }
    }
    let mut groups = Vec::new();
    for mut files in by_tags.into_values() {
        files.sort_unstable();
        // Measured from the shortest file of the group, so that small steps don't add up.
        let mut shortest = 0;
        let mut group = Vec::new();
        for (length, index) in files {
            if group.is_empty() || length - shortest > MAX_LENGTH_DIFFERENCE_MS {
                groups.push(std::mem::take(&mut group));
                shortest = length;
            }
            group.push(index);
        }
        groups.push(group);
    }
    groups.retain(|group| group.len() > 1);
    for group in &mut groups {
        group.sort_unstable();
    }
    groups
}

/// Sorted tracks that share their file name (case ignored; for Commercial only across genres),
/// or their artist, title and length.
// async: reads the tags of every sorted track, so it must not block the window.
#[tauri::command(async)]
pub(crate) fn find_duplicates(request: SortedRequest) -> Result<Vec<Vec<DuplicateCopy>>, String> {
    let root = PathBuf::from(&request.root);
    let mut genres = discover_genres(&root)?;
    genres.sort();
    let mut files = Vec::new();
    for (genre, year, paths) in genre_year_tracks(request.library, &root, &genres)? {
        files.extend(
            paths
                .into_iter()
                .map(|path| (path, genre.clone(), year.clone())),
        );
    }
    // Groups hold indexes into this list, so sorting them orders them by path.
    files.sort();
    let tracks: Vec<DuplicateCopy> = files
        .into_iter()
        .map(|(path, genre, year)| DuplicateCopy {
            genre,
            year,
            track: track_info_from_path(&path),
        })
        .collect();

    let mut by_name: BTreeMap<String, Vec<usize>> = Default::default();
    for (index, copy) in tracks.iter().enumerate() {
        by_name
            .entry(copy.track.file_name.to_lowercase())
            .or_default()
            .push(index);
    }
    let mut groups: Vec<Vec<usize>> = by_name
        .into_values()
        .filter(|copies| match request.library {
            Library::Electronic => copies.len() > 1,
            Library::Commercial => copies
                .iter()
                .any(|&i| tracks[i].genre != tracks[copies[0]].genre),
        })
        .chain(tag_matches(&tracks))
        .collect();
    groups.sort();
    groups.dedup();
    // Overlapping groups stay apart: their files don't all match each other.
    let contained = |group: &Vec<usize>| {
        groups
            .iter()
            .any(|other| other != group && group.iter().all(|i| other.contains(i)))
    };
    Ok(groups
        .iter()
        .filter(|group| !contained(group))
        .map(|group| group.iter().map(|&i| tracks[i].clone()).collect())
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

/// Every MP3 in the library, incoming ones included and sets left out, ordered by path.
// async: reads the tags of every MP3 in the library, so it must not block the window.
#[tauri::command(async)]
pub(crate) fn library_mp3s(request: ScanRequest) -> Vec<LibraryTrack> {
    let root = PathBuf::from(&request.root);
    let mut paths: Vec<PathBuf> = library_files(&root)
        .filter(|path| {
            path.extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("mp3"))
        })
        // macOS ignores the case of folder names.
        .filter(|path| {
            let below = path.strip_prefix(&root).ok();
            let first = below.and_then(|below| below.iter().next());
            !first.is_some_and(|first| first.eq_ignore_ascii_case(SETS_DIR))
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
    use crate::test_support::{temp_library, text, write_mp3, write_tagged_mp3, write_tags};
    use lofty::tag::TagType;

    use std::fs;
    use std::path::Path;

    /// The file names of each group found.
    fn duplicate_names(library: Library, root: &Path) -> Vec<Vec<String>> {
        find_duplicates(SortedRequest {
            library,
            root: text(root),
        })
        .unwrap()
        .iter()
        .map(|g| g.iter().map(|c| c.track.file_name.clone()).collect())
        .collect()
    }

    /// 8 kHz, 8 bit mono: 8 bytes are one millisecond.
    fn write_wav(path: &Path, millis: u32) {
        let data = millis * 8;
        let mut wav = b"RIFF".to_vec();
        wav.extend((36 + data).to_le_bytes());
        wav.extend(b"WAVEfmt ");
        wav.extend([16, 0, 0, 0, 1, 0, 1, 0]);
        wav.extend(8000u32.to_le_bytes());
        wav.extend(8000u32.to_le_bytes());
        wav.extend([1, 0, 8, 0]);
        wav.extend(b"data");
        wav.extend(data.to_le_bytes());
        wav.resize(wav.len() + data as usize, 128);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, wav).unwrap();
        write_tags(path, TagType::Id3v2, "Artist", "Title");
    }

    #[test]
    fn test_mp3_reads_back_its_artist_title_and_length() {
        let root = temp_library("tagged", &[]);
        let path = root.join("a.mp3");
        write_tagged_mp3(&path, "Artist", "Title", 5);
        let info = track_info_from_path(&path);
        assert_eq!(info.artist.as_deref(), Some("Artist"));
        assert_eq!(info.title.as_deref(), Some("Title"));
        // lofty counts the last frame in full, so allow one frame of 26 ms.
        assert!((info.duration_seconds.unwrap() - 5.0).abs() < 0.027);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn same_artist_title_and_length_are_duplicates_under_different_names() {
        let root = temp_library("tag-dupes", &[]);
        for (file, seconds) in [("House/2021/1_x.mp3", 5), ("House/2024/x.mp3", 5)] {
            write_tagged_mp3(&root.join(file), "Artist", "Title", seconds);
        }
        assert_eq!(
            duplicate_names(Library::Electronic, &root),
            [["1_x.mp3", "x.mp3"]]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn tag_duplicates_in_one_folder_ignore_case_and_surrounding_spaces() {
        let root = temp_library("tag-folder", &[]);
        write_tagged_mp3(&root.join("Pop/a.mp3"), "Artist", "Title", 5);
        write_tagged_mp3(&root.join("Pop/b.mp3"), " ARTIST ", "title  ", 5);
        assert_eq!(
            duplicate_names(Library::Commercial, &root),
            [["a.mp3", "b.mp3"]]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn tag_duplicates_span_file_formats() {
        let root = temp_library("tag-formats", &[]);
        write_tagged_mp3(&root.join("Pop/a.mp3"), "Artist", "Title", 5);
        write_wav(&root.join("Pop/b.wav"), 5000);
        assert_eq!(
            duplicate_names(Library::Commercial, &root),
            [["a.mp3", "b.wav"]]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn another_title_or_a_length_three_seconds_apart_is_not_a_duplicate() {
        let root = temp_library("tag-other", &[]);
        for (file, title, seconds) in [
            ("Pop/a.mp3", "Dance Story (Original Mix)", 5),
            ("Pop/b.mp3", "Dance Story (Timo Jahns Remix)", 5),
            ("Pop/c.mp3", "Dance Story (Original Mix)", 8),
        ] {
            write_tagged_mp3(&root.join(file), "Artist", title, seconds);
        }
        assert!(duplicate_names(Library::Commercial, &root).is_empty());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn two_seconds_are_measured_from_the_shortest_copy() {
        let root = temp_library("tag-chain", &[]);
        // Path order differs from length order; 5.003 and 7.003 s are exactly 2 s apart.
        write_wav(&root.join("Pop/a.wav"), 9003);
        write_wav(&root.join("Pop/b.wav"), 7003);
        write_wav(&root.join("Pop/c.wav"), 5003);
        let found = find_duplicates(SortedRequest {
            library: Library::Commercial,
            root: text(&root),
        })
        .unwrap();
        let lengths: Vec<Vec<_>> = found
            .iter()
            .map(|g| g.iter().map(|c| c.track.duration_seconds).collect())
            .collect();
        assert_eq!(lengths, [[Some(7.003), Some(5.003)]]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn tracks_without_artist_title_or_length_match_by_name_only() {
        let root = temp_library("tag-missing", &[]);
        for (file, artist, title, seconds) in [
            ("Pop/a.mp3", "", "Title", 5),
            ("Pop/b.mp3", "", "Title", 5),
            ("Pop/c.mp3", "Artist", " ", 5),
            ("Pop/d.mp3", "Artist", " ", 5),
        ] {
            write_tagged_mp3(&root.join(file), artist, title, seconds);
        }
        for file in ["Pop/e.wav", "Pop/f.wav"] {
            write_wav(&root.join(file), 0);
        }
        assert!(duplicate_names(Library::Commercial, &root).is_empty());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn copies_matching_by_name_and_tags_are_listed_once() {
        let root = temp_library("tag-once", &[]);
        for file in ["Pop/x.mp3", "Schlager/x.mp3"] {
            write_tagged_mp3(&root.join(file), "Artist", "Title", 5);
        }
        assert_eq!(
            duplicate_names(Library::Commercial, &root),
            [["x.mp3", "x.mp3"]]
        );
        // A third copy under another name: the name pair is part of the larger group.
        write_tagged_mp3(&root.join("Pop/y.mp3"), "Artist", "Title", 5);
        assert_eq!(
            duplicate_names(Library::Commercial, &root),
            [["x.mp3", "y.mp3", "x.mp3"]]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn name_and_tag_matches_of_one_file_stay_separate_groups() {
        let root = temp_library("tag-overlap", &["House/2020/x.mp3"]);
        write_tagged_mp3(&root.join("House/2021/x.mp3"), "Artist", "Title", 5);
        write_tagged_mp3(&root.join("House/2021/c.mp3"), "Artist", "Title", 5);
        assert_eq!(
            duplicate_names(Library::Electronic, &root),
            [["x.mp3", "x.mp3"], ["c.mp3", "x.mp3"]]
        );
        fs::remove_dir_all(root).unwrap();
    }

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
