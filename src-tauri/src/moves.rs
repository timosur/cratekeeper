//! Moving tracks into genres, to the trash, and back.

use crate::backup::copy_to_partial;
use crate::library::{
    check_library_root, find_incoming_dir, is_valid_year, other_library, Library, LibraryRoot,
    RootStatus,
};
use serde::{Deserialize, Serialize};
use std::io::{self, ErrorKind};
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::{fs, thread};
use tokio::runtime::{Handle, RuntimeFlavor};
use tokio::task::block_in_place;

#[derive(Deserialize)]
pub(crate) struct MovePlanRequest {
    pub(crate) library: Library,
    pub(crate) root: String,
    pub(crate) source_path: String,
    pub(crate) target_genre: String,
    /// Ignored for Commercial, which has no year folders.
    pub(crate) year: String,
}

#[derive(Serialize)]
pub(crate) struct MovePlan {
    pub(crate) target_dir: String,
    pub(crate) target_path: String,
    pub(crate) rename_candidate: String,
    pub(crate) conflict: bool,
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

/// Held for the changes that move, rename, rate or export library files and for finishing and
/// deleting a vinyl record. Add files and downloads don't take it: they only add files under free
/// names. Not reentrant: take it in commands only.
pub(crate) fn lock_files() -> MutexGuard<'static, ()> {
    static FILES: Mutex<()> = Mutex::new(());
    // It guards no data, so one left by a panic is as good as new.
    let wait = || FILES.lock().unwrap_or_else(PoisonError::into_inner);
    match Handle::try_current() {
        // Commands wait on the runtime the phone server runs on, which must go on meanwhile.
        Ok(runtime) if runtime.runtime_flavor() == RuntimeFlavor::MultiThread => {
            block_in_place(wait)
        }
        _ => wait(),
    }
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

// async, like every command that takes the lock: waiting must not freeze the window.
#[tauri::command(async)]
pub(crate) fn execute_move(request: ExecuteMoveRequest) -> Result<MoveResult, String> {
    let _lock = lock_files();
    move_as_planned(request)
}

const APPEARED: &str = "A file with this name has just appeared in the target folder. Try again.";

/// `execute_move` for a caller that holds the lock.
pub(crate) fn move_as_planned(request: ExecuteMoveRequest) -> Result<MoveResult, String> {
    let source_path = PathBuf::from(&request.source_path);
    if !source_path.exists() {
        return Err("Source file no longer exists.".to_string());
    }

    let mut final_target = PathBuf::from(&request.target_path);
    let mut overwrite = false;
    if request.conflict {
        match request.decision {
            Some(ConflictDecision::Skip) => {
                return Ok(MoveResult {
                    status: "skipped".to_string(),
                    moved_to: None,
                })
            }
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

/// Whether another file than `source` is at `target`; another spelling of its own name is not one.
fn is_taken(source: &Path, target: &Path) -> io::Result<bool> {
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
    if to.exists() {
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

/// Copies to a hidden file that takes the name `target` only once it is complete and on disk.
/// A failure leaves neither, and a file already at `target` stays.
pub(crate) fn copy_into_place(source: &Path, target: &Path) -> io::Result<()> {
    place_copy(source, target, false)
}

fn place_copy(source: &Path, target: &Path, replace: bool) -> io::Result<()> {
    let partial = partial_path(target);
    let placed = copy_to_partial(source, &partial)
        .and_then(|()| fs::File::open(&partial)?.sync_all())
        .and_then(|()| {
            // shortcut: a file created between this check and the rename is replaced;
            // std has no exclusive rename, use renamex_np(RENAME_EXCL) if that ever matters.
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

    fn execute(
        root: &Path,
        source: &str,
        target: &str,
        rename: &str,
        decision: Option<ConflictDecision>,
    ) -> Result<Option<String>, String> {
        execute_move(ExecuteMoveRequest {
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
    fn a_planned_move_waits_for_other_file_changes() {
        let root = temp_library("wait-move", &["00 New/x.mp3"]);
        run_after_lock(|| execute(&root, "00 New/x.mp3", "Pop/x.mp3", "Pop/x.mp3", None)).unwrap();
        assert!(root.join("Pop/x.mp3").is_file());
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
            let root = temp_library("race", &["00 New/x.mp3"]);
            let source = text(&root.join("00 New/x.mp3"));
            let (rated, moved) = std::thread::scope(|scope| {
                let rating = scope.spawn(|| {
                    set_track_rating(RatingRequest {
                        path: source.clone(),
                        stars: 4,
                    })
                });
                let moved = execute(&root, "00 New/x.mp3", "Pop/x.mp3", "Pop/x.mp3", None);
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
            .collect()
    }
}
