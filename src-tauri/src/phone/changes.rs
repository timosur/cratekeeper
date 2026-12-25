//! What a phone changes, under the file lock, and what the window is told of it.

use super::api::{open_library, Failure, Open};
use super::Shared;
use crate::library::Library;
use crate::moves::lock_files;
use crate::tags::{track_info_from_path, TrackInfo};
use serde::Serialize;
use std::path::Path;

/// What the window hears after a change, with paths spelled as `scan_library` lists them.
#[derive(Clone, Serialize)]
pub(crate) struct PhoneChange {
    pub(super) library: Library,
    /// A track that left the incoming folder.
    gone: Option<String>,
    /// A track that came to it, or was rated there.
    arrived: Option<TrackInfo>,
    /// Something in the genre folders changed.
    sorted: bool,
    /// A vinyl draft was made, changed or removed.
    pub(super) drafts: bool,
}

/// Runs a change under the file lock, from the first check to the undo step.
pub(super) fn change<T>(
    shared: &Shared,
    library: Library,
    work: impl FnOnce(&Open) -> Result<T, Failure>,
) -> Result<T, Failure> {
    let _lock = lock_files();
    work(&open_library(shared, library)?)
}

impl Shared {
    /// Tells the window of a track of `open` that went `from` one place `to` another; a rating has
    /// no `from`.
    pub(super) fn tell(&self, open: &Open, from: Option<&Path>, to: Option<&Path>) {
        let incoming = |path: &&Path| path.starts_with(&open.incoming);
        let sorted = |path: &Path| {
            path.starts_with(&open.root)
                && !path.starts_with(&open.incoming)
                && !path.starts_with(open.root.join("_BACKUP_ORGANIZE"))
        };
        let change = PhoneChange {
            library: open.library,
            gone: from
                .filter(incoming)
                .map(|path| path.to_string_lossy().into_owned()),
            arrived: to.filter(incoming).map(track_info_from_path),
            sorted: from.into_iter().chain(to).any(sorted),
            drafts: false,
        };
        if change.gone.is_some() || change.arrived.is_some() || change.sorted {
            (self.changed)(change);
        }
    }

    /// The genre folders changed, without one track that could be named.
    pub(super) fn tell_sorted(&self, library: Library) {
        (self.changed)(PhoneChange {
            library,
            gone: None,
            arrived: None,
            sorted: true,
            drafts: false,
        });
    }

    pub(super) fn tell_drafts(&self, library: Library) {
        (self.changed)(PhoneChange {
            library,
            gone: None,
            arrived: None,
            sorted: false,
            drafts: true,
        });
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::super::api::tests::Running;
    use crate::scan::{scan_library, ScanRequest};
    use crate::test_support::{temp_library, text, write_mp3, write_tagged_mp3};
    use serde_json::{json, Value};
    use std::fs;
    use std::path::Path;

    type Answer = Result<Value, String>;

    /// The made-up path of a track in the incoming folder.
    pub(in super::super) fn new(library: &str, path: &str) -> String {
        format!("/{library}/00 New/{path}")
    }

    pub(in super::super) fn rate_at(phone: &Running, path: &str, stars: u8) -> Answer {
        let args = json!({ "request": { "path": path, "stars": stars } });
        phone.call("set_track_rating", args)
    }

    pub(in super::super) fn rate(phone: &Running, library: &str, path: &str, stars: u8) -> Answer {
        rate_at(phone, &new(library, path), stars)
    }

    pub(in super::super) fn sort_with(
        phone: &Running,
        library: &str,
        path: &str,
        genre: &str,
        year: &str,
        on_conflict: Option<&str>,
    ) -> Answer {
        let args = json!({ "request": {
            "library": library, "root": format!("/{library}"), "path": new(library, path),
            "genre": genre, "year": year, "on_conflict": on_conflict,
        } });
        phone.call("sort_track", args)
    }

    pub(in super::super) fn sort(
        phone: &Running,
        library: &str,
        path: &str,
        genre: &str,
        year: &str,
    ) -> Answer {
        sort_with(phone, library, path, genre, year, None)
    }

    /// A call on a track by its folder below the library.
    pub(in super::super) fn on_track(
        phone: &Running,
        command: &str,
        library: &str,
        path: &str,
    ) -> Answer {
        let args = json!({ "library": library, "root": format!("/{library}"), "path": format!("/{library}/{path}") });
        phone.call(command, args)
    }

    pub(in super::super) fn trash(phone: &Running, library: &str, path: &str) -> Answer {
        on_track(phone, "trash_track", library, &format!("00 New/{path}"))
    }

    pub(in super::super) fn undo(phone: &Running, library: &str) -> Answer {
        phone.call("undo", json!({ "library": library }))
    }

    /// The answer to a successful undo of a change to an incoming track.
    pub(in super::super) fn back(library: &str, path: &str) -> Answer {
        Ok(json!({ "path": new(library, path) }))
    }

    pub(in super::super) fn refused(message: &str) -> Answer {
        Err(message.to_string())
    }

    pub(in super::super) fn can_undo(phone: &Running, library: &str) -> bool {
        phone.list(library)["can_undo"] == Value::Bool(true)
    }

    pub(in super::super) fn rated_mp3(root: &Path, name: &str, stars: u8) {
        write_mp3(&root.join("00 New").join(name), stars);
    }

    /// Library, gone, arrived path, arrived stars, sorted.
    type Told = (String, Option<String>, Option<String>, Option<u64>, bool);

    fn told(phone: &Running) -> Vec<Told> {
        phone
            .told()
            .iter()
            .map(|change| {
                let text = |value: &Value| value.as_str().map(str::to_string);
                (
                    text(&change["library"]).unwrap(),
                    text(&change["gone"]),
                    text(&change["arrived"]["path"]),
                    change["arrived"]["rating"].as_u64(),
                    change["sorted"].as_bool().unwrap(),
                )
            })
            .collect()
    }

    fn gone(library: &str, path: &str, sorted: bool) -> Told {
        (library.into(), Some(path.into()), None, None, sorted)
    }

    fn arrived(library: &str, path: &str, stars: u64, sorted: bool) -> Told {
        (library.into(), None, Some(path.into()), Some(stars), sorted)
    }

    fn sorted(library: &str) -> Told {
        (library.into(), None, None, None, true)
    }

    #[test]
    fn the_window_is_told_what_each_call_did() {
        for (library, other, folder) in [
            ("electronic", "commercial", "Techno/2021"),
            ("commercial", "electronic", "Pop"),
        ] {
            let phone = Running::new(
                &format!("told-{library}"),
                &["Techno/2020/x.mp3"],
                &["Pop/y.mp3"],
            );
            let root = |name: &str| {
                if name == "electronic" {
                    phone.electronic.clone()
                } else {
                    phone.commercial.clone()
                }
            };
            rated_mp3(&root(library), "a.mp3", 2);
            let a = text(&root(library).join("00 New/a.mp3"));
            let across = text(&root(other).join("00 New/a.mp3"));
            let genre = folder.split('/').next().unwrap();
            let in_genre = format!("{folder}/a.mp3");

            rate(&phone, library, "a.mp3", 5).unwrap();
            assert_eq!(told(&phone), [arrived(library, &a, 5, false)]);
            sort(&phone, library, "a.mp3", genre, "2021").unwrap();
            assert_eq!(told(&phone), [gone(library, &a, true)]);
            rate_at(&phone, &format!("/{library}/{in_genre}"), 4).unwrap();
            assert_eq!(told(&phone), [sorted(library)]);
            on_track(&phone, "move_to_incoming", library, &in_genre).unwrap();
            assert_eq!(told(&phone), [arrived(library, &a, 4, true)]);
            undo(&phone, library).unwrap();
            assert_eq!(told(&phone), [gone(library, &a, true)]);
            on_track(&phone, "trash_track", library, &in_genre).unwrap();
            assert_eq!(told(&phone), [sorted(library)]);
            undo(&phone, library).unwrap();
            assert_eq!(told(&phone), [sorted(library)]);
            // The rating of the sorted track, then the move into the genre.
            undo(&phone, library).unwrap();
            assert_eq!(told(&phone), [sorted(library)]);
            undo(&phone, library).unwrap();
            assert_eq!(told(&phone), [arrived(library, &a, 5, true)]);
            trash(&phone, library, "a.mp3").unwrap();
            assert_eq!(told(&phone), [gone(library, &a, false)]);
            undo(&phone, library).unwrap();
            assert_eq!(told(&phone), [arrived(library, &a, 5, false)]);
            on_track(&phone, "move_to_other_library", library, "00 New/a.mp3").unwrap();
            assert_eq!(
                told(&phone),
                [gone(library, &a, false), arrived(other, &across, 5, false)]
            );
            undo(&phone, library).unwrap();
            assert_eq!(
                told(&phone),
                [gone(other, &across, false), arrived(library, &a, 5, false)]
            );
            let args =
                json!({ "request": { "root": format!("/{library}"), "genre": "Dub Techno" } });
            phone.call("create_genre", args).unwrap();
            assert_eq!(told(&phone), [sorted(library)]);

            let copies = [in_genre.clone(), "Dub Techno/2021/a.mp3".to_string()];
            for copy in &copies {
                write_tagged_mp3(&root(library).join(copy), "A", "T", 2);
            }
            let listed = copies.map(|copy| format!("/{library}/{copy}"));
            let args = json!({ "request": {
                "library": library, "root": format!("/{library}"),
                "paths": listed, "keep": listed[0],
            } });
            phone.call("resolve_duplicate", args).unwrap();
            assert_eq!(told(&phone), [sorted(library)]);
        }
    }

    #[test]
    fn the_window_is_told_nothing_when_nothing_changed() {
        let phone = Running::new("told-nothing", &[], &["Pop/a.mp3"]);
        rated_mp3(&phone.commercial, "a.mp3", 1);
        rated_mp3(&phone.commercial, "b.mp3", 1);
        let conflict = sort(&phone, "commercial", "a.mp3", "Pop", "").unwrap();
        assert_eq!(conflict["status"], json!("conflict"));
        sort(&phone, "commercial", "b.mp3", "Nope", "").unwrap_err();
        rate(&phone, "commercial", "b.mp3", 9).unwrap_err();
        trash(&phone, "commercial", "no.mp3").unwrap_err();
        undo(&phone, "commercial").unwrap_err();
        assert!(told(&phone).is_empty());

        // A dropped step: the phone changed nothing.
        sort(&phone, "commercial", "b.mp3", "Pop", "").unwrap();
        fs::rename(
            phone.commercial.join("Pop/b.mp3"),
            phone.commercial.join("b.mp3"),
        )
        .unwrap();
        phone.told();
        undo(&phone, "commercial").unwrap_err();
        assert!(told(&phone).is_empty());
    }

    #[test]
    fn a_linked_library_folder_is_named_as_the_window_lists_it() {
        let phone = Running::new("told-linked", &[], &[]);
        rated_mp3(&phone.electronic, "a.mp3", 1);
        let link = temp_library("phone-told-linked-link", &[]);
        std::os::unix::fs::symlink(&phone.electronic, &link).unwrap();
        phone.choose(&link, &phone.commercial);
        let listed = scan_library(ScanRequest { root: text(&link) }).unwrap();

        trash(&phone, "electronic", "a.mp3").unwrap();

        assert_eq!(told(&phone)[0].1.as_ref(), Some(&listed.tracks[0].path));
        fs::remove_file(link).unwrap();
    }
}
