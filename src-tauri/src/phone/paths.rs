//! The made-up folders a phone knows the libraries by, the one way from such a path to a file,
//! and keeping the real folders out of what a phone is told.

use super::api::{failed, Failure, Open, GONE};
use super::Shared;
use crate::library::{
    could_be_genre, detect_library_root, discover_genres, is_supported_media, is_valid_year,
    Library, SETS_DIR,
};
use crate::vinyl::drafts::{valid_id, DRAFTS_DIR};
use axum::http::StatusCode;
use serde_json::Value;
use std::fs;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};

pub(super) const OUTSIDE: &str = "This track is not in the library.";

/// Where a phone is told the library is.
pub(super) fn virtual_root(library: Library) -> &'static str {
    match library {
        Library::Electronic => "/electronic",
        Library::Commercial => "/commercial",
    }
}

fn outside() -> Failure {
    (StatusCode::FORBIDDEN, OUTSIDE.to_string())
}

/// The library a phone's path or folder is in.
pub(super) fn library_of(path: &str) -> Result<Library, Failure> {
    [Library::Electronic, Library::Commercial]
        .into_iter()
        .find(|library| {
            path.strip_prefix(virtual_root(*library))
                .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
        })
        .ok_or_else(outside)
}

/// The kinds of folders a track can be in. Every use of a path from a phone names those it accepts.
#[derive(Clone, Copy, PartialEq)]
pub(super) enum Place {
    Incoming,
    /// A genre folder, in Electronic also its year folders.
    Genre,
    /// Right in a vinyl draft's folder.
    Draft,
    /// Anywhere below `01 Sets`, which only Electronic has.
    Set,
}

/// The folder a path below the root must not lead out of, if it is in one of `places`.
fn base(open: &Open, names: &[&str], places: &[Place]) -> Result<Option<PathBuf>, Failure> {
    let &[first, _, ..] = names else {
        return Ok(None);
    };
    let allowed = |place| places.contains(&place);
    if open.incoming.file_name().is_some_and(|name| name == first) {
        return Ok(allowed(Place::Incoming).then(|| open.incoming.clone()));
    }
    if first == DRAFTS_DIR[0] {
        let draft = names.len() == 4 && names[1] == DRAFTS_DIR[1] && valid_id(names[2]).is_ok();
        return Ok((draft && allowed(Place::Draft))
            .then(|| open.root.join(first).join(names[1]).join(names[2])));
    }
    if first == SETS_DIR {
        let sets = allowed(Place::Set) && open.library == Library::Electronic;
        return Ok(sets.then(|| open.root.join(SETS_DIR)));
    }
    let genre = allowed(Place::Genre)
        && discover_genres(&open.root)
            .map_err(failed)?
            .iter()
            .any(|genre| genre == first);
    // A genre folder that has left is not one that leads outside.
    let left = !genre
        && allowed(Place::Genre)
        && could_be_genre(first)
        && fs::symlink_metadata(open.root.join(first))
            .is_err_and(|error| error.kind() == ErrorKind::NotFound);
    if left {
        return Err((StatusCode::NOT_FOUND, GONE.to_string()));
    }
    Ok(genre.then(|| {
        let folder = open.root.join(first);
        // A year folder can be a link too, as the scans have it.
        if open.library == Library::Electronic && names.len() > 2 && is_valid_year(names[1]) {
            folder.join(names[1])
        } else {
            folder
        }
    }))
}

/// What a phone's path stands for and the folder it must not lead out of, without looking for a file.
fn locate(open: &Open, path: &str, places: &[Place]) -> Result<(PathBuf, PathBuf), Failure> {
    let relative = path
        .strip_prefix(virtual_root(open.library))
        .and_then(|rest| rest.strip_prefix('/'))
        .ok_or_else(outside)?;
    let names = Path::new(relative)
        .components()
        .map(|part| match part {
            Component::Normal(name) => name.to_str(),
            _ => None,
        })
        .collect::<Option<Vec<_>>>()
        .ok_or_else(outside)?;
    let base = base(open, &names, places)?.ok_or_else(outside)?;
    let file = names
        .iter()
        .fold(open.root.clone(), |path, name| path.join(name));
    Ok((file, base))
}

/// The real path, for one that is only compared with what a scan found.
pub(super) fn real_path(open: &Open, path: &str, places: &[Place]) -> Result<PathBuf, Failure> {
    locate(open, path, places).map(|(file, _)| file)
}

/// The only way a path from a phone becomes a file: an audio file in one of `places`,
/// reached without `..` and not through a link that leads out of its folder.
pub(super) fn file(open: &Open, path: &str, places: &[Place]) -> Result<PathBuf, Failure> {
    let (file, base) = locate(open, path, places)?;
    let unreadable = |error: std::io::Error| match error.kind() {
        ErrorKind::NotFound => (StatusCode::NOT_FOUND, GONE.to_string()),
        _ => failed(error),
    };
    let resolved = fs::canonicalize(&file).map_err(unreadable)?;
    // The lists have no links to files, so a request can't name one either.
    let listed = fs::symlink_metadata(&file).map_err(unreadable)?.is_file();
    if !listed
        || !resolved.starts_with(fs::canonicalize(base).map_err(unreadable)?)
        || !is_supported_media(&file)
    {
        return Err(outside());
    }
    Ok(file)
}

/// What a phone calls a real path of the library.
pub(super) fn virtual_of(open: &Open, path: &Path) -> String {
    let relative = path.strip_prefix(&open.root).unwrap_or(Path::new(""));
    format!(
        "{}/{}",
        virtual_root(open.library),
        relative.to_string_lossy()
    )
}

/// Replaces the real library folders in whatever a phone is told.
pub(super) struct Mask(Vec<(String, &'static str)>);

impl Mask {
    pub(super) fn new(shared: &Shared) -> Mask {
        let roots = shared.roots();
        Mask::of(
            [Library::Electronic, Library::Commercial]
                .into_iter()
                .filter_map(|library| {
                    let found = detect_library_root(library, roots.get(library)).ok()?;
                    Some((library, found.root))
                }),
        )
    }

    fn of(roots: impl IntoIterator<Item = (Library, String)>) -> Mask {
        let mut mask = Mask(Vec::new());
        for (library, root) in roots {
            let resolved = fs::canonicalize(&root);
            let spellings = resolved
                .ok()
                .map(|path| path.to_string_lossy().into_owned());
            for spelling in spellings.into_iter().chain([root]) {
                mask.add(spelling, virtual_root(library));
            }
        }
        mask
    }

    fn add(&mut self, real: String, shown: &'static str) {
        let real = real.trim_end_matches('/');
        if !real.is_empty() {
            self.0.push((real.to_string(), shown));
            // The longest first: one folder may be inside another.
            self.0
                .sort_by_key(|(real, _)| std::cmp::Reverse(real.len()));
        }
    }

    /// Also covers the folders of `other`, for folders chosen while a call ran.
    pub(super) fn join(&mut self, other: Mask) {
        for (real, shown) in other.0 {
            self.add(real, shown);
        }
    }

    pub(super) fn text(&self, text: &str) -> String {
        self.0.iter().fold(text.to_string(), |text, (real, shown)| {
            text.replace(real, shown)
        })
    }

    /// Error messages can also quote paths outside the libraries, such as a tool's temporary files.
    pub(super) fn error(&self, message: &str) -> String {
        let mut message = self.text(message);
        let temp = std::env::temp_dir().to_string_lossy().into_owned();
        let home = std::env::var("HOME").unwrap_or_default();
        for (real, shown) in [(temp, "/tmp"), (home, "~")] {
            let real = real.trim_end_matches('/');
            if !real.is_empty() {
                message = message.replace(real, shown);
            }
        }
        message
    }

    pub(super) fn value(&self, value: &mut Value) {
        match value {
            Value::String(text) => *text = self.text(text),
            Value::Array(values) => values.iter_mut().for_each(|value| self.value(value)),
            Value::Object(fields) => fields.values_mut().for_each(|value| self.value(value)),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{temp_library, text};
    use std::fs;
    use std::os::unix::fs::symlink;

    const ALL: &[Place] = &[Place::Incoming, Place::Genre, Place::Draft, Place::Set];

    #[test]
    fn a_path_from_a_phone_reaches_only_tracks_of_the_named_places() {
        for (library, name, sorted) in [
            (Library::Electronic, "electronic", "Techno/2020/x.mp3"),
            (Library::Commercial, "commercial", "Pop/x.mp3"),
        ] {
            let draft = "_VINYL/drafts/000001/source-1.m4a";
            let root = temp_library(
                &format!("phone-paths-{name}"),
                &[
                    "00 New/a.mp3",
                    "00 New/sub/b.mp3",
                    sorted,
                    draft,
                    "_VINYL/loose.mp3",
                    "_VINYL/drafts/loose.mp3",
                    "_VINYL/drafts/other/x.mp3",
                    "_BACKUP_ORGANIZE/_TRASH/t.mp3",
                    "root.mp3",
                ],
            );
            let disk = temp_library(&format!("phone-paths-{name}-disk"), &["2020/y.mp3"]);
            symlink(&disk, root.join("Linked")).unwrap();
            symlink(root.join(sorted), root.join("00 New/link.mp3")).unwrap();
            let genre = root.join(sorted.split('/').next().unwrap());
            symlink(genre, root.join("00 New/folder link")).unwrap();
            fs::create_dir(root.join("00 New/dir.mp3")).unwrap();
            fs::write(root.join("00 New/notes.txt"), "text").unwrap();
            let open = Open {
                library,
                incoming: root.join("00 New"),
                root: root.clone(),
            };
            let reach = |path: &str, places: &[Place]| file(&open, path, places);

            for (path, place) in [
                ("00 New/a.mp3", Place::Incoming),
                ("00 New/sub/b.mp3", Place::Incoming),
                (sorted, Place::Genre),
                ("Linked/2020/y.mp3", Place::Genre),
                (draft, Place::Draft),
            ] {
                let virtual_path = format!("/{name}/{path}");
                let found = reach(&virtual_path, &[place]).unwrap();
                assert_eq!(found, root.join(path));
                assert_eq!(virtual_of(&open, &found), virtual_path);
                let others: Vec<Place> = ALL.iter().copied().filter(|p| *p != place).collect();
                assert_eq!(reach(&virtual_path, &others).unwrap_err().1, OUTSIDE);
            }
            for path in [
                format!("/{name}/00 New/../{sorted}"),
                format!("/{name}/../{name}/00 New/a.mp3"),
                format!("/{name}//etc/x.mp3"),
                format!("/{name}/./00 New/a.mp3"),
                text(&root.join("00 New/a.mp3")),
                "00 New/a.mp3".to_string(),
                format!("/{name}/00 New/link.mp3"),
                format!(
                    "/{name}/00 New/folder link/{}",
                    sorted.split_once('/').unwrap().1
                ),
                format!("/{name}/00 New/dir.mp3"),
                format!("/{name}/00 New/notes.txt"),
                format!("/{name}/00 New"),
                format!("/{name}/_BACKUP_ORGANIZE/_TRASH/t.mp3"),
                format!("/{name}/_VINYL/loose.mp3"),
                format!("/{name}/_VINYL/drafts/loose.mp3"),
                format!("/{name}/_VINYL/drafts/other/x.mp3"),
                format!("/{name}/root.mp3"),
                "/other/00 New/a.mp3".to_string(),
                format!("/{name}x/00 New/a.mp3"),
                format!("/{name}"),
                String::new(),
            ] {
                assert_eq!(reach(&path, ALL).unwrap_err().1, OUTSIDE, "{path}");
            }
            let gone = reach(&format!("/{name}/00 New/gone.mp3"), ALL).unwrap_err();
            assert_eq!(gone.1, "Source file no longer exists.");
            fs::remove_dir_all(root).unwrap();
            fs::remove_dir_all(disk).unwrap();
        }
    }

    #[test]
    fn the_real_folders_are_taken_out_of_texts_and_answers() {
        let root = temp_library("phone-mask", &[]);
        fs::create_dir_all(&root).unwrap();
        let inside = root.join("Commercial");
        fs::create_dir_all(&inside).unwrap();
        // A trailing slash, as a folder chosen by hand could have, and one inside the other.
        let mask = Mask::of([
            (Library::Electronic, format!("{}/", text(&root))),
            (Library::Commercial, text(&inside)),
        ]);
        let real = fs::canonicalize(&root).unwrap();

        assert_eq!(
            mask.text(&format!(
                "{}/a overlaps {} and {}/b",
                text(&inside),
                text(&root),
                text(&real)
            )),
            "/commercial/a overlaps /electronic and /electronic/b"
        );
        let mut answer =
            serde_json::json!({ "moves": [{ "to": text(&root.join("a.mp3")) }], "n": 1 });
        mask.value(&mut answer);
        assert_eq!(
            answer,
            serde_json::json!({ "moves": [{ "to": "/electronic/a.mp3" }], "n": 1 })
        );
        let home = std::env::var("HOME").unwrap();
        assert_eq!(mask.error(&format!("{home}/x failed")), "~/x failed");
        fs::remove_dir_all(root).unwrap();
    }
}
