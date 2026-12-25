//! The file for rekordbox's XML import.

use crate::export::export_groups;
use crate::library::Library;
use crate::moves::lock_files;
use crate::tags::{track_info_from_path, TrackInfo};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::Path;

#[derive(Deserialize)]
pub(crate) struct ExportXmlRequest {
    pub(crate) library: Library,
    pub(crate) root: String,
    pub(crate) output_path: String,
}

#[derive(Serialize)]
pub(crate) struct ExportXmlResult {
    folder_count: usize,
    playlist_count: usize,
    pub(crate) track_count: usize,
    output_path: String,
}

pub(crate) type Playlist = (String, String, Vec<usize>);

type GenrePlaylists = (String, Vec<(String, Vec<usize>)>);

#[tauri::command(async)]
pub(crate) fn export_rekordbox_xml(request: ExportXmlRequest) -> Result<ExportXmlResult, String> {
    let _lock = lock_files();
    let (_, groups) = export_groups(request.library, Path::new(&request.root))?;

    let mut known_tracks: Vec<TrackInfo> = Vec::new();
    let mut playlists: Vec<(String, String, Vec<usize>)> = Vec::new();

    for (folder, playlist, paths) in groups {
        let mut track_ids = Vec::new();
        for path in paths {
            let track = track_info_from_path(&path);
            let id = if let Some(pos) = known_tracks.iter().position(|v| v.path == track.path) {
                pos + 1
            } else {
                known_tracks.push(track);
                known_tracks.len()
            };
            track_ids.push(id);
        }
        playlists.push((folder, playlist, track_ids));
    }

    let xml = build_rekordbox_xml(&known_tracks, &playlists);
    fs::write(&request.output_path, xml).map_err(|e| e.to_string())?;

    let folder_count = playlists
        .iter()
        .map(|(genre, _, _)| genre.clone())
        .collect::<HashSet<_>>()
        .len();

    Ok(ExportXmlResult {
        folder_count,
        playlist_count: playlists.len(),
        track_count: known_tracks.len(),
        output_path: request.output_path,
    })
}

fn build_rekordbox_xml(known_tracks: &[TrackInfo], playlists: &[Playlist]) -> String {
    let mut output = String::new();
    output.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    output.push_str("<DJ_PLAYLISTS Version=\"1.0.0\">\n");
    output.push_str("  <PRODUCT Name=\"Cratekeeper\" Version=\"0.1.0\"/>\n");
    output.push_str("  <COLLECTION Entries=\"");
    output.push_str(&known_tracks.len().to_string());
    output.push_str("\">\n");

    for (idx, track) in known_tracks.iter().enumerate() {
        let location = format!("file://localhost{}", escape_xml(&track.path));
        output.push_str("    <TRACK TrackID=\"");
        output.push_str(&(idx + 1).to_string());
        output.push_str("\" Name=\"");
        let name = track.title.as_deref().unwrap_or_else(|| {
            track
                .file_name
                .strip_suffix(&format!(".{}", track.extension))
                .unwrap_or(&track.file_name)
        });
        output.push_str(&escape_xml(name));
        output.push('"');
        for (attribute, value) in [
            ("Artist", track.artist.as_deref()),
            ("Album", track.album.as_deref()),
            ("Genre", track.genre.as_deref()),
            ("Year", track.year.as_deref()),
            ("AverageBpm", track.bpm.as_deref()),
            ("Tonality", track.musical_key.as_deref()),
        ] {
            if let Some(value) = value.filter(|value| !value.trim().is_empty()) {
                output.push(' ');
                output.push_str(attribute);
                output.push_str("=\"");
                output.push_str(&escape_xml(value));
                output.push('"');
            }
        }
        output.push_str(" Location=\"");
        output.push_str(&location);
        output.push_str("\"/>\n");
    }

    output.push_str("  </COLLECTION>\n");
    output.push_str("  <PLAYLISTS>\n");
    output.push_str("    <NODE Type=\"0\" Name=\"ROOT\" Count=\"");

    let genre_count = playlists
        .iter()
        .map(|(genre, _, _)| genre.clone())
        .collect::<HashSet<_>>()
        .len();
    output.push_str(&genre_count.to_string());
    output.push_str("\">\n");

    let mut by_genre: Vec<GenrePlaylists> = Vec::new();
    for (genre, year, ids) in playlists {
        if let Some((_, existing)) = by_genre.iter_mut().find(|(g, _)| g == genre) {
            existing.push((year.clone(), ids.clone()));
        } else {
            by_genre.push((genre.clone(), vec![(year.clone(), ids.clone())]));
        }
    }

    for (genre, mut year_playlists) in by_genre {
        year_playlists.sort_by(|(left, _), (right, _)| left.cmp(right));
        output.push_str("      <NODE Type=\"0\" Name=\"");
        output.push_str(&escape_xml(&genre));
        output.push_str("\" Count=\"");
        output.push_str(&year_playlists.len().to_string());
        output.push_str("\">\n");

        for (year, ids) in year_playlists {
            output.push_str("        <NODE Type=\"1\" Name=\"");
            output.push_str(&escape_xml(&year));
            output.push_str("\" KeyType=\"0\" Entries=\"");
            output.push_str(&ids.len().to_string());
            output.push_str("\">\n");
            for id in ids {
                output.push_str("          <TRACK Key=\"");
                output.push_str(&id.to_string());
                output.push_str("\"/>\n");
            }
            output.push_str("        </NODE>\n");
        }
        output.push_str("      </NODE>\n");
    }

    output.push_str("    </NODE>\n");
    output.push_str("  </PLAYLISTS>\n");
    output.push_str("</DJ_PLAYLISTS>\n");

    output
}

fn escape_xml(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::export::db::export_rekordbox_db;

    use crate::library::Library;
    use crate::scan::SortedRequest;
    use crate::tags::TrackInfo;
    use crate::test_support::{run_after_lock, temp_library, text, write_mp3};
    use std::fs;

    #[test]
    fn rekordbox_xml_includes_embedded_track_metadata() {
        let tracks = vec![TrackInfo {
            path: "/Music/Artist - Track.mp3".to_string(),
            file_name: "Artist - Track.mp3".to_string(),
            extension: "mp3".to_string(),
            size_bytes: 0,
            created_epoch: 0,
            modified_epoch: 0,
            duration_seconds: None,
            bitrate_kbps: None,
            title: Some("Track".to_string()),
            artist: Some("Artist".to_string()),
            album: Some("Album".to_string()),
            genre: Some("House".to_string()),
            year: Some("2026".to_string()),
            bpm: Some("128".to_string()),
            musical_key: Some("8A".to_string()),
            rating: 0,
            tags: Vec::new(),
        }];

        let xml = build_rekordbox_xml(
            &tracks,
            &[("House".to_string(), "2026".to_string(), vec![1])],
        );

        assert!(xml.contains("Name=\"Track\""));
        assert!(xml.contains("Artist=\"Artist\""));
        assert!(xml.contains("Album=\"Album\""));
        assert!(xml.contains("Genre=\"House\""));
        assert!(xml.contains("Year=\"2026\""));
        assert!(xml.contains("AverageBpm=\"128\""));
        assert!(xml.contains("Tonality=\"8A\""));
    }

    #[test]
    fn rekordbox_xml_orders_year_playlists_ascending() {
        let xml = build_rekordbox_xml(
            &[],
            &[
                ("House".to_string(), "2024".to_string(), vec![2]),
                ("House".to_string(), "1999".to_string(), vec![1]),
            ],
        );

        assert!(xml.find("Name=\"1999\"").unwrap() < xml.find("Name=\"2024\"").unwrap());
    }

    #[test]
    fn both_exports_wait_for_other_file_changes() {
        // The reserved genre makes the database export stop before it looks for rekordbox.
        let root = temp_library("wait-export", &["Commercial/2024/c.mp3"]);
        let xml = run_after_lock(|| {
            export_rekordbox_xml(ExportXmlRequest {
                library: Library::Electronic,
                root: text(&root),
                output_path: text(&root.join("rekordbox.xml")),
            })
        });
        let db = run_after_lock(|| {
            export_rekordbox_db(SortedRequest {
                library: Library::Electronic,
                root: text(&root),
            })
        });
        assert!(xml.err().unwrap().contains("Rename the genre folder"));
        assert!(db.err().unwrap().contains("Rename the genre folder"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn xml_export_maps_commercial_and_refuses_the_reserved_genre() {
        let root = temp_library("xml", &["Pop/a.mp3", "Schlager/b.mp3"]);
        let output = root.join("rekordbox.xml");
        let run = |library| {
            export_rekordbox_xml(ExportXmlRequest {
                library,
                root: text(&root),
                output_path: text(&output),
            })
        };
        let result = run(Library::Commercial).unwrap();
        assert_eq!(
            (
                result.folder_count,
                result.playlist_count,
                result.track_count
            ),
            (1, 2, 2)
        );
        let xml = fs::read_to_string(&output).unwrap();
        assert!(xml.contains(r#"<NODE Type="0" Name="Commercial" Count="2">"#));
        assert!(xml.contains(r#"<NODE Type="1" Name="Pop" KeyType="0" Entries="1">"#));

        // Any letter case, and both exports go through export_groups before they write.
        write_mp3(&root.join("commercial/2024/c.mp3"), 0);
        fs::remove_file(&output).unwrap();
        assert!(run(Library::Electronic)
            .err()
            .unwrap()
            .contains("Rename the genre folder"));
        assert!(!output.exists());
        let refused = export_rekordbox_db(SortedRequest {
            library: Library::Electronic,
            root: text(&root),
        })
        .err()
        .unwrap();
        assert!(refused.contains("Rename the genre folder"));
        assert!(!root.join("_BACKUP_ORGANIZE").exists());
        fs::remove_dir_all(root).unwrap();
    }
}
