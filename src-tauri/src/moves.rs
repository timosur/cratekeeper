//! Moving tracks into genres, to the trash, and back.

use crate::backup::copy_to_partial;
use crate::library::{
    check_library_root, discover_genres, find_incoming_dir, is_valid_year, other_library, Library,
    LibraryRoot, RootStatus,
};
use crate::scan::{find_duplicates, DuplicateCopy, SortedRequest};
use crate::tags::file_stars;
use crate::vinyl::drafts::millis;
use serde::{Deserialize, Serialize};
use std::ffi::OsStr;
use std::io::{self, ErrorKind};
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::{fs, thread};
use tokio::runtime::{Handle, RuntimeFlavor};
use tokio::task::block_in_place;

pub(crate) struct MovePlanRequest {
    pub(crate) library: Library,
    pub(crate) root: String,
    pub(crate) source_path: String,
    pub(crate) target_genre: String,
    /// Ignored for Commercial, which has no year folders.
    pub(crate) year: String,
}

pub(crate) struct MovePlan {
    pub(crate) target_path: String,
    pub(crate) rename_candidate: String,
    pub(crate) conflict: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ConflictDecision {
    Overwrite,
    Rename,
}

pub(crate) struct ExecuteMoveRequest {
    pub(crate) source_path: String,
    pub(crate) target_path: String,
    pub(crate) rename_candidate: String,
    pub(crate) conflict: bool,
    pub(crate) decision: Option<ConflictDecision>,
}

#[derive(Serialize)]
pub(crate) struct MoveResult {
    pub(crate) status: String,
    pub(crate) moved_to: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct UndoMoveRequest {
    pub(crate) from_path: String,
    pub(crate) to_path: String,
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

#[derive(Deserialize)]
pub(crate) struct SortRequest {
    pub(crate) library: Library,
    pub(crate) root: String,
    pub(crate) path: String,
    pub(crate) genre: String,
    /// Ignored for Commercial.
    pub(crate) year: String,
    /// The user's answer after a "conflict".
    pub(crate) on_conflict: Option<ConflictDecision>,
}

#[derive(Deserialize)]
pub(crate) struct ResolveRequest {
    pub(crate) library: Library,
    pub(crate) root: String,
    /// The copies the user was shown.
    pub(crate) paths: Vec<String>,
    pub(crate) keep: String,
    /// Where the kept copy goes, if not where it is.
    pub(crate) target_genre: Option<String>,
}

/// One undo step: the file is at `from_path` and came from `to_path`.
#[derive(Serialize)]
pub(crate) struct Moved {
    pub(crate) from_path: String,
    pub(crate) to_path: String,
}

#[derive(Serialize)]
pub(crate) struct Resolved {
    pub(crate) moves: Vec<Moved>,
    /// Why it stopped before the end.
    pub(crate) error: Option<String>,
}

/// Held for the changes that move, rename, rate or export library files and for finishing and
/// deleting a vinyl record. Add files and downloads don't take it: they only add files under free
/// names. Not reentrant: take it in commands only.
pub(crate) fn lock_files() -> MutexGuard<'static, ()> {
    static FILES: Mutex<()> = Mutex::new(());
    wait_for_lock(&FILES)
}

/// Takes a lock that guards no data, so one left by a panic is as good as new.
pub(crate) fn wait_for_lock(lock: &Mutex<()>) -> MutexGuard<'_, ()> {
    let wait = || lock.lock().unwrap_or_else(PoisonError::into_inner);
    match Handle::try_current() {
        // Commands wait on the runtime the phone server runs on, which must go on meanwhile.
        Ok(runtime) if runtime.runtime_flavor() == RuntimeFlavor::MultiThread => {
            block_in_place(wait)
        }
        _ => wait(),
    }
}

pub(crate) fn plan_move(request: MovePlanRequest) -> Result<MovePlan, String> {
    let source_path = PathBuf::from(&request.source_path);
    if !source_path.is_file() {
        return Err("Source file no longer exists.".to_string());
    }

    let mut target_dir = PathBuf::from(&request.root).join(&request.target_genre);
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
        target_path: target_path.to_string_lossy().to_string(),
        rename_candidate: rename_candidate.to_string_lossy().to_string(),
        conflict,
    })
}

const APPEARED: &str = "A file with this name has just appeared in the target folder. Try again.";

/// Moves as `plan_move` found it; the caller holds the lock.
pub(crate) fn move_as_planned(request: ExecuteMoveRequest) -> Result<MoveResult, String> {
    let source_path = PathBuf::from(&request.source_path);
    if !source_path.exists() {
        return Err("Source file no longer exists.".to_string());
    }

    let mut final_target = PathBuf::from(&request.target_path);
    let mut overwrite = false;
    if request.conflict {
        match request.decision {
            // The move replaces it, so a failed move leaves it in place.
            Some(ConflictDecision::Overwrite) => overwrite = true,
            Some(ConflictDecision::Rename) => {
                final_target = PathBuf::from(&request.rename_candidate);
            }
            None => return Err("Conflict decision is required.".to_string()),
        }
    }

    if let Some(parent) = final_target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    // The plan is older than this move: a file may have appeared at the target since.
    if !overwrite && is_taken(&source_path, &final_target).map_err(|e| e.to_string())? {
        return Err(APPEARED.to_string());
    }
    move_file(&source_path, &final_target, overwrite).map_err(|e| match e.kind() {
        ErrorKind::AlreadyExists => APPEARED.to_string(),
        _ => e.to_string(),
    })?;
    Ok(MoveResult {
        status: "moved".to_string(),
        moved_to: Some(final_target.to_string_lossy().to_string()),
    })
}

fn check_genre(root: &str, genre: &str) -> Result<(), String> {
    // As listed: another spelling or a path would make or reach another folder.
    if discover_genres(Path::new(root))?.iter().any(|g| g == genre) {
        Ok(())
    } else {
        Err("This genre no longer exists.".to_string())
    }
}

/// Everything sorting a track needs; only then the plan for it.
pub(crate) fn plan_sort(request: MovePlanRequest) -> Result<MovePlan, String> {
    let source = Path::new(&request.source_path);
    if !source.is_file() {
        return Err("Source file no longer exists.".to_string());
    }
    check_genre(&request.root, &request.target_genre)?;
    let is_mp3 = source
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("mp3"));
    if is_mp3 && file_stars(source) == 0 {
        return Err("Rate the track first.".to_string());
    }
    plan_move(request)
}

/// Sort: moves an incoming track into a genre. A taken name moves nothing and answers "conflict".
// async, like every command that takes the lock: waiting must not freeze the window.
#[tauri::command(async)]
pub(crate) fn sort_track(request: SortRequest) -> Result<MoveResult, String> {
    let _lock = lock_files();
    sort_locked(request)
}

/// `sort_track` for a caller that holds the lock.
pub(crate) fn sort_locked(request: SortRequest) -> Result<MoveResult, String> {
    let plan = plan_sort(MovePlanRequest {
        library: request.library,
        root: request.root,
        source_path: request.path.clone(),
        target_genre: request.genre,
        year: request.year,
    })?;
    if plan.conflict && request.on_conflict.is_none() {
        return Ok(MoveResult {
            status: "conflict".to_string(),
            moved_to: None,
        });
    }
    move_as_planned(ExecuteMoveRequest {
        source_path: request.path,
        target_path: plan.target_path,
        rename_candidate: plan.rename_candidate,
        conflict: plan.conflict,
        decision: request.on_conflict,
    })
}

/// Moves a file into the library's trash, next to what is there; the caller holds the lock.
pub(crate) fn trash_locked(root: &Path, source: &Path) -> Result<PathBuf, String> {
    let name = source
        .file_name()
        .filter(|_| source.is_file())
        .ok_or("Source file no longer exists.")?;
    let trash = root.join("_BACKUP_ORGANIZE").join("_TRASH");
    // With the time, so an emptied trash never hands a name to another file that an older undo step
    // would then take back.
    let name = Path::new(name);
    let mut stamped = name.file_stem().unwrap_or_default().to_os_string();
    stamped.push(format!(" ({})", millis()));
    if let Some(extension) = name.extension() {
        stamped.push(".");
        stamped.push(extension);
    }
    let target = unique_candidate(&trash.join(stamped));
    let text = target.to_string_lossy().to_string();
    move_as_planned(ExecuteMoveRequest {
        source_path: source.to_string_lossy().to_string(),
        target_path: text.clone(),
        rename_candidate: text,
        conflict: false,
        decision: None,
    })?;
    Ok(target)
}

#[tauri::command(async)]
pub(crate) fn trash_track(root: String, path: String) -> Result<MoveResult, String> {
    let _lock = lock_files();
    let target = trash_locked(Path::new(&root), Path::new(&path))?;
    Ok(MoveResult {
        status: "moved".to_string(),
        moved_to: Some(target.to_string_lossy().to_string()),
    })
}

/// Keeps one copy of a duplicate and trashes the others, in one step for everyone who asks.
// async: reads the tags of every sorted track.
#[tauri::command(async)]
pub(crate) fn resolve_duplicate(request: ResolveRequest) -> Result<Resolved, String> {
    let _lock = lock_files();
    resolve_locked(request)
}

/// `resolve_duplicate` for a caller that holds the lock.
pub(crate) fn resolve_locked(request: ResolveRequest) -> Result<Resolved, String> {
    let groups = find_duplicates(SortedRequest {
        library: request.library,
        root: request.root.clone(),
    })
    .map_err(|e| format!("Duplicate check failed: {e}"))?;
    let shown = |copy: &DuplicateCopy| request.paths.contains(&copy.track.path);
    let group = groups
        .iter()
        .find(|group| group.len() == request.paths.len() && group.iter().all(shown));
    let found = group.and_then(|group| {
        let keep = group.iter().find(|copy| copy.track.path == request.keep)?;
        Some((group, keep))
    });
    let Some((group, keep)) = found else {
        return Err("Duplicates have changed. Check the list and try again.".to_string());
    };
    if let Some(genre) = &request.target_genre {
        check_genre(&request.root, genre)?;
    }
    let others: Vec<&str> = group
        .iter()
        .map(|copy| copy.track.path.as_str())
        .filter(|path| *path != request.keep)
        .collect();
    // Through a linked folder two paths can be one file; trashing one would take the kept one along.
    let file = |path: &str| fs::metadata(path).map(|m| (m.dev(), m.ino())).ok();
    let kept_file = file(&request.keep);
    if others.iter().any(|path| file(path) == kept_file) {
        return Err(
            "These copies are the same file, reached through a linked folder. Remove the link in Finder."
                .to_string(),
        );
    }

    let mut moves = Vec::new();
    let error = trash_others_and_move(&request, &keep.year, &others, &mut moves).err();
    Ok(Resolved { moves, error })
}

/// Every move done is added to `moves`, so a failure part way can be undone.
fn trash_others_and_move(
    request: &ResolveRequest,
    year: &str,
    others: &[&str],
    moves: &mut Vec<Moved>,
) -> Result<(), String> {
    for path in others {
        let target = trash_locked(Path::new(&request.root), Path::new(path))?;
        moves.push(Moved {
            from_path: target.to_string_lossy().to_string(),
            to_path: path.to_string(),
        });
    }
    let Some(genre) = &request.target_genre else {
        return Ok(());
    };
    let plan = plan_move(MovePlanRequest {
        library: request.library,
        root: request.root.clone(),
        source_path: request.keep.clone(),
        target_genre: genre.clone(),
        year: year.to_string(),
    })?;
    let moved = move_as_planned(ExecuteMoveRequest {
        source_path: request.keep.clone(),
        target_path: plan.target_path,
        rename_candidate: plan.rename_candidate,
        conflict: plan.conflict,
        // Never overwrite: keep both.
        decision: Some(ConflictDecision::Rename),
    })?;
    if let Some(from_path) = moved.moved_to {
        moves.push(Moved {
            from_path,
            to_path: request.keep.clone(),
        });
    }
    Ok(())
}

/// Whether another file than `source` is at `target`; another spelling of its own name is not one.
pub(crate) fn is_taken(source: &Path, target: &Path) -> io::Result<bool> {
    let there = match fs::symlink_metadata(target) {
        Ok(there) => there,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error),
    };
    let source = fs::symlink_metadata(source)?;
    Ok((there.dev(), there.ino()) != (source.dev(), source.ino()))
}

/// The other library's incoming folder; `found` is what `other_library` says about it.
fn other_incoming_dir(
    library: Library,
    found: Option<(Library, LibraryRoot)>,
) -> Result<PathBuf, String> {
    let label = format!("{:?}", library.other());
    // None: the default folder does not exist, so the library is not in use at all.
    let Some((_, found)) = found.filter(|(_, found)| found.status != RootStatus::Missing) else {
        return Err(format!("{label}'s folder was not found. Connect its disk, or switch to {label} and choose a folder."));
    };
    find_incoming_dir(Path::new(&found.root)).map_err(|_| {
        format!(
            "{label} has no incoming folder. Switch to {label} and create {} first.",
            found.incoming_dir_name
        )
    })
}

/// Moves an incoming track into the other library's incoming folder, next to a same-named file.
/// `other_root` is the one the user set, if any.
// async: a move to another disk copies the file, so it must not block the window.
#[tauri::command(async)]
pub(crate) fn move_to_other_library(
    library: Library,
    root: String,
    other_root: Option<String>,
    path: String,
) -> Result<MoveResult, String> {
    let _lock = lock_files();
    move_across_locked(library, root, other_root, path)
}

/// `move_to_other_library` for a caller that holds the lock.
pub(crate) fn move_across_locked(
    library: Library,
    root: String,
    other_root: Option<String>,
    path: String,
) -> Result<MoveResult, String> {
    let source = PathBuf::from(&path);
    let incoming = find_incoming_dir(Path::new(&root))?;
    let resolved = fs::canonicalize(&source).map_err(|_| "Source file no longer exists.")?;
    if !resolved.starts_with(fs::canonicalize(incoming).map_err(|e| e.to_string())?) {
        return Err(format!("{path} is not in the incoming folder."));
    }
    let name = source.file_name().ok_or("Invalid source file name.")?;

    check_library_root(library, root, other_root.clone())?;
    let target_dir = other_incoming_dir(library, other_library(library, other_root)?)?;

    let target = unique_candidate(&target_dir.join(name));
    rename_with_retry(&source, &target).map_err(|e| e.to_string())?;
    Ok(MoveResult {
        status: "moved".to_string(),
        moved_to: Some(target.to_string_lossy().to_string()),
    })
}

/// Moves a sorted track back into its library's incoming folder, next to a same-named file.
// async: a linked genre folder can be on another disk, so the move may copy the file.
#[tauri::command(async)]
pub(crate) fn move_to_incoming(root: String, path: String) -> Result<MoveResult, String> {
    let _lock = lock_files();
    move_to_incoming_locked(root, path)
}

/// `move_to_incoming` for a caller that holds the lock.
pub(crate) fn move_to_incoming_locked(root: String, path: String) -> Result<MoveResult, String> {
    let (root, source) = (Path::new(&root), Path::new(&path));
    if !source.is_file() {
        return Err("Source file no longer exists.".to_string());
    }
    let incoming = find_incoming_dir(root)?;
    // Compared as listed, not resolved: a genre folder may be a link that leads out of the root.
    let is_sorted = source.starts_with(root)
        && !source.starts_with(&incoming)
        && !source.components().any(|part| part == Component::ParentDir);
    if !is_sorted {
        return Err(format!("{path} is not in a genre folder of this library."));
    }
    let name = source.file_name().ok_or("Invalid source file name.")?;

    let target = unique_candidate(&incoming.join(name));
    rename_with_retry(source, &target).map_err(|e| e.to_string())?;
    Ok(MoveResult {
        status: "moved".to_string(),
        moved_to: Some(target.to_string_lossy().to_string()),
    })
}

/// `false` when the file is gone from its folder, so there is nothing left to undo.
// async: moving back from another disk copies the file, so it must not block the window.
#[tauri::command(async)]
pub(crate) fn undo_move(request: UndoMoveRequest) -> Result<bool, String> {
    let _lock = lock_files();
    revert_move(request)
}

/// `undo_move` for a caller that holds the lock.
pub(crate) fn revert_move(request: UndoMoveRequest) -> Result<bool, String> {
    let from = PathBuf::from(&request.from_path);
    let to = PathBuf::from(&request.to_path);
    if !from.try_exists().map_err(|e| e.to_string())? {
        if from.parent().is_some_and(Path::is_dir) {
            return Ok(false);
        }
        return Err(
            "The folder of the moved file was not found. Connect its disk and undo again."
                .to_string(),
        );
    }
    // Not `exists`: after a change of case only, the old spelling is the file itself.
    if is_taken(&from, &to).map_err(|e| e.to_string())? {
        return Err("Original path already exists. Undo aborted.".to_string());
    }
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    rename_with_retry(&from, &to).map_err(|e| e.to_string())?;
    Ok(true)
}

pub(crate) fn rename_with_retry(source: &Path, target: &Path) -> std::io::Result<()> {
    move_file(source, target, false)
}

/// `replace`: a file at `target` may give way, also when the move has to copy.
fn move_file(source: &Path, target: &Path, replace: bool) -> io::Result<()> {
    for attempt in 0..6 {
        match fs::rename(source, target) {
            Ok(()) => return Ok(()),
            // EXDEV: source and target are on different disks.
            Err(error) if error.raw_os_error() == Some(18) => {
                return move_across_disks(source, target, replace)
            }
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

/// Copies, then removes the original, which stays untouched until the whole copy is in place.
fn move_across_disks(source: &Path, target: &Path, replace: bool) -> io::Result<()> {
    place_copy(source, target, replace)?;
    // Puts the new name on disk before the old one goes; not every file system can.
    if let Some(parent) = target.parent() {
        let _ = fs::File::open(parent).and_then(|dir| dir.sync_all());
    }
    match fs::remove_file(source) {
        // Already gone: the copy is then the only one and has to stay.
        Err(error) if error.kind() != ErrorKind::NotFound => {
            // A copy that replaced a file stays: removing it would leave neither.
            if !replace {
                let _ = fs::remove_file(target);
            }
            Err(error)
        }
        _ => Ok(()),
    }
}

/// Copies `source` into `folder` as `name`, or with a number if that is taken, and gives the path.
/// Only choosing the name and the rename hold the file lock, so that no move of the app puts a file
/// there in between and a large file holds up nothing. Not for a caller that holds the lock.
pub(crate) fn add_copy(source: &Path, folder: &Path, name: &OsStr) -> io::Result<PathBuf> {
    let wanted = folder.join(name);
    let partial = partial_path(&wanted);
    let placed = copy_to_partial(source, &partial)
        .and_then(|()| fs::File::open(&partial)?.sync_all())
        .and_then(|()| {
            let _lock = lock_files();
            let target = unique_candidate(&wanted);
            fs::rename(&partial, &target).map(|()| target)
        });
    if placed.is_err() {
        let _ = fs::remove_file(&partial);
    }
    placed
}

/// Copies to a hidden file that takes the name `target` only once it is complete and on disk.
/// A failure leaves neither, and without `replace` a file already at `target` stays.
fn place_copy(source: &Path, target: &Path, replace: bool) -> io::Result<()> {
    let partial = partial_path(target);
    let placed = copy_to_partial(source, &partial)
        .and_then(|()| fs::File::open(&partial)?.sync_all())
        .and_then(|()| {
            // shortcut: every caller holds the file lock, so only another program can create a file
            // between this check and the rename, which replaces it; std has no exclusive rename,
            // use renamex_np(RENAME_EXCL) if that ever matters.
            if !replace && target.try_exists()? {
                return Err(io::Error::new(
                    ErrorKind::AlreadyExists,
                    "a file with this name appeared at the target",
                ));
            }
            fs::rename(&partial, target)
        });
    if placed.is_err() {
        let _ = fs::remove_file(&partial);
    }
    placed
}

/// Hidden and without a media extension, so no scan lists it; unique, so two copies never share one.
fn partial_path(target: &Path) -> PathBuf {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let number = NEXT.fetch_add(1, Ordering::Relaxed);
    target.with_file_name(format!(
        ".cratekeeper-{}-{number}.partial",
        std::process::id()
    ))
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
    use crate::library::{genre_year_tracks, Library};
    use crate::scan::{library_mp3s, scan_library, ScanRequest};
    use crate::tags::file_stars;
    use crate::tags::{set_track_rating, RatingRequest};
    use crate::test_support::{run_after_lock, temp_library, text, write_mp3};
    use std::fs;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn a_rename_that_changed_only_the_case_is_undone() {
        let root = temp_library("undo-case", &["Techno/2024/New.mp3"]);
        let undone = revert_move(UndoMoveRequest {
            from_path: text(&root.join("Techno/2024/New.mp3")),
            to_path: text(&root.join("Techno/2024/new.MP3")),
        });
        assert_eq!(undone, Ok(true));
        let name = fs::read_dir(root.join("Techno/2024")).unwrap().next();
        assert_eq!(name.unwrap().unwrap().file_name(), "new.MP3");
        fs::remove_dir_all(root).unwrap();
    }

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

    #[test]
    fn a_move_to_another_disk_keeps_content_and_date_and_removes_the_original() {
        let base = temp_library("across", &["a/x.mp3"]);
        fs::create_dir_all(base.join("b")).unwrap();
        let (source, target) = (base.join("a/x.mp3"), base.join("b/x.mp3"));
        let date = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_000_000);
        fs::File::options()
            .write(true)
            .open(&source)
            .unwrap()
            .set_modified(date)
            .unwrap();
        let content = fs::read(&source).unwrap();

        move_across_disks(&source, &target, false).unwrap();

        assert!(!source.exists());
        assert_eq!(fs::read(&target).unwrap(), content);
        assert_eq!(fs::metadata(&target).unwrap().modified().unwrap(), date);
        assert_eq!(names(&base.join("b")), ["x.mp3"]);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_failed_move_to_another_disk_leaves_the_original_and_no_partial_file() {
        let base = temp_library("across-fail", &["a/x.mp3", "taken/x.mp3"]);
        let source = base.join("a/x.mp3");
        let content = fs::read(&source).unwrap();
        let set_mode = |dir: &str, mode| {
            fs::set_permissions(base.join(dir), fs::Permissions::from_mode(mode)).unwrap()
        };
        let unchanged = || assert_eq!(fs::read(&source).unwrap(), content);

        // The target folder can't be written.
        fs::create_dir_all(base.join("locked")).unwrap();
        set_mode("locked", 0o555);
        assert!(move_across_disks(&source, &base.join("locked/x.mp3"), false).is_err());
        set_mode("locked", 0o755);
        unchanged();
        assert!(names(&base.join("locked")).is_empty());

        // A file appeared at the target meanwhile.
        fs::write(base.join("taken/x.mp3"), "other").unwrap();
        assert!(move_across_disks(&source, &base.join("taken/x.mp3"), false).is_err());
        unchanged();
        assert_eq!(fs::read(base.join("taken/x.mp3")).unwrap(), b"other");
        assert_eq!(names(&base.join("taken")), ["x.mp3"]);

        // The original can't be removed: no second copy stays behind.
        fs::create_dir_all(base.join("b")).unwrap();
        set_mode("a", 0o555);
        assert!(move_across_disks(&source, &base.join("b/x.mp3"), false).is_err());
        set_mode("a", 0o755);
        unchanged();
        assert!(names(&base.join("b")).is_empty());
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_partial_copy_is_not_listed_as_a_track() {
        let root = temp_library("partial", &["00 New/x.mp3", "Pop/2020/y.mp3"]);
        for dir in ["00 New", "Pop/2020"] {
            fs::write(partial_path(&root.join(dir).join("z.mp3")), "half").unwrap();
        }
        let request = || -> ScanRequest {
            serde_json::from_value(serde_json::json!({ "root": text(&root) })).unwrap()
        };
        let incoming = serde_json::to_value(scan_library(request()).unwrap()).unwrap();
        assert_eq!(incoming["tracks"].as_array().unwrap().len(), 1);
        let all = serde_json::to_value(library_mp3s(request())).unwrap();
        assert_eq!(all.as_array().unwrap().len(), 2);
        let sorted = genre_year_tracks(Library::Electronic, &root, &["Pop".into()]).unwrap();
        assert_eq!(sorted[0].2, [root.join("Pop/2020/y.mp3")]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn undo_drops_a_gone_file_and_keeps_the_step_for_a_missing_folder_or_a_taken_path() {
        let root = temp_library("undo", &["Pop/x.mp3", "00 New/y.mp3"]);
        write_mp3(&root.join("Pop/y.mp3"), 4);
        let undo = |from: &str, to: &str| {
            undo_move(UndoMoveRequest {
                from_path: text(&root.join(from)),
                to_path: text(&root.join(to)),
            })
        };
        let read = |path: &str| fs::read(root.join(path)).unwrap();
        assert_eq!(undo("Pop/gone.mp3", "00 New/gone.mp3"), Ok(false));

        let (moved, taken) = (read("Pop/y.mp3"), read("00 New/y.mp3"));
        assert_eq!(
            undo("Pop/y.mp3", "00 New/y.mp3"),
            Err("Original path already exists. Undo aborted.".to_string())
        );
        assert_eq!((read("Pop/y.mp3"), read("00 New/y.mp3")), (moved, taken));

        assert_eq!(
            undo("Unplugged/x.mp3", "00 New/x.mp3"),
            Err(
                "The folder of the moved file was not found. Connect its disk and undo again."
                    .to_string()
            )
        );
        fs::rename(root.join("Pop"), root.join("Unplugged")).unwrap();
        assert_eq!(undo("Unplugged/x.mp3", "00 New/x.mp3"), Ok(true));
        assert!(root.join("00 New/x.mp3").is_file());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_library_that_is_not_there_at_all_is_named_in_the_refusal() {
        for (library, label) in [
            (Library::Electronic, "Commercial"),
            (Library::Commercial, "Electronic"),
        ] {
            assert_eq!(
                other_incoming_dir(library, None),
                Err(format!(
                    "{label}'s folder was not found. Connect its disk, or switch to {label} and choose a folder."
                ))
            );
        }
    }

    /// `<base>/e` with `00_NEW_IN` and `<base>/c` with `00 New`.
    fn two_libraries(name: &str, files: &[&str]) -> PathBuf {
        let base = temp_library(name, files);
        for incoming in ["e/00_NEW_IN", "c/00 New"] {
            fs::create_dir_all(base.join(incoming)).unwrap();
        }
        base
    }

    fn to_other(base: &Path, library: Library, path: &str) -> Result<PathBuf, String> {
        let (root, other) = match library {
            Library::Electronic => ("e", "c"),
            Library::Commercial => ("c", "e"),
        };
        move_to_other_library(
            library,
            text(&base.join(root)),
            Some(text(&base.join(other))),
            text(&base.join(path)),
        )
        .map(|result| PathBuf::from(result.moved_to.unwrap()))
    }

    #[test]
    fn a_track_moves_to_the_other_incoming_folder_with_its_stars_and_undo_brings_it_back() {
        let base = two_libraries("other", &["e/00_NEW_IN/x.mp3"]);
        write_mp3(&base.join("c/00 New/y.mp3"), 4);
        for (library, from, to, other) in [
            (
                Library::Electronic,
                "e/00_NEW_IN/x.mp3",
                "c/00 New/x.mp3",
                "c",
            ),
            (
                Library::Commercial,
                "c/00 New/y.mp3",
                "e/00_NEW_IN/y.mp3",
                "e",
            ),
        ] {
            let content = fs::read(base.join(from)).unwrap();
            let stars = file_stars(&base.join(from));

            assert_eq!(to_other(&base, library, from), Ok(base.join(to)));

            assert!(!base.join(from).exists());
            assert_eq!(fs::read(base.join(to)).unwrap(), content);
            assert_eq!(file_stars(&base.join(to)), stars);
            let request: ScanRequest =
                serde_json::from_value(serde_json::json!({ "root": text(&base.join(other)) }))
                    .unwrap();
            let listed = serde_json::to_value(scan_library(request).unwrap()).unwrap();
            assert!(listed["tracks"]
                .as_array()
                .unwrap()
                .iter()
                .any(|track| track["path"] == text(&base.join(to)) && track["rating"] == stars));

            let undo = UndoMoveRequest {
                from_path: text(&base.join(to)),
                to_path: text(&base.join(from)),
            };
            assert_eq!(undo_move(undo), Ok(true));
            assert_eq!(fs::read(base.join(from)).unwrap(), content);
            assert!(!base.join(to).exists());
        }
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_taken_name_in_the_other_incoming_folder_is_numbered() {
        let base = two_libraries("other-taken", &["e/00_NEW_IN/x.mp3"]);
        fs::write(base.join("c/00 New/x.mp3"), "there first").unwrap();

        let moved = to_other(&base, Library::Electronic, "e/00_NEW_IN/x.mp3");

        assert_eq!(moved, Ok(base.join("c/00 New/x (1).mp3")));
        assert!(base.join("c/00 New/x (1).mp3").is_file());
        assert_eq!(
            fs::read(base.join("c/00 New/x.mp3")).unwrap(),
            b"there first"
        );
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_move_to_a_library_that_is_not_ready_is_refused_and_creates_nothing() {
        let base = temp_library(
            "other-refused",
            &["e/00 New/x.mp3", "e/Pop/2020/y.mp3", "bare/Pop/a.mp3"],
        );
        let refused = |other: &str, path: &str| {
            let error = move_to_other_library(
                Library::Electronic,
                text(&base.join("e")),
                Some(text(&base.join(other))),
                text(&base.join(path)),
            )
            .err()
            .unwrap();
            assert!(base.join(path).is_file(), "{error}");
            error
        };
        assert_eq!(
            refused("gone", "e/00 New/x.mp3"),
            "Commercial's folder was not found. Connect its disk, or switch to Commercial and choose a folder."
        );
        assert!(!base.join("gone").exists());
        assert_eq!(
            refused("bare", "e/00 New/x.mp3"),
            "Commercial has no incoming folder. Switch to Commercial and create 00 New first."
        );
        assert_eq!(names(&base.join("bare")), ["Pop"]);
        for overlapping in ["e", "e/Pop", ""] {
            assert!(refused(overlapping, "e/00 New/x.mp3").contains("overlaps"));
        }
        fs::create_dir_all(base.join("c/00 New")).unwrap();
        for outside in ["e/Pop/2020/y.mp3", "e/00 New/../Pop/2020/y.mp3"] {
            assert!(refused("c", outside).contains("incoming folder"));
        }
        assert!(names(&base.join("c/00 New")).is_empty());
        fs::remove_dir_all(base).unwrap();
    }

    fn to_incoming(root: &Path, path: &str) -> Result<PathBuf, String> {
        move_to_incoming(text(root), text(&root.join(path)))
            .map(|result| PathBuf::from(result.moved_to.unwrap()))
    }

    #[test]
    fn a_sorted_track_moves_back_to_incoming_unchanged_and_undo_returns_it() {
        for (name, from, incoming) in [
            ("back-electronic", "House/2019/x.mp3", "00 New"),
            ("back-commercial", "Pop/x.mp3", "00_NEW_IN"),
        ] {
            let root = temp_library(name, &[from]);
            fs::create_dir_all(root.join(incoming)).unwrap();
            write_mp3(&root.join(from), 4);
            let content = fs::read(root.join(from)).unwrap();
            let target = root.join(incoming).join("x.mp3");

            assert_eq!(to_incoming(&root, from), Ok(target.clone()));
            assert!(!root.join(from).exists());
            assert_eq!(fs::read(&target).unwrap(), content);
            assert_eq!(file_stars(&target), 4);

            let undo = || {
                undo_move(UndoMoveRequest {
                    from_path: text(&target),
                    to_path: text(&root.join(from)),
                })
            };
            fs::write(root.join(from), "another").unwrap();
            assert!(undo().is_err());
            assert_eq!(fs::read(root.join(from)).unwrap(), b"another");
            assert_eq!(fs::read(&target).unwrap(), content);

            fs::remove_file(root.join(from)).unwrap();
            assert_eq!(undo(), Ok(true));
            assert_eq!(fs::read(root.join(from)).unwrap(), content);
            assert_eq!(file_stars(&root.join(from)), 4);
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn a_track_moved_back_to_incoming_is_numbered_when_its_name_is_taken() {
        let root = temp_library("back-taken", &["House/2019/x.mp3", "00 New/x.mp3"]);
        fs::write(root.join("00 New/x.mp3"), "there first").unwrap();
        let content = fs::read(root.join("House/2019/x.mp3")).unwrap();

        let moved = root.join("00 New/x (1).mp3");
        assert_eq!(to_incoming(&root, "House/2019/x.mp3"), Ok(moved.clone()));

        assert_eq!(fs::read(moved).unwrap(), content);
        assert_eq!(fs::read(root.join("00 New/x.mp3")).unwrap(), b"there first");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_refused_move_back_to_incoming_leaves_the_file_and_creates_nothing() {
        let base = temp_library("back-refused", &["e/Pop/x.mp3", "outside.mp3"]);
        let root = base.join("e");
        assert_eq!(
            to_incoming(&root, "Pop/x.mp3"),
            Err("No incoming folder found. Expected 00 New or 00_NEW_IN.".to_string())
        );
        assert_eq!(names(&root), ["Pop"]);

        write_mp3(&root.join("00 New/y.mp3"), 0);
        assert_eq!(
            to_incoming(&root, "Pop/gone.mp3"),
            Err("Source file no longer exists.".to_string())
        );
        let outside = text(&base.join("outside.mp3"));
        for refused in ["00 New/y.mp3", "../outside.mp3", outside.as_str()] {
            let error = to_incoming(&root, refused).unwrap_err();
            assert!(error.contains("is not in a genre folder"), "{error}");
        }
        assert!(root.join("Pop/x.mp3").is_file() && base.join("outside.mp3").is_file());
        assert_eq!(names(&root.join("00 New")), ["y.mp3"]);
        fs::remove_dir_all(base).unwrap();
    }

    fn sort(
        root: &Path,
        library: Library,
        genre: &str,
        year: &str,
        on_conflict: Option<ConflictDecision>,
    ) -> Result<(String, Option<String>), String> {
        sort_track(SortRequest {
            library,
            root: text(root),
            path: text(&root.join("00 New/x.mp3")),
            genre: genre.into(),
            year: year.into(),
            on_conflict,
        })
        .map(|result| (result.status, result.moved_to))
    }

    /// A rated incoming track next to the genre folder `Pop`, with the year folder Electronic sorts into.
    fn sort_library(name: &str, stars: u8) -> PathBuf {
        let root = temp_library(name, &["Pop/2020/other.mp3"]);
        write_mp3(&root.join("00 New/x.mp3"), stars);
        root
    }

    const BOTH: [(Library, &str); 2] = [
        (Library::Electronic, "Pop/2020"),
        (Library::Commercial, "Pop"),
    ];

    #[test]
    fn sorting_moves_a_rated_track_into_its_genre_in_both_libraries() {
        for (library, folder) in BOTH {
            let root = sort_library("sort-moved", 3);
            let target = root.join(folder).join("x.mp3");
            assert_eq!(
                sort(&root, library, "Pop", "2020", None),
                Ok(("moved".into(), Some(text(&target))))
            );
            assert!(target.is_file() && !root.join("00 New/x.mp3").exists());
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn a_taken_name_moves_nothing_until_the_user_keeps_both_or_overwrites() {
        for (library, folder) in BOTH {
            for overwrite in [false, true] {
                let root = sort_library("sort-conflict", 3);
                let taken = root.join(folder).join("x.mp3");
                fs::write(&taken, "there").unwrap();
                let content = fs::read(root.join("00 New/x.mp3")).unwrap();

                assert_eq!(
                    sort(&root, library, "Pop", "2020", None),
                    Ok(("conflict".into(), None))
                );
                assert_eq!(fs::read(&taken).unwrap(), b"there");
                assert_eq!(fs::read(root.join("00 New/x.mp3")).unwrap(), content);

                let (choice, moved) = if overwrite {
                    (ConflictDecision::Overwrite, "x.mp3")
                } else {
                    (ConflictDecision::Rename, "x (1).mp3")
                };
                let moved = root.join(folder).join(moved);
                assert_eq!(
                    sort(&root, library, "Pop", "2020", Some(choice)),
                    Ok(("moved".into(), Some(text(&moved))))
                );
                assert_eq!(fs::read(&moved).unwrap(), content);
                if !overwrite {
                    assert_eq!(fs::read(&taken).unwrap(), b"there");
                }
                fs::remove_dir_all(root).unwrap();
            }
        }
    }

    #[test]
    fn sorting_does_not_replace_what_the_check_did_not_see() {
        for (library, folder) in BOTH {
            let root = sort_library("sort-appeared", 3);
            let target = root.join(folder).join("x.mp3");
            // A link to nothing: the check finds no file, the move finds the name taken.
            std::os::unix::fs::symlink(root.join("nowhere"), &target).unwrap();
            assert_eq!(
                sort(&root, library, "Pop", "2020", None),
                Err(JUST_APPEARED.to_string())
            );
            assert!(root.join("00 New/x.mp3").is_file() && target.is_symlink());
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn sorting_refuses_an_unrated_mp3_an_unknown_genre_and_in_electronic_a_missing_year() {
        for (library, _) in BOTH {
            let root = sort_library("sort-refused", 0);
            assert_eq!(
                sort(&root, library, "Pop", "2020", None),
                Err("Rate the track first.".to_string())
            );
            write_mp3(&root.join("00 New/x.mp3"), 2);
            for genre in ["House", "../Pop", " Pop", "00 New", ""] {
                assert_eq!(
                    sort(&root, library, genre, "2020", None),
                    Err("This genre no longer exists.".to_string())
                );
            }
            if library == Library::Electronic {
                assert_eq!(
                    sort(&root, library, "Pop", "", None),
                    Err("Move year is required and must be four digits.".to_string())
                );
            }
            assert!(root.join("00 New/x.mp3").is_file() && !root.join("House").exists());
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn trashing_moves_into_the_trash_and_replaces_nothing_there() {
        for (_, folder) in BOTH {
            let root = temp_library("trash-track", &["_BACKUP_ORGANIZE/_TRASH/x.mp3"]);
            let path = root.join(folder).join("x.mp3");
            write_mp3(&path, 4);
            let there = fs::read(root.join("_BACKUP_ORGANIZE/_TRASH/x.mp3")).unwrap();

            let result = trash_track(text(&root), text(&path)).unwrap();

            let trashed = PathBuf::from(result.moved_to.unwrap());
            assert_eq!(
                trashed.parent(),
                Some(root.join("_BACKUP_ORGANIZE/_TRASH").as_path())
            );
            assert!(is_stamped(&trashed, "x", ".mp3"), "{trashed:?}");
            assert_eq!(file_stars(&trashed), 4);
            assert!(!path.exists());
            assert_eq!(
                fs::read(root.join("_BACKUP_ORGANIZE/_TRASH/x.mp3")).unwrap(),
                there
            );
            assert_eq!(
                trash_track(text(&root), text(&path)).err(),
                Some("Source file no longer exists.".to_string())
            );
            fs::remove_dir_all(root).unwrap();
        }
    }

    /// Whether the name is `<stem> (<time in ms>)<rest>`.
    fn is_stamped(path: &Path, stem: &str, rest: &str) -> bool {
        let name = path.file_name().unwrap().to_string_lossy();
        name.strip_prefix(&format!("{stem} ("))
            .and_then(|name| name.strip_suffix(&format!("){rest}")))
            .is_some_and(|time| time.len() >= 13 && time.bytes().all(|b| b.is_ascii_digit()))
    }

    #[test]
    fn a_name_freed_by_emptying_the_trash_is_not_used_again() {
        for (_, folder) in BOTH {
            let root = temp_library("trash-emptied", &[]);
            let path = root.join(folder).join("[VINYL 000001-A1] x.mp3");
            write_mp3(&path, 1);
            let first = trash_track(text(&root), text(&path))
                .unwrap()
                .moved_to
                .unwrap();
            assert!(is_stamped(Path::new(&first), "[VINYL 000001-A1] x", ".mp3"));
            fs::remove_file(&first).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(2));
            write_mp3(&path, 2);
            let second = trash_track(text(&root), text(&path))
                .unwrap()
                .moved_to
                .unwrap();

            // The undo step of the first one must not find the second.
            let undone = revert_move(UndoMoveRequest {
                from_path: first,
                to_path: text(&path),
            });

            assert_eq!(undone, Ok(false));
            assert_eq!(file_stars(Path::new(&second)), 2);
            fs::remove_dir_all(root).unwrap();
        }
    }

    const COPIES: [(Library, [&str; 3]); 2] = [
        (
            Library::Electronic,
            ["House/2020/x.mp3", "Pop/2020/x.mp3", "Techno/2020/x.mp3"],
        ),
        (
            Library::Commercial,
            ["House/x.mp3", "Pop/x.mp3", "Techno/x.mp3"],
        ),
    ];

    fn duplicate_library(name: &str, copies: &[&str]) -> PathBuf {
        let root = temp_library(name, copies);
        fs::create_dir_all(root.join("Disco")).unwrap();
        root
    }

    fn resolve(
        root: &Path,
        library: Library,
        group: &[&str],
        keep: &str,
        target_genre: Option<&str>,
    ) -> Result<Resolved, String> {
        resolve_duplicate(ResolveRequest {
            library,
            root: text(root),
            paths: group.iter().map(|path| text(&root.join(path))).collect(),
            keep: text(&root.join(keep)),
            target_genre: target_genre.map(str::to_string),
        })
    }

    fn still_there(root: &Path, copies: &[&str]) -> Vec<bool> {
        copies
            .iter()
            .map(|path| root.join(path).is_file())
            .collect()
    }

    #[test]
    fn keeping_one_copy_trashes_the_others_and_leaves_it_unchanged() {
        for (library, copies) in COPIES {
            let root = duplicate_library("resolve-keep", &copies);
            let kept = fs::read(root.join(copies[1])).unwrap();

            let resolved = resolve(&root, library, &copies, copies[1], None).unwrap();

            assert_eq!(resolved.error, None);
            assert_eq!(still_there(&root, &copies), [false, true, false]);
            assert_eq!(fs::read(root.join(copies[1])).unwrap(), kept);
            let trash = root.join("_BACKUP_ORGANIZE/_TRASH");
            assert_eq!(names(&trash).len(), 2);
            let to: Vec<_> = resolved.moves.iter().map(|step| &step.to_path).collect();
            assert_eq!(
                to,
                [&text(&root.join(copies[0])), &text(&root.join(copies[2]))]
            );
            for step in &resolved.moves {
                let from = Path::new(&step.from_path);
                assert!(from.parent() == Some(trash.as_path()) && from.is_file());
            }
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn the_kept_copy_moves_to_the_chosen_genre() {
        for (library, copies) in COPIES {
            let root = duplicate_library("resolve-move", &copies);
            let folder = if library == Library::Electronic {
                "Disco/2020"
            } else {
                "Disco"
            };
            let resolved = resolve(&root, library, &copies, copies[0], Some("Disco")).unwrap();

            assert_eq!(resolved.error, None);
            assert_eq!(still_there(&root, &copies), [false, false, false]);
            assert!(root.join(folder).join("x.mp3").is_file());
            assert_eq!(resolved.moves.len(), 3);
            assert_eq!(resolved.moves[2].to_path, text(&root.join(copies[0])));
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn a_group_that_changed_or_an_unknown_genre_trashes_nothing() {
        for (library, copies) in COPIES {
            let root = duplicate_library("resolve-changed", &copies);
            let changed = Err("Duplicates have changed. Check the list and try again.");
            let all = [true, true, true];
            // Fewer and other files than are listed now, and a kept file that is not one of them.
            for (group, keep) in [
                (&copies[..2], copies[0]),
                (&[copies[0], copies[1], "Pop/gone.mp3"][..], copies[0]),
                (&copies[..], "Pop/gone.mp3"),
            ] {
                let answer = resolve(&root, library, group, keep, None).map(|_| ());
                assert_eq!(answer, changed.map_err(str::to_string));
            }
            assert_eq!(
                resolve(&root, library, &copies, copies[0], Some("../x")).err(),
                Some("This genre no longer exists.".to_string())
            );
            assert_eq!(still_there(&root, &copies), all);
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn a_library_that_cannot_be_read_is_a_failed_check() {
        for (library, copies) in COPIES {
            let root = temp_library("resolve-unread", &[]);
            let error = resolve(&root, library, &copies, copies[0], None)
                .err()
                .unwrap();
            assert!(error.starts_with("Duplicate check failed: "), "{error}");
        }
    }

    #[test]
    fn a_copy_that_cannot_be_moved_stops_and_returns_the_moves_done() {
        for (library, copies) in COPIES {
            let root = duplicate_library("resolve-stuck", &copies);
            let folder = root.join(copies[2]).parent().unwrap().to_path_buf();
            let set_mode = |mode| {
                fs::set_permissions(&folder, fs::Permissions::from_mode(mode)).unwrap();
            };
            set_mode(0o555);

            let resolved = resolve(&root, library, &copies, copies[0], Some("Disco")).unwrap();

            set_mode(0o755);
            assert!(resolved.error.is_some());
            assert_eq!(resolved.moves.len(), 1);
            assert_eq!(resolved.moves[0].to_path, text(&root.join(copies[1])));
            assert_eq!(still_there(&root, &copies), [true, false, true]);
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn a_copy_that_is_the_kept_file_through_a_folder_link_is_not_trashed() {
        for (library, copies) in COPIES {
            let root = duplicate_library("resolve-linked", &copies[..1]);
            std::os::unix::fs::symlink(root.join("House"), root.join("Pop")).unwrap();
            let group = &copies[..2];
            for keep in group {
                let error = resolve(&root, library, group, keep, None).err().unwrap();
                assert!(error.contains("same file"), "{error}");
            }
            assert!(root.join(copies[0]).is_file());
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn two_resolves_keeping_different_copies_leave_one_in_its_folder() {
        for (library, copies) in COPIES {
            let root = duplicate_library("resolve-twice", &copies);
            let answers = run_after_lock(|| {
                thread::scope(|scope| {
                    let running = [copies[0], copies[1]].map(|keep| {
                        let (root, copies) = (&root, &copies);
                        scope.spawn(move || resolve(root, library, copies, keep, None).map(|_| ()))
                    });
                    running.map(|run| run.join().unwrap())
                })
            });
            assert_eq!(answers.iter().filter(|answer| answer.is_ok()).count(), 1);
            assert!(answers.contains(&Err(
                "Duplicates have changed. Check the list and try again.".to_string()
            )));
            let left = still_there(&root, &copies);
            assert_eq!(left.iter().filter(|there| **there).count(), 1);
            fs::remove_dir_all(root).unwrap();
        }
    }

    fn execute(
        root: &Path,
        source: &str,
        target: &str,
        rename: &str,
        decision: Option<ConflictDecision>,
    ) -> Result<Option<String>, String> {
        move_as_planned(ExecuteMoveRequest {
            source_path: text(&root.join(source)),
            target_path: text(&root.join(target)),
            rename_candidate: text(&root.join(rename)),
            conflict: decision.is_some(),
            decision,
        })
        .map(|result| result.moved_to)
    }

    const JUST_APPEARED: &str =
        "A file with this name has just appeared in the target folder. Try again.";

    #[test]
    fn a_file_that_appeared_at_the_target_is_not_replaced() {
        let root = temp_library("appeared", &["00 New/x.mp3"]);
        fs::create_dir_all(root.join("Pop")).unwrap();
        fs::write(root.join("Pop/x.mp3"), "appeared").unwrap();
        fs::write(root.join("Pop/x (1).mp3"), "also").unwrap();
        let content = fs::read(root.join("00 New/x.mp3")).unwrap();

        for decision in [None, Some(ConflictDecision::Rename)] {
            assert_eq!(
                execute(
                    &root,
                    "00 New/x.mp3",
                    "Pop/x.mp3",
                    "Pop/x (1).mp3",
                    decision
                ),
                Err(JUST_APPEARED.to_string())
            );
            assert_eq!(fs::read(root.join("00 New/x.mp3")).unwrap(), content);
            assert_eq!(fs::read(root.join("Pop/x.mp3")).unwrap(), b"appeared");
            assert_eq!(fs::read(root.join("Pop/x (1).mp3")).unwrap(), b"also");
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_chosen_overwrite_or_rename_moves_and_so_does_a_move_onto_the_same_file() {
        let root = temp_library("chosen", &["00 New/x.mp3", "00 New/y.mp3"]);
        fs::create_dir_all(root.join("Pop")).unwrap();
        fs::write(root.join("Pop/x.mp3"), "old").unwrap();
        fs::write(root.join("Pop/y.mp3"), "old").unwrap();
        let content = fs::read(root.join("00 New/x.mp3")).unwrap();
        let read = |path: &str| fs::read(root.join(path)).unwrap();

        let rename = Some(ConflictDecision::Rename);
        execute(&root, "00 New/y.mp3", "Pop/y.mp3", "Pop/y (1).mp3", rename).unwrap();
        assert_eq!(
            (read("Pop/y.mp3"), read("Pop/y (1).mp3")),
            (b"old".to_vec(), content.clone())
        );

        let overwrite = Some(ConflictDecision::Overwrite);
        execute(
            &root,
            "00 New/x.mp3",
            "Pop/x.mp3",
            "Pop/x (1).mp3",
            overwrite,
        )
        .unwrap();
        assert_eq!(read("Pop/x.mp3"), content);
        assert!(!root.join("00 New/x.mp3").exists());

        // Under its own name or another case spelling, whatever the answer to the conflict was.
        for (from, to, decision) in [
            ("Pop/x.mp3", "Pop/x.mp3", None),
            ("Pop/x.mp3", "Pop/X.mp3", None),
            ("Pop/X.mp3", "Pop/x.mp3", Some(ConflictDecision::Overwrite)),
        ] {
            execute(&root, from, to, to, decision).unwrap();
            assert_eq!(read(to), content);
            assert!(names(&root.join("Pop")).contains(&to[4..].to_string()));
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_failed_overwrite_keeps_both_files() {
        let root = temp_library("overwrite-fail", &["a/x.mp3"]);
        fs::create_dir_all(root.join("Pop")).unwrap();
        fs::write(root.join("Pop/x.mp3"), "old").unwrap();
        let set_mode =
            |mode| fs::set_permissions(root.join("a"), fs::Permissions::from_mode(mode)).unwrap();

        set_mode(0o555);
        let overwrite = Some(ConflictDecision::Overwrite);
        let result = execute(&root, "a/x.mp3", "Pop/x.mp3", "Pop/x.mp3", overwrite);
        set_mode(0o755);

        assert!(result.is_err());
        assert!(root.join("a/x.mp3").is_file());
        assert_eq!(fs::read(root.join("Pop/x.mp3")).unwrap(), b"old");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_overwrite_on_another_disk_replaces_the_target() {
        let base = temp_library("across-over", &["a/x.mp3"]);
        fs::create_dir_all(base.join("b")).unwrap();
        fs::write(base.join("b/x.mp3"), "old").unwrap();
        let content = fs::read(base.join("a/x.mp3")).unwrap();

        move_across_disks(&base.join("a/x.mp3"), &base.join("b/x.mp3"), true).unwrap();

        assert!(!base.join("a/x.mp3").exists());
        assert_eq!(fs::read(base.join("b/x.mp3")).unwrap(), content);
        assert_eq!(names(&base.join("b")), ["x.mp3"]);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn an_overwrite_on_another_disk_whose_original_stays_keeps_the_new_file() {
        let base = temp_library("across-over-stuck", &["a/x.mp3"]);
        fs::create_dir_all(base.join("b")).unwrap();
        fs::write(base.join("b/x.mp3"), "old").unwrap();
        let content = fs::read(base.join("a/x.mp3")).unwrap();
        let set_mode =
            |mode| fs::set_permissions(base.join("a"), fs::Permissions::from_mode(mode)).unwrap();

        set_mode(0o555);
        let result = move_across_disks(&base.join("a/x.mp3"), &base.join("b/x.mp3"), true);
        set_mode(0o755);

        assert!(result.is_err());
        assert_eq!(fs::read(base.join("a/x.mp3")).unwrap(), content);
        assert_eq!(fs::read(base.join("b/x.mp3")).unwrap(), content);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn waiting_for_the_lock_leaves_the_runtime_working() {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .build()
            .unwrap();
        let held = lock_files();
        let waiting: Vec<_> = (0..4)
            .map(|_| runtime.spawn(async { drop(lock_files()) }))
            .collect();
        std::thread::sleep(std::time::Duration::from_millis(100));
        let (ran, probe) = std::sync::mpsc::channel();
        runtime.spawn(async move { ran.send(()) });

        let answered = probe.recv_timeout(std::time::Duration::from_secs(2));

        drop(held);
        for task in waiting {
            runtime.block_on(task).unwrap();
        }
        assert!(answered.is_ok(), "no worker was free");
    }

    #[test]
    fn sorting_trashing_and_resolving_wait_for_other_file_changes() {
        let root = sort_library("wait-move", 2);
        run_after_lock(|| sort(&root, Library::Commercial, "Pop", "", None)).unwrap();
        run_after_lock(|| trash_track(text(&root), text(&root.join("Pop/x.mp3")))).unwrap();
        let copies = COPIES[1].1;
        for path in copies {
            write_mp3(&root.join(path), 0);
        }
        run_after_lock(|| resolve(&root, Library::Commercial, &copies, copies[0], None)).unwrap();
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_undo_waits_for_other_file_changes() {
        let root = temp_library("wait-undo", &["Pop/x.mp3"]);
        let request = UndoMoveRequest {
            from_path: text(&root.join("Pop/x.mp3")),
            to_path: text(&root.join("00 New/x.mp3")),
        };
        assert_eq!(run_after_lock(|| undo_move(request)), Ok(true));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_move_to_the_other_library_waits_for_other_file_changes() {
        let base = two_libraries("wait-across", &["e/00_NEW_IN/x.mp3"]);
        run_after_lock(|| to_other(&base, Library::Electronic, "e/00_NEW_IN/x.mp3")).unwrap();
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_move_back_to_incoming_waits_for_other_file_changes() {
        let root = temp_library("wait-back", &["Pop/x.mp3"]);
        fs::create_dir_all(root.join("00 New")).unwrap();
        run_after_lock(|| to_incoming(&root, "Pop/x.mp3")).unwrap();
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_track_rated_and_moved_at_once_exists_once() {
        for round in 0..50 {
            let root = sort_library("race", 2);
            let source = text(&root.join("00 New/x.mp3"));
            let (rated, moved) = std::thread::scope(|scope| {
                let rating = scope.spawn(|| {
                    set_track_rating(RatingRequest {
                        path: source.clone(),
                        stars: 4,
                    })
                });
                let moved = sort(&root, Library::Commercial, "Pop", "", None);
                (rating.join().unwrap(), moved)
            });
            moved.unwrap();
            assert!(!root.join("00 New/x.mp3").exists(), "round {round}");
            match rated {
                Ok(_) => assert_eq!(file_stars(&root.join("Pop/x.mp3")), 4),
                Err(error) => assert_eq!(error, "Source file no longer exists."),
            }
            fs::remove_dir_all(root).unwrap();
        }
    }

    fn names(dir: &Path) -> Vec<String> {
        fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().to_string())
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .collect()
    }
}
