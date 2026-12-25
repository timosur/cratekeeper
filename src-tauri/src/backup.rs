//! One-way backup of the library to a folder on a mounted file share (or any other volume).
//! `Library/` mirrors the library; replaced and deleted files are kept under `Removed/<date>/`.

use crate::library::{find_incoming_dir, Library};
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
/// One per library: mirroring moves everything that is not in the root to `Removed`.
fn backup_dir(library: Library) -> &'static str {
    match library {
        Library::Electronic => "Cratekeeper Backup",
        Library::Commercial => "Cratekeeper Backup Commercial",
    }
}
/// Shares may store times in steps of up to 2 seconds.
pub(crate) const TIME_TOLERANCE: Duration = Duration::from_secs(2);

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
pub(crate) fn backup_library(
    app: tauri::AppHandle,
    library: Library,
    root: String,
    destination: String,
) -> Result<BackupResult, String> {
    let (root, destination) = (Path::new(&root), Path::new(&destination));
    let root_volume = fs::metadata(root)
        .map_err(|e| format!("Library folder not readable: {e}"))?
        .dev();
    let offline = || {
        format!(
            "{} is not available. Connect the file share in Finder (⌘K) and try again.",
            destination.display()
        )
    };
    let volume = fs::metadata(destination).map_err(|_| offline())?.dev();
    // Also catches the empty folder a dropped share can leave behind in /Volumes.
    if volume == root_volume {
        return Err(format!(
            "{} is on the same disk as the library. Connect the file share in Finder (⌘K) and choose a folder on it.",
            destination.display()
        ));
    }
    let date = Command::new("/bin/date")
        .arg("+%Y-%m-%d %H-%M-%S")
        .output()
        .map_err(|e| e.to_string())?;
    let date = String::from_utf8_lossy(&date.stdout).trim().to_string();
    mirror(
        root,
        &destination.join(backup_dir(library)),
        &date,
        |step, done, total| {
            let _ = app.emit("backup-progress", format!("{step} {done}/{total}"));
        },
    )
}

/// Relative paths of the files to back up. A folder that can't be read is an error: skipping it
/// would make its files look deleted.
pub(crate) fn files_below(base: &Path) -> Result<Vec<PathBuf>, String> {
    let trash = base.join("_BACKUP_ORGANIZE").join("_TRASH");
    let mut files = Vec::new();
    let walk = WalkDir::new(base).into_iter().filter_entry(|entry| {
        let name = entry.file_name().to_string_lossy();
        entry.depth() == 0
            || !(name == ".DS_Store"
                || name.starts_with("._")
                || name.ends_with(".app")
                || entry.path() == trash)
    });
    for entry in walk {
        match entry {
            Ok(entry) if entry.file_type().is_file() => files.push(
                entry
                    .path()
                    .strip_prefix(base)
                    .map_err(|e| e.to_string())?
                    .to_path_buf(),
            ),
            Ok(_) => {}
            // Moved or deleted while we were reading.
            Err(e)
                if e.depth() > 0
                    && e.io_error()
                        .is_some_and(|e| e.kind() == ErrorKind::NotFound) => {}
            Err(e) => return Err(format!("Reading {} failed: {e}", base.display())),
        }
    }
    files.sort();
    Ok(files)
}

fn mirror(
    root: &Path,
    backup: &Path,
    date: &str,
    progress: impl Fn(&str, usize, usize),
) -> Result<BackupResult, String> {
    // An empty or wrong root must not clear out the backup.
    find_incoming_dir(root)?;
    let library = backup.join("Library");
    let removed = backup.join("Removed").join(date);
    fs::create_dir_all(&library)
        .map_err(|e| format!("Creating {} failed: {e}", library.display()))?;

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
                for dir in path
                    .ancestors()
                    .skip(1)
                    .filter(|dir| !dir.as_os_str().is_empty())
                {
                    if fs::remove_dir(library.join(dir)).is_err() {
                        break;
                    }
                }
            }
            Err(e) => result.failed.push(failure(&path, e)),
        }
    }

    let mut changed = Vec::new();
    for (index, path) in sources.iter().enumerate() {
        progress("Checking", index + 1, sources.len());
        // A file that can't be compared is copied, which reports what is wrong with it.
        if is_backed_up(&root.join(path), &library.join(path)).unwrap_or(false) {
            result.unchanged += 1;
        } else {
            changed.push(path);
        }
    }

    for (index, path) in changed.iter().enumerate() {
        progress("Copying", index + 1, changed.len());
        match back_up_file(
            &root.join(path),
            &library.join(path),
            &removed.join(path),
            &backup.join(".partial"),
        ) {
            Ok(()) => result.copied += 1,
            // Sorted or deleted in the app meanwhile; the next backup picks it up.
            Err(_) if !root.join(path).exists() && root.is_dir() => {}
            Err(e) if !library.is_dir() => {
                return Err(format!(
                "Lost the file share after {} copied files: {e}. Run the backup again to continue.",
                result.copied
            ))
            }
            Err(e) => result.failed.push(failure(path, e)),
        }
    }
    Ok(result)
}

/// Same size and not older than the source. A newer date is fine: some shares stamp files with
/// the time of the copy, and asking for equal dates would copy everything again on every run.
fn is_backed_up(source: &Path, target: &Path) -> io::Result<bool> {
    let (source, target) = (fs::metadata(source)?, fs::metadata(target)?);
    Ok(source.len() == target.len() && target.modified()? + TIME_TOLERANCE >= source.modified()?)
}

fn back_up_file(source: &Path, target: &Path, removed: &Path, partial: &Path) -> io::Result<()> {
    // Copied under another name first, so an interrupted copy never passes for a finished one.
    copy_to_partial(source, partial)?;
    if target.try_exists()? {
        move_file(target, removed)?;
    }
    move_file(partial, target)
}

/// Copies `source` to `partial`, keeps its modified date and checks that the copy is complete.
pub(crate) fn copy_to_partial(source: &Path, partial: &Path) -> io::Result<()> {
    let modified = fs::metadata(source)?.modified()?;
    // Plain io::copy: fs::copy also copies macOS attributes, which some shares refuse.
    let mut output = File::create(partial)?;
    let written = io::copy(&mut File::open(source)?, &mut output)?;
    drop(output);
    // Reopened, because closing a file after writing can reset its date on a share. A share that
    // refuses the date keeps the time of the copy, which is_backed_up accepts.
    let _ = File::options()
        .write(true)
        .open(partial)
        .and_then(|file| file.set_modified(modified));
    if fs::metadata(source)?.modified()? != modified {
        return Err(io::Error::other("changed while it was copied, try again"));
    }
    if fs::metadata(partial)?.len() != written {
        return Err(io::Error::other("the copy is incomplete"));
    }
    Ok(())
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
        let run = |date: &str| mirror(&root, &backup, date, |_, _, _| {}).unwrap();
        let counts = |copied, unchanged, removed| BackupResult {
            copied,
            unchanged,
            removed,
            failed: vec![],
        };

        assert_eq!(run("1"), counts(3, 0, 0));
        assert!(!backup
            .join("Library/_BACKUP_ORGANIZE")
            .join("_TRASH")
            .exists());
        assert_eq!(run("2"), counts(0, 3, 0));

        // One track changed, one sorted into another genre.
        write(root.join("House/2024/rated.mp3"), "rated");
        fs::create_dir_all(root.join("Techno/2023")).unwrap();
        fs::rename(
            root.join("00 New/new.mp3"),
            root.join("Techno/2023/new.mp3"),
        )
        .unwrap();
        assert_eq!(run("3"), counts(2, 1, 1));
        let read = |path: &str| fs::read_to_string(backup.join(path)).unwrap();
        assert_eq!(read("Library/House/2024/rated.mp3"), "rated");
        assert_eq!(read("Library/Techno/2023/new.mp3"), "new");
        assert_eq!(read("Removed/3/House/2024/rated.mp3"), "old");
        assert_eq!(read("Removed/3/00 New/new.mp3"), "new");
        assert!(!backup.join("Library/00 New").exists());

        // A share that stamps files with the time of the copy instead of the source's date.
        let set_date = |path: PathBuf, age: u64| {
            let date = std::time::SystemTime::now() - Duration::from_secs(age);
            File::options()
                .write(true)
                .open(path)
                .unwrap()
                .set_modified(date)
                .unwrap();
        };
        let rated = "House/2024/rated.mp3";
        set_date(root.join(rated), 600);
        set_date(backup.join("Library").join(rated), 300);
        assert_eq!(run("5"), counts(0, 3, 0));
        // Edited after that copy, with the size unchanged.
        write(root.join(rated), "RATED");
        assert_eq!(run("6"), counts(1, 2, 0));
        assert_eq!(read("Library/House/2024/rated.mp3"), "RATED");

        // A root that is not a library leaves the backup alone.
        fs::remove_dir_all(&root).unwrap();
        fs::create_dir_all(&root).unwrap();
        assert!(mirror(&root, &backup, "4", |_, _, _| {}).is_err());
        assert_eq!(read("Library/House/2024/rated.mp3"), "RATED");
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_set_is_backed_up_at_the_same_path() {
        let base =
            std::env::temp_dir().join(format!("cratekeeper-backup-set-{}", std::process::id()));
        let set = "01 Sets/2024/2024-11-22 einstein.mp3";
        write(base.join("root/00 New/new.mp3"), "new");
        write(base.join("root").join(set), "set");
        mirror(&base.join("root"), &base.join("nas"), "1", |_, _, _| {}).unwrap();
        let copy = fs::read_to_string(base.join("nas/Library").join(set)).unwrap();
        assert_eq!(copy, "set");
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn each_library_has_its_own_backup() {
        let base = std::env::temp_dir().join(format!("cratekeeper-backups-{}", std::process::id()));
        write(base.join("e/00 New/new.mp3"), "new");
        write(base.join("e/House/2024/a.mp3"), "electronic");
        write(base.join("c/00 New/other.mp3"), "other");
        write(base.join("c/House/a.mp3"), "commercial");
        let share = base.join("nas");
        let run = |library, root: &str| {
            mirror(
                &base.join(root),
                &share.join(backup_dir(library)),
                "1",
                |_, _, _| {},
            )
            .unwrap()
        };
        run(Library::Electronic, "e");
        let electronic = share.join("Cratekeeper Backup");
        let before = files_below(&electronic).unwrap();
        run(Library::Commercial, "c");
        assert_eq!(files_below(&electronic).unwrap(), before);
        assert_eq!(
            fs::read_to_string(electronic.join("Library/House/2024/a.mp3")).unwrap(),
            "electronic"
        );
        assert_eq!(
            fs::read_to_string(share.join("Cratekeeper Backup Commercial/Library/House/a.mp3"))
                .unwrap(),
            "commercial"
        );
        fs::remove_dir_all(base).unwrap();
    }
}
