//! Moving tracks into genres, to the trash, and back.

use crate::library::{is_valid_year, Library};
use serde::{Deserialize, Serialize};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::{fs, thread};

#[derive(Deserialize)]
pub(crate) struct MovePlanRequest {
    library: Library,
    root: String,
    source_path: String,
    target_genre: String,
    /// Ignored for Commercial, which has no year folders.
    year: String,
}

#[derive(Serialize)]
pub(crate) struct MovePlan {
    target_dir: String,
    target_path: String,
    rename_candidate: String,
    conflict: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ConflictDecision {
    Skip,
    Overwrite,
    Rename,
}

#[derive(Deserialize)]
pub(crate) struct ExecuteMoveRequest {
    source_path: String,
    target_path: String,
    rename_candidate: String,
    conflict: bool,
    decision: Option<ConflictDecision>,
}

#[derive(Serialize)]
pub(crate) struct MoveResult {
    status: String,
    moved_to: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct UndoMoveRequest {
    from_path: String,
    to_path: String,
}

#[derive(Deserialize)]
pub(crate) struct DeleteTrackRequest {
    root: String,
    path: String,
}

#[derive(Serialize)]
pub(crate) struct DeleteTrackResult {
    status: String,
    moved_to: Option<String>,
}

#[tauri::command]
pub(crate) fn plan_move(request: MovePlanRequest) -> Result<MovePlan, String> {
    let source_path = PathBuf::from(&request.source_path);
    if !source_path.is_file() {
        return Err("Source file no longer exists.".to_string());
    }

    let target_genre = request.target_genre.trim();
    if target_genre.is_empty() {
        return Err("Choose a target genre first.".to_string());
    }

    let mut target_dir = PathBuf::from(&request.root).join(target_genre);
    if request.library == Library::Electronic {
        let year = request.year.trim();
        if !is_valid_year(year) {
            return Err("Move year is required and must be four digits.".to_string());
        }
        target_dir.push(year);
    }
    let file_name = source_path
        .file_name()
        .map(|v| v.to_string_lossy().to_string())
        .ok_or_else(|| "Invalid source file name.".to_string())?;

    let target_path = target_dir.join(file_name);
    let rename_candidate = unique_candidate(&target_path);
    let conflict = target_path.exists() && source_path != target_path;

    Ok(MovePlan {
        target_dir: target_dir.to_string_lossy().to_string(),
        target_path: target_path.to_string_lossy().to_string(),
        rename_candidate: rename_candidate.to_string_lossy().to_string(),
        conflict,
    })
}

#[tauri::command]
pub(crate) fn execute_move(request: ExecuteMoveRequest) -> Result<MoveResult, String> {
    let source_path = PathBuf::from(&request.source_path);
    if !source_path.exists() {
        return Err("Source file no longer exists.".to_string());
    }

    let mut final_target = PathBuf::from(&request.target_path);
    if request.conflict {
        match request.decision {
            Some(ConflictDecision::Skip) => {
                return Ok(MoveResult {
                    status: "skipped".to_string(),
                    moved_to: None,
                })
            }
            Some(ConflictDecision::Overwrite) => {
                if final_target.exists() {
                    fs::remove_file(&final_target).map_err(|e| e.to_string())?;
                }
            }
            Some(ConflictDecision::Rename) => {
                final_target = PathBuf::from(&request.rename_candidate);
            }
            None => return Err("Conflict decision is required.".to_string()),
        }
    }

    if let Some(parent) = final_target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    rename_with_retry(&source_path, &final_target).map_err(|e| e.to_string())?;
    Ok(MoveResult {
        status: "moved".to_string(),
        moved_to: Some(final_target.to_string_lossy().to_string()),
    })
}

#[tauri::command]
pub(crate) fn undo_move(request: UndoMoveRequest) -> Result<(), String> {
    let from = PathBuf::from(&request.from_path);
    let to = PathBuf::from(&request.to_path);
    if !from.exists() {
        return Err("Undo source does not exist anymore.".to_string());
    }
    if to.exists() {
        return Err("Original path already exists. Undo aborted.".to_string());
    }
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    rename_with_retry(&from, &to).map_err(|e| e.to_string())
}

fn rename_with_retry(source: &Path, target: &Path) -> std::io::Result<()> {
    for attempt in 0..6 {
        match fs::rename(source, target) {
            Ok(()) => return Ok(()),
            Err(error)
                if attempt < 5
                    && matches!(error.kind(), ErrorKind::PermissionDenied | ErrorKind::Other) =>
            {
                thread::sleep(std::time::Duration::from_millis(120));
            }
            Err(error) => return Err(error),
        }
    }
    unreachable!()
}

#[tauri::command]
pub(crate) fn delete_track(request: DeleteTrackRequest) -> Result<DeleteTrackResult, String> {
    let root = PathBuf::from(&request.root);
    let path = PathBuf::from(&request.path);
    if !path.exists() {
        return Err("File no longer exists.".to_string());
    }
    if !path.is_file() {
        return Err("Path is not a file.".to_string());
    }

    let mut last_error = String::new();
    for attempt in 0..6 {
        match fs::remove_file(&path) {
            Ok(_) => {
                return Ok(DeleteTrackResult {
                    status: "deleted".to_string(),
                    moved_to: None,
                })
            }
            Err(err) => {
                last_error = err.to_string();
                if err.kind() != ErrorKind::PermissionDenied && err.kind() != ErrorKind::Other {
                    break;
                }

                if attempt < 5 {
                    thread::sleep(std::time::Duration::from_millis(120));
                }
            }
        }
    }

    let trash_dir = root.join("_BACKUP_ORGANIZE").join("_TRASH");
    fs::create_dir_all(&trash_dir).map_err(|e| e.to_string())?;
    let file_name = path
        .file_name()
        .ok_or_else(|| "Invalid file name for delete operation.".to_string())?;
    let trash_target = unique_candidate(&trash_dir.join(file_name));

    match fs::rename(&path, &trash_target) {
        Ok(_) => Ok(DeleteTrackResult {
            status: "trashed".to_string(),
            moved_to: Some(trash_target.to_string_lossy().to_string()),
        }),
        Err(trash_error) => Err(format!(
            "Could not delete file '{}': {}. Also failed to move to trash: {}",
            path.to_string_lossy(),
            last_error,
            trash_error
        )),
    }
}

pub(crate) fn unique_candidate(target_path: &Path) -> PathBuf {
    if !target_path.exists() {
        return target_path.to_path_buf();
    }

    let parent = target_path
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_default();
    let stem = target_path
        .file_stem()
        .map(|v| v.to_string_lossy().to_string())
        .unwrap_or_else(|| "track".to_string());
    let ext = target_path
        .extension()
        .map(|v| v.to_string_lossy().to_string())
        .unwrap_or_default();

    let mut idx = 1;
    loop {
        let candidate = if ext.is_empty() {
            parent.join(format!("{} ({})", stem, idx))
        } else {
            parent.join(format!("{} ({}).{}", stem, idx, ext))
        };

        if !candidate.exists() {
            return candidate;
        }
        idx += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::Library;
    use crate::test_support::{temp_library, text};
    use std::fs;

    #[test]
    fn commercial_moves_into_the_genre_and_electronic_needs_a_year() {
        let root = temp_library("plan", &["00 New/x.mp3", "Schlager/x.mp3"]);
        let plan = |library, genre: &str, year: &str| {
            plan_move(MovePlanRequest {
                library,
                root: text(&root),
                source_path: text(&root.join("00 New/x.mp3")),
                target_genre: genre.into(),
                year: year.into(),
            })
        };
        for year in ["", "2020"] {
            let free = plan(Library::Commercial, "Pop", year).unwrap();
            assert_eq!(
                (free.target_path, free.conflict),
                (text(&root.join("Pop/x.mp3")), false)
            );
        }
        let taken = plan(Library::Commercial, "Schlager", "").unwrap();
        assert!(taken.conflict);
        assert_eq!(
            taken.rename_candidate,
            text(&root.join("Schlager/x (1).mp3"))
        );
        assert!(plan(Library::Electronic, "Pop", "").is_err());
        assert_eq!(
            plan(Library::Electronic, "Pop", "2020")
                .unwrap()
                .target_path,
            text(&root.join("Pop/2020/x.mp3"))
        );
        fs::remove_dir_all(root).unwrap();
    }
}
