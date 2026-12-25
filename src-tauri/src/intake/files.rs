//! "Add files…": copies of picked audio files into the incoming folder.

use crate::library::{is_supported_media, open_incoming_dir};
use crate::moves::add_copy;
use crate::tags::{track_info_from_path, TrackInfo};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::{fs, io};

#[derive(Serialize, Default)]
pub(crate) struct AddedFiles {
    pub(crate) added: Vec<TrackInfo>,
    /// Names of picked files that are in the library already.
    pub(crate) present: Vec<String>,
    /// "name: reason"
    pub(crate) failed: Vec<String>,
}

/// Copies one file; None when it is in the library already.
pub(crate) fn add_file(
    source: &Path,
    root: &Path,
    library: &Path,
    incoming: &Path,
) -> io::Result<Option<PathBuf>> {
    let resolved = fs::canonicalize(source)?;
    // As listed too: a genre folder may be a link that leads out of the root.
    if source.starts_with(root) || resolved.starts_with(library) {
        return Ok(None);
    }
    let name = source
        .file_name()
        .filter(|_| is_supported_media(source) && resolved.is_file())
        .ok_or_else(|| io::Error::other("not an audio file"))?;
    add_copy(source, incoming, name).map(Some)
}

/// Copies; the picked files are only read.
// async: copies whole files, so it must not block the window.
#[tauri::command(async)]
pub(crate) fn add_files(root: String, paths: Vec<String>) -> Result<AddedFiles, String> {
    let root = Path::new(&root);
    let incoming = open_incoming_dir(root)?;
    add_each(root, &incoming, paths, |_| Ok(()))
}

/// Copies each file that `accept` lets through into `folder`, which is in the library at `root`.
pub(crate) fn add_each(
    root: &Path,
    folder: &Path,
    paths: Vec<String>,
    accept: fn(&Path) -> io::Result<()>,
) -> Result<AddedFiles, String> {
    let library = fs::canonicalize(root).map_err(|e| e.to_string())?;
    let mut result = AddedFiles::default();
    for path in paths {
        let source = Path::new(&path);
        let name = source
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string();
        match accept(source).and_then(|()| add_file(source, root, &library, folder)) {
            Ok(Some(target)) => result.added.push(track_info_from_path(&target)),
            Ok(None) => result.present.push(name),
            Err(error) => result.failed.push(format!("{name}: {error}")),
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{temp_library, text, write_mp3};
    use std::os::unix::fs::{symlink, PermissionsExt};

    /// A library with an empty incoming folder and a Downloads folder next to it.
    fn folders(name: &str, downloads: &[&str]) -> (PathBuf, PathBuf, PathBuf) {
        let base = temp_library(name, &[]);
        let (root, from) = (base.join("lib"), base.join("Downloads"));
        fs::create_dir_all(root.join("00 New")).unwrap();
        fs::create_dir_all(&from).unwrap();
        for (number, file) in downloads.iter().enumerate() {
            // Different ratings, so each file has its own content.
            write_mp3(&from.join(file), number as u8 + 1);
        }
        (base, root, from)
    }

    fn add(root: &Path, picked: &[&Path]) -> Result<AddedFiles, String> {
        add_files(text(root), picked.iter().map(|p| text(p)).collect())
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        names.sort();
        names
    }

    fn added_names(result: &AddedFiles) -> Vec<&str> {
        result.added.iter().map(|t| t.file_name.as_str()).collect()
    }

    #[test]
    fn identical_copies_arrive_and_the_originals_stay() {
        let (base, root, from) = folders("add", &["a.mp3", "b.MP3"]);
        let picked = [from.join("a.mp3"), from.join("b.MP3")];
        let before = picked.each_ref().map(|p| fs::read(p).unwrap());

        let result = add(&root, &[&picked[0], &picked[1]]).unwrap();

        assert_eq!(added_names(&result), ["a.mp3", "b.MP3"]);
        assert_eq!(result.added[0].path, text(&root.join("00 New/a.mp3")));
        assert!(result.failed.is_empty() && result.present.is_empty());
        for (original, content) in picked.iter().zip(before) {
            assert_eq!(fs::read(original).unwrap(), content);
            let copy = root.join("00 New").join(original.file_name().unwrap());
            assert_eq!(fs::read(copy).unwrap(), content);
        }
        assert_eq!(names(&from), ["a.mp3", "b.MP3"]);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_taken_name_is_numbered_and_nothing_is_replaced() {
        let (base, root, from) = folders("add-taken", &["x.mp3", "more/x.mp3"]);
        fs::write(root.join("00 New/x.mp3"), "already there").unwrap();
        let picked = [from.join("x.mp3"), from.join("more/x.mp3")];

        let result = add(&root, &[&picked[0], &picked[1]]).unwrap();

        assert_eq!(added_names(&result), ["x (1).mp3", "x (2).mp3"]);
        let incoming = root.join("00 New");
        assert_eq!(fs::read(incoming.join("x.mp3")).unwrap(), b"already there");
        for (original, copy) in picked.iter().zip(["x (1).mp3", "x (2).mp3"]) {
            assert_eq!(
                fs::read(original).unwrap(),
                fs::read(incoming.join(copy)).unwrap()
            );
        }
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_file_from_the_same_library_is_not_copied() {
        let (base, root, from) = folders("add-own", &[]);
        write_mp3(&root.join("Techno/2024/own.mp3"), 0);
        symlink(root.join("Techno/2024/own.mp3"), from.join("link.mp3")).unwrap();
        // A genre folder that is a link leading out of the root.
        write_mp3(&base.join("elsewhere/linked.mp3"), 0);
        symlink(base.join("elsewhere"), root.join("House")).unwrap();
        // The root may be reached through a link too.
        symlink(&root, base.join("alias")).unwrap();

        let result = add(
            &base.join("alias"),
            &[
                &root.join("Techno/2024/own.mp3"),
                &from.join("link.mp3"),
                &base.join("alias/House/linked.mp3"),
            ],
        )
        .unwrap();

        assert_eq!(result.present, ["own.mp3", "link.mp3", "linked.mp3"]);
        assert!(result.added.is_empty() && result.failed.is_empty());
        assert!(names(&root.join("00 New")).is_empty());
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_file_that_fails_leaves_the_others_added_and_no_partial_copy() {
        let (base, root, from) = folders("add-fail", &["a.mp3", "locked.mp3", "c.mp3"]);
        fs::write(from.join("notes.txt"), "text").unwrap();
        fs::create_dir(from.join("folder.mp3")).unwrap();
        fs::set_permissions(from.join("locked.mp3"), fs::Permissions::from_mode(0o000)).unwrap();
        let picked = [
            "a.mp3",
            "locked.mp3",
            "notes.txt",
            "folder.mp3",
            "gone.mp3",
            "c.mp3",
        ]
        .map(|name| from.join(name));

        let result = add(&root, &picked.each_ref().map(PathBuf::as_path)).unwrap();

        assert_eq!(added_names(&result), ["a.mp3", "c.mp3"]);
        assert_eq!(names(&root.join("00 New")), ["a.mp3", "c.mp3"]);
        let failed: Vec<&str> = result
            .failed
            .iter()
            .map(|f| f.split_once(": ").unwrap().0)
            .collect();
        assert_eq!(
            failed,
            ["locked.mp3", "notes.txt", "folder.mp3", "gone.mp3"]
        );
        assert_eq!(result.failed[1], "notes.txt: not an audio file");
        assert_eq!(fs::read(from.join("notes.txt")).unwrap(), b"text");
        fs::set_permissions(from.join("locked.mp3"), fs::Permissions::from_mode(0o644)).unwrap();
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_missing_library_or_incoming_folder_is_said_and_not_created() {
        let (base, root, from) = folders("add-gone", &["a.mp3"]);
        fs::remove_dir(root.join("00 New")).unwrap();
        let error = add(&root, &[&from.join("a.mp3")]).err().unwrap();
        assert!(error.contains("No incoming folder"), "{error}");
        assert!(names(&root).is_empty());

        fs::remove_dir(&root).unwrap();
        let error = add(&root, &[&from.join("a.mp3")]).err().unwrap();
        assert!(
            error.contains("was not found. Connect its disk."),
            "{error}"
        );
        assert!(!root.exists() && from.join("a.mp3").is_file());
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_file_that_appears_while_one_is_added_is_not_replaced() {
        let root = temp_library("add-meanwhile", &[]);
        let picked = temp_library("add-meanwhile-source", &[]);
        fs::create_dir_all(root.join("00 New")).unwrap();
        fs::create_dir_all(&picked).unwrap();
        fs::write(picked.join("x.mp3"), b"added").unwrap();
        let taken = root.join("00 New/x.mp3");

        let added = std::thread::scope(|scope| {
            // As one of the app's own moves holds it.
            let held = crate::moves::lock_files();
            let adding = scope.spawn(|| add_files(text(&root), vec![text(&picked.join("x.mp3"))]));
            std::thread::sleep(std::time::Duration::from_millis(300));
            fs::write(&taken, b"theirs").unwrap();
            drop(held);
            adding.join().unwrap().unwrap()
        });

        assert_eq!(added.added.len(), 1);
        assert_eq!(fs::read(&taken).unwrap(), b"theirs");
        assert_eq!(fs::read(root.join("00 New/x (1).mp3")).unwrap(), b"added");
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(picked).unwrap();
    }
}
