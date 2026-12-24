//! One-way backup of the library to a folder on a mounted file share (or any other volume).
//! `Library/` mirrors the library; replaced and deleted files are kept under `Removed/<date>/`.

use serde::Serialize;
use std::fs::{self, File};
use std::io::{self, ErrorKind};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tauri::Emitter;
use walkdir::WalkDir;

/// Own folder on the share, so mirroring never touches files the user keeps next to it.
const BACKUP_DIR: &str = "Cratekeeper Backup";
/// Shares may store times in steps of up to 2 seconds.
const TIME_TOLERANCE: Duration = Duration::from_secs(2);

#[derive(Serialize, Default, Debug, PartialEq)]
pub struct BackupResult {
    copied: usize,
    unchanged: usize,
    removed: usize,
    /// "path: reason" of each file that could not be backed up.
    failed: Vec<String>,
}

// async: copies the whole library over the network, so it must not block the window.
#[tauri::command(async)]
pub fn backup_library(app: tauri::AppHandle, root: String, destination: String) -> Result<BackupResult, String> {
    let (root, destination) = (Path::new(&root), Path::new(&destination));
    let root_volume = fs::metadata(root).map_err(|e| format!("Library folder not readable: {e}"))?.dev();
    let offline = || format!("{} is not available. Connect the file share in Finder (⌘K) and try again.", destination.display());
    let volume = fs::metadata(destination).map_err(|_| offline())?.dev();
    // Also catches the empty folder a dropped share can leave behind in /Volumes.
    if volume == root_volume {
        return Err(format!(
            "{} is on the same disk as the library. Connect the file share in Finder (⌘K) and choose a folder on it.",
            destination.display()
        ));
    }
    let date = Command::new("/bin/date").arg("+%Y-%m-%d %H-%M-%S").output().map_err(|e| e.to_string())?;
    let date = String::from_utf8_lossy(&date.stdout).trim().to_string();
    mirror(root, &destination.join(BACKUP_DIR), &date, |done, total| {
        let _ = app.emit("backup-progress", (done, total));
    })
}

/// Relative paths of the files to back up. A folder that can't be read is an error: skipping it
/// would make its files look deleted.
fn files_below(base: &Path) -> Result<Vec<PathBuf>, String> {
    let trash = base.join("_BACKUP_ORGANIZE").join("_TRASH");
    let mut files = Vec::new();
    let walk = WalkDir::new(base).into_iter().filter_entry(|entry| {
        let name = entry.file_name().to_string_lossy();
        entry.depth() == 0
            || !(name == ".DS_Store" || name.starts_with("._") || name.ends_with(".app") || entry.path() == trash)
    });
    for entry in walk {
        match entry {
            Ok(entry) if entry.file_type().is_file() => {
                files.push(entry.path().strip_prefix(base).map_err(|e| e.to_string())?.to_path_buf())
            }
            Ok(_) => {}
            // Moved or deleted while we were reading.
            Err(e) if e.depth() > 0 && e.io_error().is_some_and(|e| e.kind() == ErrorKind::NotFound) => {}
            Err(e) => return Err(format!("Reading {} failed: {e}", base.display())),
        }
    }
    files.sort();
    Ok(files)
}

fn mirror(root: &Path, backup: &Path, date: &str, progress: impl Fn(usize, usize)) -> Result<BackupResult, String> {
    // An empty or wrong root must not clear out the backup.
    crate::find_incoming_dir(root)?;
    let library = backup.join("Library");
    let removed = backup.join("Removed").join(date);
    fs::create_dir_all(&library).map_err(|e| format!("Creating {} failed: {e}", library.display()))?;

    let sources = files_below(root)?;
    let mut result = BackupResult::default();
    let failure = |path: &Path, e: io::Error| format!("{}: {e}", path.display());

    // Asks the disk instead of comparing names: a share may spell "ü" with different bytes.
    for path in files_below(&library)? {
        let gone = match fs::symlink_metadata(root.join(&path)) {
            Ok(meta) => !meta.is_file(),
            Err(e) => matches!(e.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory),
        };
        if !gone {
            continue;
        }
        match move_file(&library.join(&path), &removed.join(&path)) {
            Ok(()) => {
                result.removed += 1;
                // Only removes folders that are empty now.
                for dir in path.ancestors().skip(1).filter(|dir| !dir.as_os_str().is_empty()) {
                    if fs::remove_dir(library.join(dir)).is_err() {
                        break;
                    }
                }
            }
            Err(e) => result.failed.push(failure(&path, e)),
        }
    }

    for (index, path) in sources.iter().enumerate() {
        progress(index, sources.len());
        match back_up_file(&root.join(path), &library.join(path), &removed.join(path), &backup.join(".partial")) {
            Ok(true) => result.copied += 1,
            Ok(false) => result.unchanged += 1,
            // Sorted or deleted in the app meanwhile; the next backup picks it up.
            Err(_) if !root.join(path).exists() && root.is_dir() => {}
            Err(e) if !library.is_dir() => {
                return Err(format!("Lost the file share after {} copied files: {e}. Run the backup again to continue.", result.copied))
            }
            Err(e) => result.failed.push(failure(path, e)),
        }
    }
    Ok(result)
}

/// False when the backup already has this version.
fn back_up_file(source: &Path, target: &Path, removed: &Path, partial: &Path) -> io::Result<bool> {
    let meta = fs::metadata(source)?;
    let modified = meta.modified()?;
    let existing = match fs::metadata(target) {
        Ok(existing) => Some(existing),
        Err(e) if e.kind() == ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    if let Some(existing) = &existing {
        let time = existing.modified()?;
        let apart = time.duration_since(modified).unwrap_or_else(|e| e.duration());
        if existing.len() == meta.len() && apart <= TIME_TOLERANCE {
            return Ok(false);
        }
    }

    // Copied under another name first, so an interrupted copy never passes for a finished one.
    // Plain io::copy: fs::copy also copies macOS attributes, which some shares refuse.
    let mut output = File::create(partial)?;
    let written = io::copy(&mut File::open(source)?, &mut output)?;
    output.set_modified(modified)?;
    drop(output);
    if fs::metadata(partial)?.len() != written {
        return Err(io::Error::other("the copy is incomplete"));
    }
    if existing.is_some() {
        move_file(target, removed)?;
    }
    move_file(partial, target)?;
    Ok(true)
}

fn move_file(from: &Path, to: &Path) -> io::Result<()> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(from, to)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: PathBuf, content: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    }

    #[test]
    fn mirror_copies_changes_and_keeps_what_it_replaces() {
        let base = std::env::temp_dir().join(format!("cratekeeper-backup-{}", std::process::id()));
        let (root, backup) = (base.join("root"), base.join("nas"));
        write(root.join("00 New/new.mp3"), "new");
        write(root.join("House/2024/Für.mp3"), "one");
        write(root.join("House/2024/rated.mp3"), "old");
        write(root.join("_BACKUP_ORGANIZE/_TRASH/gone.mp3"), "trash");
        let run = |date: &str| mirror(&root, &backup, date, |_, _| {}).unwrap();
        let counts = |copied, unchanged, removed| BackupResult { copied, unchanged, removed, failed: vec![] };

        assert_eq!(run("1"), counts(3, 0, 0));
        assert!(!backup.join("Library/_BACKUP_ORGANIZE").join("_TRASH").exists());
        assert_eq!(run("2"), counts(0, 3, 0));

        // One track changed, one sorted into another genre.
        write(root.join("House/2024/rated.mp3"), "rated");
        fs::create_dir_all(root.join("Techno/2023")).unwrap();
        fs::rename(root.join("00 New/new.mp3"), root.join("Techno/2023/new.mp3")).unwrap();
        assert_eq!(run("3"), counts(2, 1, 1));
        let read = |path: &str| fs::read_to_string(backup.join(path)).unwrap();
        assert_eq!(read("Library/House/2024/rated.mp3"), "rated");
        assert_eq!(read("Library/Techno/2023/new.mp3"), "new");
        assert_eq!(read("Removed/3/House/2024/rated.mp3"), "old");
        assert_eq!(read("Removed/3/00 New/new.mp3"), "new");
        assert!(!backup.join("Library/00 New").exists());

        // A root that is not a library leaves the backup alone.
        fs::remove_dir_all(&root).unwrap();
        fs::create_dir_all(&root).unwrap();
        assert!(mirror(&root, &backup, "4", |_, _| {}).is_err());
        assert_eq!(read("Library/House/2024/rated.mp3"), "rated");
        fs::remove_dir_all(base).unwrap();
    }
}
