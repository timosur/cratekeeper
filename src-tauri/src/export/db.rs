//! Writing to rekordbox's master.db, only through rbl-db.

use crate::export::{export_groups, COMMERCIAL_FOLDER, FAVS_PLAYLIST};
use crate::library::{is_valid_year, Library, TrackGroup};
use crate::moves::lock_files;
use crate::scan::SortedRequest;
use crate::tags::file_stars;
use rbl_db::write::{ImportOutcome, Writer, ATTRIBUTE_FOLDER, ATTRIBUTE_PLAYLIST, ROOT};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

#[derive(Serialize, Default)]
pub(crate) struct ExportDbResult {
    pub(crate) playlist_count: usize,
    pub(crate) added_count: usize,
    pub(crate) existing_count: usize,
    pub(crate) deleted_count: usize,
    pub(crate) relocated_count: usize,
    pub(crate) removed_count: usize,
    pub(crate) favorite_count: usize,
    pub(crate) refused: Vec<String>,
}

#[tauri::command(async)]
pub(crate) fn export_rekordbox_db(request: SortedRequest) -> Result<ExportDbResult, String> {
    let _lock = lock_files();
    let root = PathBuf::from(&request.root);
    let (genres, groups) = export_groups(request.library, &root)?;
    let location = rbl_db::detect().map_err(|e| e.to_string())?;
    write_rekordbox_db(location, request.library, &root, &genres, groups)
}

/// Alltime Favs first, then by name (four-digit years oldest first).
fn genre_folder_order(a: &str, b: &str) -> std::cmp::Ordering {
    (a != FAVS_PLAYLIST, a).cmp(&(b != FAVS_PLAYLIST, b))
}

/// Imports the tracks into master.db and files them under folder / playlist as given in `groups`
/// (see `export_groups`), plus an Alltime Favs playlist per folder with its 5-star tracks.
/// Safe to rerun: known files, folders, playlists and memberships are reused.
/// Deletes year playlists under a genre on disk whose Year folder is gone or empty; for Commercial,
/// playlists of genre folders that are on disk but empty.
pub(crate) fn write_rekordbox_db(
    location: rbl_db::LibraryLocation,
    library: Library,
    root: &Path,
    genres: &[String],
    groups: Vec<TrackGroup>,
) -> Result<ExportDbResult, String> {
    // Refuses while rekordbox runs; backs master.db up before the first write.
    let mut writer = Writer::open(location, root.join("_BACKUP_ORGANIZE").join("rekordbox-db"))
        .map_err(message)?;
    let mut result = ExportDbResult::default();

    refuse_taken_names(&writer, &groups)?;
    // The is_dir guard keeps an unmounted root from looking like every file was deleted.
    if root.is_dir() {
        follow_moved_files(&mut writer, root, &groups, &mut result)?;
    }
    let on_disk: HashSet<(String, String)> = groups
        .iter()
        .map(|(folder, playlist, _)| (folder.clone(), playlist.clone()))
        .collect();
    for (folder, ids) in file_groups(&mut writer, groups, &mut result)? {
        result.favorite_count += update_favourites(&mut writer, &folder, &ids)?;
        // New playlists are appended; reorder so they land in place.
        writer
            .sort_children_with_undo(&folder, genre_folder_order)
            .map_err(message)?;
    }
    result.deleted_count = delete_stale_playlists(&mut writer, library, genres, &on_disk)?;
    Ok(result)
}

/// For errors of rbl-db and of the rusqlite connection it hands out; that crate is not a direct dependency here.
fn message(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Names are matched whatever they belong to. Stop before the first write if one is taken by
/// something else, instead of failing halfway.
fn refuse_taken_names(writer: &Writer, groups: &[TrackGroup]) -> Result<(), String> {
    let kind_of = |id: &str| -> Result<i64, String> {
        let connection = writer.library().connection();
        connection
            .query_row(
                "SELECT Attribute FROM djmdPlaylist WHERE ID = ?1",
                [id],
                |r| r.get(0),
            )
            .map_err(message)
    };
    for (folder_name, playlist_name, _) in groups {
        let Some(folder) = writer.child_named(ROOT, folder_name).map_err(message)? else {
            continue;
        };
        if kind_of(&folder)? != ATTRIBUTE_FOLDER {
            return Err(format!("rekordbox has a playlist \"{folder_name}\" where the export needs a folder. Rename it in rekordbox and export again."));
        }
        for name in [playlist_name, FAVS_PLAYLIST] {
            if let Some(id) = writer.child_named(&folder, name).map_err(message)? {
                if kind_of(&id)? != ATTRIBUTE_PLAYLIST {
                    return Err(format!("\"{folder_name}/{name}\" in rekordbox is a folder or smart playlist, but the export needs a playlist there. Rename it in rekordbox and export again."));
                }
            }
        }
    }
    Ok(())
}

/// Import matches by exact path, so a file moved/renamed/deleted under the root leaves a row
/// pointing nowhere and its new path becomes a second track. Point such a row at the one
/// unimported file of the same name (keeps cues and memberships), otherwise drop it.
fn follow_moved_files(
    writer: &mut Writer,
    root: &Path,
    groups: &[TrackGroup],
    result: &mut ExportDbResult,
) -> Result<(), String> {
    let rows: Vec<(String, String)> = writer
        .library()
        .connection()
        .prepare("SELECT ID, COALESCE(FolderPath, '') FROM djmdContent WHERE rb_local_deleted = 0")
        .and_then(|mut stmt| {
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<Vec<_>, _>>()
        })
        .map_err(message)?;
    let on_disk: HashSet<&Path> = groups
        .iter()
        .flat_map(|(_, _, paths)| paths)
        .map(PathBuf::as_path)
        .collect();
    let lowercase = |path: &Path| path.to_string_lossy().to_lowercase();
    let by_lowercase: HashMap<String, &Path> = on_disk
        .iter()
        .map(|path| (lowercase(path), *path))
        .collect();
    let mut gone = Vec::new();
    for (id, stored) in rows {
        let stored = Path::new(&stored);
        if !stored.starts_with(root) {
            continue;
        }
        // Unreadable is not gone.
        if stored.try_exists().unwrap_or(true) {
            // Still found after a rename from "pop" to "Pop", but the import compares the spelling.
            if let Some(path) = by_lowercase
                .get(&lowercase(stored))
                .filter(|_| !on_disk.contains(stored))
            {
                if writer.track_id_at(path).map_err(message)?.is_none() {
                    writer.relocate(&id, path).map_err(message)?;
                    result.relocated_count += 1;
                }
            }
            continue;
        }
        if let Some(path) = moved_to(writer, stored, groups)? {
            writer.relocate(&id, path).map_err(message)?;
            result.relocated_count += 1;
        } else {
            gone.push(id);
        }
    }
    if !gone.is_empty() {
        writer.delete_tracks(&gone).map_err(message)?;
        result.removed_count = gone.len();
    }
    Ok(())
}

/// The one unimported file a missing one was moved to. Of several with its name the one sharing
/// the most parent folders wins, so a renamed genre keeps its rows; none if that is not clear.
fn moved_to<'a>(
    writer: &Writer,
    stored: &Path,
    groups: &'a [TrackGroup],
) -> Result<Option<&'a PathBuf>, String> {
    let shared_folders = |path: &Path| {
        path.components()
            .rev()
            .zip(stored.components().rev())
            .take_while(|(a, b)| a == b)
            .count()
    };
    let mut candidates = Vec::new();
    for (_, _, paths) in groups {
        for path in paths.iter().filter(|p| p.file_name() == stored.file_name()) {
            if writer.track_id_at(path).map_err(message)?.is_none() {
                candidates.push(path);
            }
        }
    }
    let best = candidates.iter().map(|path| shared_folders(path)).max();
    candidates.retain(|path| Some(shared_folders(path)) == best);
    Ok(match candidates[..] {
        [path] => Some(path),
        _ => None,
    })
}

/// Imports the files and fills one playlist per group. Returns each folder's rekordbox id with
/// the track ids filed under it this run.
fn file_groups(
    writer: &mut Writer,
    groups: Vec<TrackGroup>,
    result: &mut ExportDbResult,
) -> Result<Vec<(String, Vec<String>)>, String> {
    // Folder name, its rekordbox id and its track ids.
    let mut folder_tracks: Vec<(String, String, Vec<String>)> = Vec::new();

    for (folder_name, playlist_name, paths) in groups {
        let mut ids = Vec::new();
        for (path, outcome) in paths
            .iter()
            .zip(writer.import_files(&paths).map_err(message)?)
        {
            match outcome {
                ImportOutcome::Added(id) => {
                    result.added_count += 1;
                    // The file's stars go in once, on import; afterwards rekordbox/rbxport own the rating.
                    let stars = file_stars(path);
                    if stars > 0 {
                        writer.set_rating(&id, stars).map_err(message)?;
                    }
                    ids.push(id);
                }
                ImportOutcome::Existing(id) => {
                    result.existing_count += 1;
                    ids.push(id);
                }
                ImportOutcome::Refused(reason) => {
                    result.refused.push(format!("{}: {reason}", path.display()))
                }
            }
        }
        if ids.is_empty() {
            continue;
        }

        let folder = match writer.child_named(ROOT, &folder_name).map_err(message)? {
            Some(id) => id,
            None => writer.create_folder(&folder_name, ROOT).map_err(message)?,
        };
        let playlist = match writer
            .child_named(&folder, &playlist_name)
            .map_err(message)?
        {
            Some(id) => id,
            None => writer
                .create_playlist(&playlist_name, &folder)
                .map_err(message)?,
        };
        // Exactly what is on disk, so a track moved to another folder leaves the playlist.
        writer.set_tracks(&playlist, &ids).map_err(message)?;
        result.playlist_count += 1;
        match folder_tracks
            .iter_mut()
            .find(|(name, _, _)| *name == folder_name)
        {
            Some((_, _, all)) => all.extend(ids),
            None => folder_tracks.push((folder_name, folder, ids)),
        }
    }
    Ok(folder_tracks
        .into_iter()
        .map(|(_, folder, ids)| (folder, ids))
        .collect())
}

/// Makes the folder's Alltime Favs hold exactly its 5-star tracks among `ids`; returns how many.
fn update_favourites(writer: &mut Writer, folder: &str, ids: &[String]) -> Result<usize, String> {
    let mut favs = Vec::new();
    for id in ids {
        let stars: i64 = writer
            .library()
            .connection()
            .query_row(
                "SELECT COALESCE(Rating, 0) FROM djmdContent WHERE ID = ?1",
                [id],
                |r| r.get(0),
            )
            .map_err(message)?;
        if stars == 5 {
            favs.push(id.clone());
        }
    }

    let existing = writer.child_named(folder, FAVS_PLAYLIST).map_err(message)?;
    if let Some(keep) = &existing {
        // Earlier versions created a new Alltime Favs on every export; drop those copies.
        let copies: Vec<String> = writer
            .library()
            .connection()
            .prepare(
                "SELECT ID FROM djmdPlaylist
                 WHERE ParentID = ?1 AND Name = ?2 AND ID != ?3 AND Attribute = ?4 AND rb_local_deleted = 0",
            )
            .and_then(|mut stmt| {
                stmt.query_map((folder, FAVS_PLAYLIST, keep, ATTRIBUTE_PLAYLIST), |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()
            })
            .map_err(message)?;
        for id in copies {
            writer.delete_playlist(&id).map_err(message)?;
        }
    }
    let playlist = match existing {
        Some(id) => Some(id),
        None if favs.is_empty() => None,
        None => Some(
            writer
                .create_playlist(FAVS_PLAYLIST, folder)
                .map_err(message)?,
        ),
    };
    let Some(playlist) = playlist else {
        return Ok(0);
    };
    let members: Vec<String> = writer
        .library()
        .connection()
        .prepare(
            "SELECT ContentID FROM djmdSongPlaylist
             WHERE PlaylistID = ?1 AND rb_local_deleted = 0",
        )
        .and_then(|mut stmt| {
            stmt.query_map([&playlist], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()
        })
        .map_err(message)?;
    // No longer 5 stars, or no longer filed under this folder on disk.
    let gone: Vec<String> = members
        .into_iter()
        .filter(|id| !favs.contains(id))
        .collect();
    if !gone.is_empty() {
        writer.remove_tracks(&playlist, &gone).map_err(message)?;
    }
    if !favs.is_empty() {
        writer.add_tracks(&playlist, &favs).map_err(message)?;
    }
    Ok(favs.len())
}

/// Only plain playlists named like a year (Commercial: like a genre): hand-made playlists and smart lists stay.
/// Returns how many were deleted.
fn delete_stale_playlists(
    writer: &mut Writer,
    library: Library,
    genres: &[String],
    on_disk: &HashSet<(String, String)>,
) -> Result<usize, String> {
    let mut deleted = 0;
    let commercial = [COMMERCIAL_FOLDER.to_string()];
    let folder_names = if library == Library::Commercial {
        &commercial[..]
    } else {
        genres
    };
    for folder_name in folder_names {
        let Some(folder) = writer.child_named(ROOT, folder_name).map_err(message)? else {
            continue;
        };
        let stale = writer
            .library()
            .connection()
            .prepare(
                "SELECT ID, Name FROM djmdPlaylist
                 WHERE ParentID = ?1 AND Attribute = ?2 AND rb_local_deleted = 0",
            )
            .and_then(|mut stmt| {
                stmt.query_map((&folder, ATTRIBUTE_PLAYLIST), |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                })?
                .collect::<Result<Vec<_>, _>>()
            })
            .map_err(message)?
            .into_iter()
            .filter(|(_, name)| {
                let ours = match library {
                    Library::Electronic => is_valid_year(name),
                    Library::Commercial => genres.contains(name),
                };
                ours && !on_disk.contains(&(folder_name.clone(), name.clone()))
            })
            .collect::<Vec<_>>();
        for (id, _) in stale {
            writer.delete_playlist(&id).map_err(message)?;
            deleted += 1;
        }
    }
    Ok(deleted)
}
