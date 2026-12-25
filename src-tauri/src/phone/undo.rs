//! What a phone can take back: the steps made from phones, per library, and undoing the last one.

use super::api::{failed, refused, track_file, Failure, Open};
use super::changes::{change, text};
use super::Shared;
use crate::library::Library;
use crate::moves::{revert_move, UndoMoveRequest};
use crate::tags::{save_rating, RatingRequest};
use axum::extract::{Path as Segment, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, MutexGuard, PoisonError};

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
    /// The track's path below the incoming folder, where undoing leaves it.
    track: String,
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

    pub(super) fn remember(&self, library: Library, open: &Open, track: String, change: Change) {
        let mut history = self.history(library, &open.root);
        history.steps.push(Step { track, change });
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
                from_path: text(to),
                to_path: text(&open.incoming.join(&step.track)),
            })
            .map_err(failed)
        }
        Change::Rated(before) => {
            let file = match track_file(&open.incoming, &step.track) {
                Ok(file) => file,
                // Gone, or another kind of file by now. Anything else may pass, and keeps the step.
                Err((StatusCode::NOT_FOUND | StatusCode::FORBIDDEN, _)) => return Ok(false),
                Err(failure) => return Err(failure),
            };
            save_rating(RatingRequest {
                path: text(&file),
                stars: *before,
            })
            .map_err(failed)?;
            Ok(true)
        }
    }
}

/// Takes no fields; a JSON body is still required, which other websites can't send.
#[derive(Deserialize)]
pub(super) struct UndoRequest {}

#[derive(Serialize)]
pub(super) struct Undone {
    /// The track that is back, or has its old rating.
    path: String,
}

pub(super) async fn undo(
    State(shared): State<Arc<Shared>>,
    Segment(library): Segment<Library>,
    Json(UndoRequest {}): Json<UndoRequest>,
) -> Result<Json<Undone>, Failure> {
    change(shared, library, move |shared, open| {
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
        // A rating or a move: either way the track is in the incoming folder now.
        shared.arrived(library, &open.incoming.join(&step.track));
        Ok(Json(Undone { path: step.track }))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::super::api::tests::Running;
    use super::super::changes::tests::{
        back, can_undo, done, rate, rated_mp3, refused, sort, trash, undo,
    };
    use crate::tags::file_stars;
    use crate::test_support::temp_library;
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

        assert_eq!(rate(&phone, "electronic", "sub/a.mp3", 5), done());
        assert_eq!(
            sort(&phone, "electronic", "sub/a.mp3", "Techno", "2021"),
            done()
        );
        assert_eq!(trash(&phone, "electronic", "b.mp3"), done());
        assert!(can_undo(&phone, "electronic"));

        assert_eq!(undo(&phone, "electronic"), back("b.mp3"));
        assert!(phone.electronic.join("00 New/b.mp3").is_file());
        assert_eq!(undo(&phone, "electronic"), back("sub/a.mp3"));
        assert_eq!(file_stars(&a), 5);
        assert!(!phone.electronic.join("Techno/2021/a.mp3").exists());
        assert_eq!(undo(&phone, "electronic"), back("sub/a.mp3"));
        assert_eq!(file_stars(&a), 2);

        assert!(!can_undo(&phone, "electronic"));
        assert_eq!(undo(&phone, "electronic"), refused(400, "Nothing to undo."));
    }

    #[test]
    fn a_step_whose_file_has_moved_on_is_dropped() {
        let phone = Running::new("moved-on", &[], &["Pop/y.mp3"]);
        for name in ["a.mp3", "b.mp3", "c.mp3"] {
            rated_mp3(&phone.commercial, name, 1);
        }
        let root = &phone.commercial;
        sort(&phone, "commercial", "a.mp3", "Pop", "");
        sort(&phone, "commercial", "b.mp3", "Pop", "");
        rate(&phone, "commercial", "c.mp3", 4);
        // Sorted again on the Mac: the rated file and the moved one.
        fs::rename(root.join("00 New/c.mp3"), root.join("Pop/c.mp3")).unwrap();
        fs::rename(root.join("Pop/b.mp3"), root.join("b.mp3")).unwrap();

        assert_eq!(undo(&phone, "commercial"), refused(410, NO_LONGER_THERE));
        assert_eq!(undo(&phone, "commercial"), refused(410, NO_LONGER_THERE));
        assert_eq!(file_stars(&root.join("Pop/c.mp3")), 4);
        assert_eq!(undo(&phone, "commercial"), back("a.mp3"));
    }

    #[test]
    fn a_renamed_genre_folder_drops_the_step_and_a_disconnected_one_keeps_it() {
        let phone = Running::new("renamed", &[], &["Pop/y.mp3"]);
        rated_mp3(&phone.commercial, "a.mp3", 1);
        rated_mp3(&phone.commercial, "b.mp3", 1);
        let root = &phone.commercial;
        let disk = temp_library("phone-renamed-disk", &["y.mp3"]);
        std::os::unix::fs::symlink(&disk, root.join("Linked")).unwrap();
        sort(&phone, "commercial", "a.mp3", "Pop", "");
        sort(&phone, "commercial", "b.mp3", "Linked", "");

        let away = disk.with_extension("away");
        let _ = fs::remove_dir_all(&away);
        fs::rename(&disk, &away).unwrap();
        for _ in 0..2 {
            let (status, message) = undo(&phone, "commercial");
            assert_eq!(status, 500, "{message}");
            assert!(message.contains("Connect its disk"), "{message}");
        }
        fs::rename(&away, &disk).unwrap();
        assert_eq!(undo(&phone, "commercial"), back("b.mp3"));

        fs::rename(root.join("Pop"), root.join("Pop Hits")).unwrap();
        assert_eq!(undo(&phone, "commercial"), refused(410, NO_LONGER_THERE));
        assert!(!can_undo(&phone, "commercial"));
    }

    #[test]
    fn a_rating_that_cannot_be_read_back_keeps_the_step() {
        let phone = Running::new("unreadable", &[], &[]);
        rated_mp3(&phone.electronic, "sub/a.mp3", 2);
        rate(&phone, "electronic", "sub/a.mp3", 5);
        let folder = phone.electronic.join("00 New/sub");
        let set_mode =
            |mode| fs::set_permissions(&folder, fs::Permissions::from_mode(mode)).unwrap();

        set_mode(0o000);
        let answer = undo(&phone, "electronic");
        set_mode(0o755);

        assert_eq!(answer.0, 500, "{}", answer.1);
        assert_eq!(undo(&phone, "electronic"), back("sub/a.mp3"));
        assert_eq!(file_stars(&folder.join("a.mp3")), 2);
    }

    #[test]
    fn reading_another_folder_forgets_no_steps() {
        let phone = Running::new("stale-read", &[], &[]);
        rated_mp3(&phone.electronic, "a.mp3", 1);
        rate(&phone, "electronic", "a.mp3", 2);
        let other = temp_library("phone-stale-read-other", &["00 New/keep.mp3"]);

        // As a list read still under way for the folder chosen before would.
        phone.choose(&other, &phone.commercial);
        assert!(!can_undo(&phone, "electronic"));
        assert_eq!(undo(&phone, "electronic"), refused(400, "Nothing to undo."));
        phone.choose(&phone.electronic, &phone.commercial);

        assert!(can_undo(&phone, "electronic"));
    }

    #[test]
    fn a_taken_original_place_keeps_the_step() {
        let phone = Running::new("taken", &[], &["Pop/y.mp3"]);
        rated_mp3(&phone.commercial, "a.mp3", 1);
        sort(&phone, "commercial", "a.mp3", "Pop", "");
        rated_mp3(&phone.commercial, "a.mp3", 4);

        assert_eq!(undo(&phone, "commercial"), refused(500, TAKEN));
        assert_eq!(file_stars(&phone.commercial.join("00 New/a.mp3")), 4);
        assert_eq!(file_stars(&phone.commercial.join("Pop/a.mp3")), 1);

        fs::remove_file(phone.commercial.join("00 New/a.mp3")).unwrap();
        assert_eq!(undo(&phone, "commercial"), back("a.mp3"));
    }

    #[test]
    fn each_library_has_its_own_steps() {
        let phone = Running::new("own-steps", &[], &[]);
        rated_mp3(&phone.electronic, "a.mp3", 1);
        rate(&phone, "electronic", "a.mp3", 2);
        assert!(!can_undo(&phone, "commercial"));
        assert_eq!(undo(&phone, "commercial"), refused(400, "Nothing to undo."));
        assert_eq!(undo(&phone, "electronic"), back("a.mp3"));
    }

    #[test]
    fn another_folder_for_a_library_forgets_its_steps() {
        let phone = Running::new("new-root", &[], &["Pop/y.mp3"]);
        rated_mp3(&phone.electronic, "e.mp3", 1);
        rated_mp3(&phone.commercial, "a.mp3", 1);
        rate(&phone, "electronic", "e.mp3", 2);
        sort(&phone, "commercial", "a.mp3", "Pop", "");
        let other = temp_library("phone-new-root-other", &["00 New/keep.mp3"]);

        phone.choose(&phone.electronic, &other);

        assert!(!can_undo(&phone, "commercial"));
        assert_eq!(undo(&phone, "commercial"), refused(400, "Nothing to undo."));
        // A change in the new folder, and the old steps are gone for good.
        rated_mp3(&other, "new.mp3", 1);
        rate(&phone, "commercial", "new.mp3", 2);
        phone.choose(&phone.electronic, &phone.commercial);
        assert!(!can_undo(&phone, "commercial"));
        assert!(phone.commercial.join("Pop/a.mp3").is_file());
        assert_eq!(undo(&phone, "electronic"), back("e.mp3"));
    }

    #[test]
    fn a_hundred_steps_are_kept() {
        let phone = Running::new("hundred", &[], &[]);
        rated_mp3(&phone.electronic, "a.mp3", 0);
        for i in 0..101u8 {
            assert_eq!(rate(&phone, "electronic", "a.mp3", i % 5 + 1), done());
        }
        for _ in 0..100 {
            assert_eq!(undo(&phone, "electronic"), back("a.mp3"));
        }
        assert_eq!(undo(&phone, "electronic"), refused(400, "Nothing to undo."));
        // The first step, from no stars to one, was the one forgotten.
        assert_eq!(file_stars(&phone.electronic.join("00 New/a.mp3")), 1);
    }
}
