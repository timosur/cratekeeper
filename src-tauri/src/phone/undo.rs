//! What a phone can take back: the steps made from phones, per library, and undoing the last one.

use super::api::{failed, open_library, refused, Failure, Open};
use super::paths::{self, Place};
use super::Shared;
use crate::library::Library;
use crate::moves::{revert_move, UndoMoveRequest};
use crate::tags::{save_rating, RatingRequest};
use axum::http::StatusCode;
use std::path::{Path, PathBuf};
use std::sync::{MutexGuard, PoisonError};

/// As many as on the Mac.
const UNDO_STEPS: usize = 100;

#[derive(Clone)]
pub(super) enum Change {
    /// Moved or trashed, to here.
    Moved(PathBuf),
    /// Rated; the stars it had before.
    Rated(u8),
}

#[derive(Clone)]
struct Step {
    /// Where the track was, and where undoing leaves it.
    track: PathBuf,
    change: Change,
}

/// What phones did in one library folder. In memory only.
#[derive(Default)]
pub(super) struct History {
    root: PathBuf,
    steps: Vec<Step>,
}

impl History {
    /// The step undo takes back next; none of a folder chosen before.
    fn last(&self, root: &Path) -> Option<&Step> {
        self.steps.last().filter(|_| self.root == root)
    }
}

impl Shared {
    fn steps(&self, library: Library) -> MutexGuard<'_, History> {
        // A step is added or removed in one call, so a lock left by a panic is still good.
        self.history[library as usize]
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    pub(super) fn can_undo(&self, library: Library, root: &Path) -> bool {
        self.steps(library).last(root).is_some()
    }

    /// The steps made in `root`, for changing them. Those of a folder chosen before are
    /// forgotten, so undo never writes into a folder the library no longer uses.
    fn history(&self, library: Library, root: &Path) -> MutexGuard<'_, History> {
        let mut history = self.steps(library);
        if history.root != root {
            *history = History {
                root: root.to_path_buf(),
                steps: Vec::new(),
            };
        }
        history
    }

    pub(super) fn remember(&self, open: &Open, track: &Path, change: Change) {
        let mut history = self.history(open.library, &open.root);
        history.steps.push(Step {
            track: track.to_path_buf(),
            change,
        });
        if history.steps.len() > UNDO_STEPS {
            history.steps.remove(0);
        }
    }
}

/// Whether there is no file at `path` any more, rather than a disk that is not connected:
/// a linked genre folder then leads nowhere.
fn has_left(path: &Path) -> Result<bool, Failure> {
    Ok(!path.try_exists().map_err(failed)?
        && !path
            .ancestors()
            .any(|part| part.is_symlink() && !part.exists()))
}

/// `false` if the step's file is gone.
fn take_back(open: &Open, step: &Step) -> Result<bool, Failure> {
    match &step.change {
        Change::Moved(to) => {
            if has_left(to)? {
                return Ok(false);
            }
            revert_move(UndoMoveRequest {
                from_path: to.to_string_lossy().into_owned(),
                to_path: step.track.to_string_lossy().into_owned(),
            })
            .map_err(failed)
        }
        Change::Rated(before) => {
            if !step.track.try_exists().map_err(failed)? && !has_left(&step.track)? {
                return Err(failed(
                    "The folder of the track was not found. Connect its disk and undo again.",
                ));
            }
            let track = paths::virtual_of(open, &step.track);
            let file = match paths::file(open, &track, &[Place::Incoming, Place::Genre, Place::Set])
            {
                Ok(file) => file,
                // Gone, or another kind of file by now. Anything else may pass, and keeps the step.
                Err((StatusCode::NOT_FOUND | StatusCode::FORBIDDEN, _)) => return Ok(false),
                Err(failure) => return Err(failure),
            };
            save_rating(RatingRequest {
                path: file.to_string_lossy().into_owned(),
                stars: *before,
            })
            .map_err(failed)?;
            Ok(true)
        }
    }
}

/// Takes back the last step and answers where the track is now. The caller holds the file lock.
pub(super) fn undo(shared: &Shared, open: &Open) -> Result<String, Failure> {
    let library = open.library;
    // Not held during the work: the list reads it and must not wait for a long copy.
    let step = shared.steps(library).last(&open.root).cloned();
    let step = step.ok_or_else(|| refused("Nothing to undo."))?;
    // An error leaves the step, to be tried again.
    let back = take_back(open, &step)?;
    shared.history(library, &open.root).steps.pop();
    if !back {
        return Err((
            StatusCode::GONE,
            "The track is no longer where it was moved to.".to_string(),
        ));
    }
    match &step.change {
        Change::Rated(_) => shared.tell(open, None, Some(&step.track)),
        // Back from the other library's incoming folder, which the window lists as well.
        Change::Moved(from) if !from.starts_with(&open.root) => {
            if let Ok(other) = open_library(shared, library.other()) {
                shared.tell(&other, Some(from), None);
            }
            shared.tell(open, None, Some(&step.track));
        }
        Change::Moved(from) => shared.tell(open, Some(from), Some(&step.track)),
    }
    Ok(paths::virtual_of(open, &step.track))
}

#[cfg(test)]
mod tests {
    use super::super::api::tests::Running;
    use super::super::changes::tests::{
        back, can_undo, on_track, rate, rate_at, rated_mp3, refused, sort, sort_with, trash, undo,
    };
    use crate::tags::file_stars;
    use crate::test_support::{temp_library, write_tagged_mp3};
    use serde_json::json;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;

    const NO_LONGER_THERE: &str = "The track is no longer where it was moved to.";
    const TAKEN: &str = "Original path already exists. Undo aborted.";

    #[test]
    fn undo_takes_back_move_trash_and_rating_step_by_step() {
        let phone = Running::new("undo", &["Techno/2020/x.mp3"], &[]);
        rated_mp3(&phone.electronic, "sub/a.mp3", 2);
        rated_mp3(&phone.electronic, "b.mp3", 1);
        let a = phone.electronic.join("00 New/sub/a.mp3");

        rate(&phone, "electronic", "sub/a.mp3", 5).unwrap();
        sort(&phone, "electronic", "sub/a.mp3", "Techno", "2021").unwrap();
        trash(&phone, "electronic", "b.mp3").unwrap();
        assert!(can_undo(&phone, "electronic"));

        assert_eq!(undo(&phone, "electronic"), back("electronic", "b.mp3"));
        assert!(phone.electronic.join("00 New/b.mp3").is_file());
        assert_eq!(undo(&phone, "electronic"), back("electronic", "sub/a.mp3"));
        assert_eq!(file_stars(&a), 5);
        assert!(!phone.electronic.join("Techno/2021/a.mp3").exists());
        assert_eq!(undo(&phone, "electronic"), back("electronic", "sub/a.mp3"));
        assert_eq!(file_stars(&a), 2);

        assert!(!can_undo(&phone, "electronic"));
        assert_eq!(undo(&phone, "electronic"), refused("Nothing to undo."));
    }

    #[test]
    fn a_step_whose_file_has_moved_on_is_dropped() {
        let phone = Running::new("moved-on", &[], &["Pop/y.mp3"]);
        for name in ["a.mp3", "b.mp3", "c.mp3"] {
            rated_mp3(&phone.commercial, name, 1);
        }
        let root = &phone.commercial;
        sort(&phone, "commercial", "a.mp3", "Pop", "").unwrap();
        sort(&phone, "commercial", "b.mp3", "Pop", "").unwrap();
        rate(&phone, "commercial", "c.mp3", 4).unwrap();
        // Sorted again on the Mac: the rated file and the moved one.
        fs::rename(root.join("00 New/c.mp3"), root.join("Pop/c.mp3")).unwrap();
        fs::rename(root.join("Pop/b.mp3"), root.join("b.mp3")).unwrap();

        assert_eq!(undo(&phone, "commercial"), refused(NO_LONGER_THERE));
        assert_eq!(undo(&phone, "commercial"), refused(NO_LONGER_THERE));
        assert_eq!(file_stars(&root.join("Pop/c.mp3")), 4);
        assert_eq!(undo(&phone, "commercial"), back("commercial", "a.mp3"));
    }

    #[test]
    fn a_renamed_genre_folder_drops_the_step_and_a_disconnected_one_keeps_it() {
        let phone = Running::new("renamed", &[], &["Pop/y.mp3"]);
        rated_mp3(&phone.commercial, "a.mp3", 1);
        rated_mp3(&phone.commercial, "b.mp3", 1);
        let root = &phone.commercial;
        let disk = temp_library("phone-renamed-disk", &["y.mp3"]);
        std::os::unix::fs::symlink(&disk, root.join("Linked")).unwrap();
        sort(&phone, "commercial", "a.mp3", "Pop", "").unwrap();
        sort(&phone, "commercial", "b.mp3", "Linked", "").unwrap();

        let away = disk.with_extension("away");
        let _ = fs::remove_dir_all(&away);
        fs::rename(&disk, &away).unwrap();
        for _ in 0..2 {
            let message = undo(&phone, "commercial").unwrap_err();
            assert!(message.contains("Connect its disk"), "{message}");
        }
        fs::rename(&away, &disk).unwrap();
        assert_eq!(undo(&phone, "commercial"), back("commercial", "b.mp3"));

        fs::rename(root.join("Pop"), root.join("Pop Hits")).unwrap();
        assert_eq!(undo(&phone, "commercial"), refused(NO_LONGER_THERE));
        assert!(!can_undo(&phone, "commercial"));
    }

    #[test]
    fn a_rating_that_cannot_be_read_back_keeps_the_step() {
        let phone = Running::new("unreadable", &[], &[]);
        rated_mp3(&phone.electronic, "sub/a.mp3", 2);
        rate(&phone, "electronic", "sub/a.mp3", 5).unwrap();
        let folder = phone.electronic.join("00 New/sub");
        let set_mode =
            |mode| fs::set_permissions(&folder, fs::Permissions::from_mode(mode)).unwrap();

        set_mode(0o000);
        let answer = undo(&phone, "electronic");
        set_mode(0o755);

        answer.unwrap_err();
        assert_eq!(undo(&phone, "electronic"), back("electronic", "sub/a.mp3"));
        assert_eq!(file_stars(&folder.join("a.mp3")), 2);
    }

    #[test]
    fn reading_another_folder_forgets_no_steps() {
        let phone = Running::new("stale-read", &[], &[]);
        rated_mp3(&phone.electronic, "a.mp3", 1);
        rate(&phone, "electronic", "a.mp3", 2).unwrap();
        let other = temp_library("phone-stale-read-other", &["00 New/keep.mp3"]);

        // As a list read still under way for the folder chosen before would.
        phone.choose(&other, &phone.commercial);
        assert!(!can_undo(&phone, "electronic"));
        assert_eq!(undo(&phone, "electronic"), refused("Nothing to undo."));
        phone.choose(&phone.electronic, &phone.commercial);

        assert!(can_undo(&phone, "electronic"));
    }

    #[test]
    fn a_taken_original_place_keeps_the_step() {
        let phone = Running::new("taken", &[], &["Pop/y.mp3"]);
        rated_mp3(&phone.commercial, "a.mp3", 1);
        sort(&phone, "commercial", "a.mp3", "Pop", "").unwrap();
        rated_mp3(&phone.commercial, "a.mp3", 4);

        assert_eq!(undo(&phone, "commercial"), refused(TAKEN));
        assert_eq!(file_stars(&phone.commercial.join("00 New/a.mp3")), 4);
        assert_eq!(file_stars(&phone.commercial.join("Pop/a.mp3")), 1);

        fs::remove_file(phone.commercial.join("00 New/a.mp3")).unwrap();
        assert_eq!(undo(&phone, "commercial"), back("commercial", "a.mp3"));
    }

    #[test]
    fn each_library_has_its_own_steps() {
        let phone = Running::new("own-steps", &[], &[]);
        rated_mp3(&phone.electronic, "a.mp3", 1);
        rate(&phone, "electronic", "a.mp3", 2).unwrap();
        assert!(!can_undo(&phone, "commercial"));
        assert_eq!(undo(&phone, "commercial"), refused("Nothing to undo."));
        assert_eq!(undo(&phone, "electronic"), back("electronic", "a.mp3"));
    }

    #[test]
    fn another_folder_for_a_library_forgets_its_steps() {
        let phone = Running::new("new-root", &[], &["Pop/y.mp3"]);
        rated_mp3(&phone.electronic, "e.mp3", 1);
        rated_mp3(&phone.commercial, "a.mp3", 1);
        rate(&phone, "electronic", "e.mp3", 2).unwrap();
        sort(&phone, "commercial", "a.mp3", "Pop", "").unwrap();
        let other = temp_library("phone-new-root-other", &["00 New/keep.mp3"]);

        phone.choose(&phone.electronic, &other);

        assert!(!can_undo(&phone, "commercial"));
        assert_eq!(undo(&phone, "commercial"), refused("Nothing to undo."));
        // A change in the new folder, and the old steps are gone for good.
        rated_mp3(&other, "new.mp3", 1);
        rate(&phone, "commercial", "new.mp3", 2).unwrap();
        phone.choose(&phone.electronic, &phone.commercial);
        assert!(!can_undo(&phone, "commercial"));
        assert!(phone.commercial.join("Pop/a.mp3").is_file());
        assert_eq!(undo(&phone, "electronic"), back("electronic", "e.mp3"));
    }

    #[test]
    fn a_hundred_steps_are_kept() {
        let phone = Running::new("hundred", &[], &[]);
        rated_mp3(&phone.electronic, "a.mp3", 0);
        for i in 0..101u8 {
            rate(&phone, "electronic", "a.mp3", i % 5 + 1).unwrap();
        }
        for _ in 0..100 {
            assert_eq!(undo(&phone, "electronic"), back("electronic", "a.mp3"));
        }
        assert_eq!(undo(&phone, "electronic"), refused("Nothing to undo."));
        // The first step, from no stars to one, was the one forgotten.
        assert_eq!(file_stars(&phone.electronic.join("00 New/a.mp3")), 1);
    }

    #[test]
    fn undo_takes_back_a_move_to_sorting_and_a_rating_on_a_sorted_track() {
        for (library, folder) in [("electronic", "Techno/2020"), ("commercial", "Pop")] {
            let phone = Running::new(
                &format!("undo-sorted-{library}"),
                &["Techno/2020/x.mp3"],
                &["Pop/x.mp3"],
            );
            let root = if library == "electronic" {
                &phone.electronic
            } else {
                &phone.commercial
            };
            let sorted = format!("{folder}/x.mp3");
            let path = format!("/{library}/{sorted}");
            let answered = Ok(json!({ "path": path }));

            rate_at(&phone, &path, 4).unwrap();
            on_track(&phone, "move_to_incoming", library, &sorted).unwrap();
            assert!(root.join("00 New/x.mp3").is_file());

            assert_eq!(undo(&phone, library), answered);
            assert!(root.join(&sorted).is_file() && !root.join("00 New/x.mp3").exists());
            assert_eq!(undo(&phone, library), answered);
            assert_eq!(file_stars(&root.join(&sorted)), 0);
            assert!(!can_undo(&phone, library));
        }
    }

    #[test]
    fn undo_brings_back_both_trashed_copies_of_a_duplicate() {
        for (library, copies) in [
            (
                "electronic",
                ["House/2020/x.mp3", "Pop/2020/x.mp3", "Techno/2020/x.mp3"],
            ),
            ("commercial", ["House/x.mp3", "Pop/x.mp3", "Techno/x.mp3"]),
        ] {
            let phone = Running::new(&format!("undo-resolve-{library}"), &[], &[]);
            let root = if library == "electronic" {
                &phone.electronic
            } else {
                &phone.commercial
            };
            for copy in copies {
                write_tagged_mp3(&root.join(copy), "A", "T", 3);
            }
            let paths = copies.map(|copy| format!("/{library}/{copy}"));
            let args = json!({ "request": {
                "library": library, "root": format!("/{library}"), "paths": paths, "keep": paths[1],
            } });
            let resolved = phone.call("resolve_duplicate", args).unwrap();
            assert_eq!(resolved["error"], json!(null));
            assert_eq!(resolved["moves"].as_array().unwrap().len(), 2);

            for at in [2, 0] {
                assert_eq!(undo(&phone, library), Ok(json!({ "path": paths[at] })));
                assert!(root.join(copies[at]).is_file());
            }
            assert!(!can_undo(&phone, library));
        }
    }

    #[test]
    fn undo_takes_back_a_move_to_the_other_library() {
        for (library, other) in [("electronic", "commercial"), ("commercial", "electronic")] {
            let phone = Running::new(&format!("undo-across-{library}"), &[], &[]);
            let (here, there) = if library == "electronic" {
                (&phone.electronic, &phone.commercial)
            } else {
                (&phone.commercial, &phone.electronic)
            };
            rated_mp3(here, "a.mp3", 2);
            let moved = on_track(&phone, "move_to_other_library", library, "00 New/a.mp3");
            assert_eq!(
                moved.unwrap()["moved_to"],
                json!(format!("/{other}/00 New/a.mp3"))
            );
            assert!(!can_undo(&phone, other));

            assert_eq!(undo(&phone, library), back(library, "a.mp3"));
            assert!(here.join("00 New/a.mp3").is_file());
            assert!(!there.join("00 New/a.mp3").exists());
        }
    }

    #[test]
    fn keep_both_is_undone_under_the_old_name() {
        let phone = Running::new("undo-keep-both", &[], &["Pop/a.mp3"]);
        rated_mp3(&phone.commercial, "a.mp3", 3);
        sort_with(&phone, "commercial", "a.mp3", "Pop", "", Some("rename")).unwrap();
        assert_eq!(undo(&phone, "commercial"), back("commercial", "a.mp3"));
        assert!(phone.commercial.join("00 New/a.mp3").is_file());
        assert!(!phone.commercial.join("Pop/a (1).mp3").exists());
    }

    #[test]
    fn a_rating_in_a_disconnected_genre_folder_keeps_the_step() {
        let phone = Running::new("undo-rating-disk", &[], &[]);
        let disk = temp_library("phone-undo-rating-disk-disk", &["y.mp3"]);
        std::os::unix::fs::symlink(&disk, phone.commercial.join("Linked")).unwrap();
        rate_at(&phone, "/commercial/Linked/y.mp3", 3).unwrap();
        let away = disk.with_extension("away");
        let _ = fs::remove_dir_all(&away);
        fs::rename(&disk, &away).unwrap();

        let message = undo(&phone, "commercial").unwrap_err();
        assert!(message.contains("Connect its disk"), "{message}");
        fs::rename(&away, &disk).unwrap();

        undo(&phone, "commercial").unwrap();
        assert_eq!(file_stars(&disk.join("y.mp3")), 0);
    }
}
