//! What a phone changes: rating, moving and trashing.

use super::api::{
    blocking, failed, open_library, refused, relative_to, track_file, Failure, Open, GONE,
};
use super::undo::Change;
use super::Shared;
use crate::library::{discover_genres, Library};
use crate::moves::{
    lock_files, move_as_planned, plan_move, unique_candidate, ConflictDecision, ExecuteMoveRequest,
    MovePlanRequest,
};
use crate::tags::{file_stars, save_rating, track_info_from_path, RatingRequest, TrackInfo};
use axum::extract::{Path as Segment, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Arc;

/// What the window hears after a change, with paths spelled as `scan_library` lists them.
#[derive(Clone, Serialize)]
pub(crate) struct PhoneChange {
    library: Library,
    /// A track that left the incoming folder.
    gone: Option<String>,
    /// A track that came back to it, or was rated.
    arrived: Option<TrackInfo>,
}

impl Shared {
    fn left(&self, library: Library, file: &Path) {
        (self.changed)(PhoneChange {
            library,
            gone: Some(text(file)),
            arrived: None,
        });
    }

    pub(super) fn arrived(&self, library: Library, file: &Path) {
        (self.changed)(PhoneChange {
            library,
            gone: None,
            arrived: Some(track_info_from_path(file)),
        });
    }
}

/// Runs a change under the file lock, from the first check to the undo step.
pub(super) async fn change<T: Send + 'static>(
    shared: Arc<Shared>,
    library: Library,
    work: impl FnOnce(&Shared, &Open) -> Result<T, Failure> + Send + 'static,
) -> Result<T, Failure> {
    blocking(move || {
        let _lock = lock_files();
        let open = open_library(&shared, library)?;
        work(&shared, &open)
    })
    .await
}

fn is_mp3(file: &Path) -> bool {
    file.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("mp3"))
}

pub(super) fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// Moves a file to a target that is free.
fn move_to(source: &Path, target: &str) -> Result<(), Failure> {
    move_as_planned(ExecuteMoveRequest {
        source_path: text(source),
        target_path: target.to_string(),
        rename_candidate: target.to_string(),
        conflict: false,
        decision: None,
    })
    .map_err(failed)?;
    Ok(())
}

#[derive(Deserialize)]
pub(super) struct RateRequest {
    path: String,
    stars: u8,
}

pub(super) async fn rate(
    State(shared): State<Arc<Shared>>,
    Segment(library): Segment<Library>,
    Json(request): Json<RateRequest>,
) -> Result<StatusCode, Failure> {
    change(shared, library, move |shared, open| {
        let file = track_file(&open.incoming, &request.path)?;
        let track = relative_to(&open.incoming, &file)?;
        let before = file_stars(&file);
        let possible = is_mp3(&file) && request.stars <= 5;
        save_rating(RatingRequest {
            path: text(&file),
            stars: request.stars,
        })
        .map_err(if possible { failed } else { refused })?;
        shared.remember(library, open, track, Change::Rated(before));
        shared.arrived(library, &file);
        Ok(StatusCode::NO_CONTENT)
    })
    .await
}

#[derive(Deserialize)]
pub(super) struct MoveRequest {
    path: String,
    genre: String,
    /// Ignored for Commercial.
    #[serde(default)]
    year: String,
    /// The answer to "name taken": move next to the other file, with a number.
    #[serde(default)]
    keep_both: bool,
}

pub(super) async fn move_track(
    State(shared): State<Arc<Shared>>,
    Segment(library): Segment<Library>,
    Json(request): Json<MoveRequest>,
) -> Result<StatusCode, Failure> {
    change(shared, library, move |shared, open| {
        let file = track_file(&open.incoming, &request.path)?;
        let track = relative_to(&open.incoming, &file)?;
        let genres = discover_genres(&open.root).map_err(failed)?;
        // `plan_move` trims the name, which must not turn it into another folder.
        if !genres.contains(&request.genre) || request.genre != request.genre.trim() {
            return Err(refused("This genre no longer exists."));
        }
        if is_mp3(&file) && file_stars(&file) == 0 {
            return Err(refused("Rate the track first."));
        }
        let plan = plan_move(MovePlanRequest {
            library,
            root: text(&open.root),
            source_path: text(&file),
            target_genre: request.genre,
            year: request.year,
        })
        .map_err(refused)?;
        if plan.conflict && !request.keep_both {
            return Err((
                StatusCode::CONFLICT,
                "A file with this name is already in the target folder.".to_string(),
            ));
        }
        let moved = move_as_planned(ExecuteMoveRequest {
            source_path: text(&file),
            target_path: plan.target_path,
            rename_candidate: plan.rename_candidate,
            conflict: plan.conflict,
            decision: request.keep_both.then_some(ConflictDecision::Rename),
        })
        .map_err(failed)?;
        if let Some(to) = moved.moved_to {
            shared.remember(library, open, track, Change::Moved(to.into()));
            shared.left(library, &file);
        }
        Ok(StatusCode::NO_CONTENT)
    })
    .await
}

#[derive(Deserialize)]
pub(super) struct TrashRequest {
    path: String,
}

pub(super) async fn trash(
    State(shared): State<Arc<Shared>>,
    Segment(library): Segment<Library>,
    Json(request): Json<TrashRequest>,
) -> Result<StatusCode, Failure> {
    change(shared, library, move |shared, open| {
        let file = track_file(&open.incoming, &request.path)?;
        let track = relative_to(&open.incoming, &file)?;
        let name = file.file_name().ok_or_else(|| failed(GONE))?;
        let trash = open.root.join("_BACKUP_ORGANIZE").join("_TRASH");
        let target = unique_candidate(&trash.join(name));
        move_to(&file, &text(&target))?;
        shared.remember(library, open, track, Change::Moved(target));
        shared.left(library, &file);
        Ok(StatusCode::NO_CONTENT)
    })
    .await
}

#[cfg(test)]
pub(super) mod tests {
    use super::super::api::tests::Running;
    use crate::moves::lock_files;
    use crate::scan::{scan_library, ScanRequest};
    use crate::tags::file_stars;
    use crate::test_support::{text, write_mp3, write_tags};
    use lofty::prelude::{Accessor, TaggedFileExt};
    use lofty::tag::TagType;
    use serde_json::{json, Value};
    use std::fs;
    use std::path::Path;
    use std::time::Duration;

    pub(in super::super) fn rate(
        phone: &Running,
        library: &str,
        path: &str,
        stars: u8,
    ) -> (u16, String) {
        phone.post(
            &format!("/{library}/rate"),
            json!({ "path": path, "stars": stars }),
        )
    }

    pub(in super::super) fn sort(
        phone: &Running,
        library: &str,
        path: &str,
        genre: &str,
        year: &str,
    ) -> (u16, String) {
        phone.post(
            &format!("/{library}/move"),
            json!({ "path": path, "genre": genre, "year": year }),
        )
    }

    pub(in super::super) fn trash(phone: &Running, library: &str, path: &str) -> (u16, String) {
        phone.post(&format!("/{library}/trash"), json!({ "path": path }))
    }

    pub(in super::super) fn undo(phone: &Running, library: &str) -> (u16, String) {
        phone.post(&format!("/{library}/undo"), json!({}))
    }

    /// The answer to a successful undo.
    pub(in super::super) fn back(path: &str) -> (u16, String) {
        (200, json!({ "path": path }).to_string())
    }

    pub(in super::super) fn done() -> (u16, String) {
        (204, String::new())
    }

    pub(in super::super) fn refused(status: u16, message: &str) -> (u16, String) {
        (status, message.to_string())
    }

    pub(in super::super) fn can_undo(phone: &Running, library: &str) -> bool {
        phone.list(library)["can_undo"] == Value::Bool(true)
    }

    pub(in super::super) fn rated_mp3(root: &Path, name: &str, stars: u8) {
        write_mp3(&root.join("00 New").join(name), stars);
    }

    #[test]
    fn electronic_moves_into_the_year_folder_and_needs_a_year() {
        let phone = Running::new("electronic", &["Techno/2020/x.mp3"], &[]);
        rated_mp3(&phone.electronic, "a.mp3", 3);
        for year in ["", "21", "abcd", "../.."] {
            assert_eq!(
                sort(&phone, "electronic", "a.mp3", "Techno", year),
                refused(400, "Move year is required and must be four digits.")
            );
        }
        let without_year = phone.post(
            "/electronic/move",
            json!({ "path": "a.mp3", "genre": "Techno" }),
        );
        assert_eq!(without_year.0, 400);
        assert!(phone.electronic.join("00 New/a.mp3").is_file());

        assert_eq!(
            sort(&phone, "electronic", "a.mp3", "Techno", "2021"),
            done()
        );
        assert!(phone.electronic.join("Techno/2021/a.mp3").is_file());
        assert!(!phone.electronic.join("00 New/a.mp3").exists());
    }

    #[test]
    fn commercial_moves_into_the_genre_and_ignores_the_year() {
        let phone = Running::new("commercial", &[], &["Pop/y.mp3"]);
        rated_mp3(&phone.commercial, "a.mp3", 3);
        assert_eq!(sort(&phone, "commercial", "a.mp3", "Pop", "1999"), done());
        assert!(phone.commercial.join("Pop/a.mp3").is_file());
    }

    #[test]
    fn an_unknown_genre_creates_nothing() {
        let phone = Running::new("genre", &["Techno/2020/x.mp3"], &[]);
        rated_mp3(&phone.electronic, "a.mp3", 3);
        let outside = phone.electronic.parent().unwrap().join("Other");
        for genre in ["House", "../Other", "techno", "Techno/2020", "00 New", ""] {
            assert_eq!(
                sort(&phone, "electronic", "a.mp3", genre, "2021"),
                refused(400, "This genre no longer exists.")
            );
        }
        assert!(!outside.exists() && !phone.electronic.join("House").exists());
        assert!(phone.electronic.join("00 New/a.mp3").is_file());
    }

    #[test]
    fn an_mp3_without_rating_is_refused_and_other_formats_move_without_one() {
        let phone = Running::new("unrated", &[], &["Pop/y.mp3"]);
        rated_mp3(&phone.commercial, "a.mp3", 0);
        fs::write(phone.commercial.join("00 New/b.wav"), "audio").unwrap();
        assert_eq!(
            sort(&phone, "commercial", "a.mp3", "Pop", ""),
            refused(400, "Rate the track first.")
        );
        assert!(phone.commercial.join("00 New/a.mp3").is_file());
        assert_eq!(sort(&phone, "commercial", "b.wav", "Pop", ""), done());
        assert!(phone.commercial.join("Pop/b.wav").is_file());
    }

    #[test]
    fn a_taken_name_moves_nothing_until_keep_both_adds_a_number() {
        let phone = Running::new("conflict", &[], &["Pop/a.mp3"]);
        rated_mp3(&phone.commercial, "a.mp3", 3);
        let there = fs::read(phone.commercial.join("Pop/a.mp3")).unwrap();
        assert_eq!(
            sort(&phone, "commercial", "a.mp3", "Pop", ""),
            refused(
                409,
                "A file with this name is already in the target folder."
            )
        );
        assert!(phone.commercial.join("00 New/a.mp3").is_file());
        assert!(!can_undo(&phone, "commercial"));

        let kept = phone.post(
            "/commercial/move",
            json!({ "path": "a.mp3", "genre": "Pop", "keep_both": true }),
        );
        assert_eq!(kept, done());
        assert_eq!(file_stars(&phone.commercial.join("Pop/a (1).mp3")), 3);
        assert_eq!(fs::read(phone.commercial.join("Pop/a.mp3")).unwrap(), there);

        assert_eq!(undo(&phone, "commercial"), back("a.mp3"));
        assert!(phone.commercial.join("00 New/a.mp3").is_file());
    }

    #[test]
    fn a_rating_changes_only_the_rating() {
        let phone = Running::new("rate", &[], &[]);
        rated_mp3(&phone.electronic, "a.mp3", 0);
        let file = phone.electronic.join("00 New/a.mp3");
        write_tags(&file, TagType::Id3v2, "Artist", "Title");

        assert_eq!(rate(&phone, "electronic", "a.mp3", 4), done());

        assert_eq!(file_stars(&file), 4);
        let tagged = lofty::read_from_path(&file).unwrap();
        let tag = tagged.primary_tag().unwrap();
        assert_eq!(tag.artist().as_deref(), Some("Artist"));
        assert_eq!(tag.title().as_deref(), Some("Title"));
        assert_eq!(rate(&phone, "electronic", "a.mp3", 0), done());
        assert_eq!(file_stars(&file), 0);
    }

    #[test]
    fn only_mp3s_take_zero_to_five_stars() {
        let phone = Running::new("stars", &[], &[]);
        rated_mp3(&phone.electronic, "a.mp3", 2);
        fs::write(phone.electronic.join("00 New/b.wav"), "audio").unwrap();
        assert_eq!(
            rate(&phone, "electronic", "a.mp3", 6),
            refused(400, "Rating must be 0 to 5 stars.")
        );
        assert_eq!(
            rate(&phone, "electronic", "b.wav", 3),
            refused(400, "Star ratings can only be saved to MP3 files.")
        );
        assert_eq!(file_stars(&phone.electronic.join("00 New/a.mp3")), 2);
        assert!(!can_undo(&phone, "electronic"));
    }

    #[test]
    fn a_trashed_track_replaces_nothing_in_the_trash() {
        let phone = Running::new("trash", &["_BACKUP_ORGANIZE/_TRASH/a.mp3"], &[]);
        rated_mp3(&phone.electronic, "a.mp3", 5);
        let trashed = phone.electronic.join("_BACKUP_ORGANIZE/_TRASH");
        let there = fs::read(trashed.join("a.mp3")).unwrap();

        assert_eq!(trash(&phone, "electronic", "a.mp3"), done());

        assert_eq!(fs::read(trashed.join("a.mp3")).unwrap(), there);
        assert_eq!(file_stars(&trashed.join("a (1).mp3")), 5);
        assert!(!phone.electronic.join("00 New/a.mp3").exists());
    }

    #[test]
    fn a_file_that_has_left_is_not_changed() {
        let phone = Running::new("file-gone", &["Techno/2020/x.mp3"], &[]);
        for answer in [
            rate(&phone, "electronic", "a.mp3", 3),
            sort(&phone, "electronic", "a.mp3", "Techno", "2021"),
            trash(&phone, "electronic", "a.mp3"),
        ] {
            assert_eq!(answer, refused(404, "Source file no longer exists."));
        }
        assert!(!phone.electronic.join("Techno/2021").exists());
    }

    fn wait_for(file: &Path) {
        for _ in 0..200 {
            if file.is_file() {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("{} never appeared", file.display());
    }

    #[test]
    fn a_file_change_that_is_already_running_is_finished() {
        let phone = Running::new("finished", &[], &["Pop/y.mp3"]);
        rated_mp3(&phone.commercial, "a.mp3", 1);
        rated_mp3(&phone.commercial, "b.mp3", 1);
        let body = |name: &str| json!({ "path": name, "genre": "Pop" });

        // The phone gives up and disconnects while its move waits for another change.
        let held = lock_files();
        let gone = phone
            .client
            .post(format!("{}/commercial/move", phone.base))
            .header("cookie", &phone.cookie)
            .timeout(Duration::from_millis(200))
            .json(&body("a.mp3"))
            .send();
        assert!(gone.is_err());
        drop(held);
        wait_for(&phone.commercial.join("Pop/a.mp3"));
        // The window hears of it although the phone is gone; the lock is free once it has.
        drop(lock_files());
        assert_eq!(phone.told().len(), 1);

        // Phone access is turned off while a move waits.
        let held = lock_files();
        std::thread::scope(|scope| {
            scope.spawn(|| {
                let _ = phone
                    .client
                    .post(format!("{}/commercial/move", phone.base))
                    .header("cookie", &phone.cookie)
                    .json(&body("b.mp3"))
                    .send();
            });
            std::thread::sleep(Duration::from_millis(200));
            phone.turn_off();
            assert!(phone.commercial.join("00 New/b.mp3").is_file());
            drop(held);
        });
        wait_for(&phone.commercial.join("Pop/b.mp3"));
    }

    #[test]
    fn without_a_cookie_every_route_is_refused_and_no_file_changes() {
        let phone = Running::new("cookie", &["Techno/2020/x.mp3"], &["Pop/y.mp3"]);
        rated_mp3(&phone.electronic, "a.mp3", 1);
        rated_mp3(&phone.commercial, "a.mp3", 1);
        // A step there to undo.
        rate(&phone, "electronic", "a.mp3", 2);
        rate(&phone, "commercial", "a.mp3", 2);
        let files = [&phone.electronic, &phone.commercial].map(|root| {
            (
                root.join("00 New/a.mp3"),
                fs::read(root.join("00 New/a.mp3")).unwrap(),
            )
        });

        for library in ["electronic", "commercial"] {
            for path in ["", "/audio?path=a.mp3"] {
                let response = phone
                    .client
                    .get(format!("{}/{library}{path}", phone.base))
                    .send()
                    .unwrap();
                assert_eq!(response.status().as_u16(), 401, "GET {library}{path}");
                assert!(response.bytes().unwrap().is_empty());
            }
            for (route, body) in [
                ("rate", json!({ "path": "a.mp3", "stars": 5 })),
                (
                    "move",
                    json!({ "path": "a.mp3", "genre": "Pop", "year": "2021" }),
                ),
                ("trash", json!({ "path": "a.mp3" })),
                ("undo", json!({})),
            ] {
                let response = phone
                    .client
                    .post(format!("{}/{library}/{route}", phone.base))
                    .header("cookie", "cratekeeper=wrong")
                    .json(&body)
                    .send()
                    .unwrap();
                assert_eq!(response.status().as_u16(), 401, "{route} {library}");
            }
        }
        for (file, before) in files {
            assert_eq!(fs::read(&file).unwrap(), before);
        }
        assert!(!phone.electronic.join("_BACKUP_ORGANIZE").exists());
    }

    /// Library, gone, arrived path, arrived stars.
    type Told = (String, Option<String>, Option<String>, Option<u64>);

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
                )
            })
            .collect()
    }

    #[test]
    fn the_window_is_told_what_each_change_did() {
        let phone = Running::new("told", &["Techno/2020/x.mp3"], &[]);
        rated_mp3(&phone.electronic, "sub/a.mp3", 2);
        let a = text(&phone.electronic.join("00 New/sub/a.mp3"));
        let gone = || vec![("electronic".into(), Some(a.clone()), None, None)];
        let arrived = |stars| vec![("electronic".into(), None, Some(a.clone()), Some(stars))];

        rate(&phone, "electronic", "sub/a.mp3", 5);
        assert_eq!(told(&phone), arrived(5));
        sort(&phone, "electronic", "sub/a.mp3", "Techno", "2021");
        assert_eq!(told(&phone), gone());
        undo(&phone, "electronic");
        assert_eq!(told(&phone), arrived(5));
        trash(&phone, "electronic", "sub/a.mp3");
        assert_eq!(told(&phone), gone());
        undo(&phone, "electronic");
        assert_eq!(told(&phone), arrived(5));
        undo(&phone, "electronic");
        assert_eq!(told(&phone), arrived(2));
    }

    #[test]
    fn the_window_is_told_nothing_when_nothing_changed() {
        let phone = Running::new("told-nothing", &[], &["Pop/a.mp3"]);
        rated_mp3(&phone.commercial, "a.mp3", 1);
        rated_mp3(&phone.commercial, "b.mp3", 1);
        sort(&phone, "commercial", "a.mp3", "Pop", "");
        sort(&phone, "commercial", "b.mp3", "Nope", "");
        rate(&phone, "commercial", "b.mp3", 9);
        trash(&phone, "commercial", "no.mp3");
        undo(&phone, "commercial");
        assert!(told(&phone).is_empty());

        // A dropped step: the phone changed nothing.
        sort(&phone, "commercial", "b.mp3", "Pop", "");
        fs::rename(
            phone.commercial.join("Pop/b.mp3"),
            phone.commercial.join("b.mp3"),
        )
        .unwrap();
        phone.told();
        assert_eq!(undo(&phone, "commercial").0, 410);
        assert!(told(&phone).is_empty());
    }

    #[test]
    fn a_linked_library_folder_is_named_as_the_window_lists_it() {
        let phone = Running::new("told-linked", &[], &[]);
        rated_mp3(&phone.electronic, "a.mp3", 1);
        let link = phone.electronic.with_extension("link");
        let _ = fs::remove_file(&link);
        std::os::unix::fs::symlink(&phone.electronic, &link).unwrap();
        phone.choose(&link, &phone.commercial);
        let listed = scan_library(ScanRequest { root: text(&link) }).unwrap();

        assert_eq!(trash(&phone, "electronic", "a.mp3"), done());

        assert_eq!(told(&phone)[0].1.as_ref(), Some(&listed.tracks[0].path));
        fs::remove_file(link).unwrap();
    }

    #[test]
    fn a_change_is_only_taken_as_json() {
        let phone = Running::new("json", &[], &[]);
        rated_mp3(&phone.electronic, "a.mp3", 1);
        rate(&phone, "electronic", "a.mp3", 2);
        // What another website's form could send along with the cookie.
        let response = phone
            .client
            .post(format!("{}/electronic/undo", phone.base))
            .header("cookie", &phone.cookie)
            .header("content-type", "text/plain")
            .body("{}")
            .send()
            .unwrap();
        assert_eq!(response.status().as_u16(), 415);
        assert_eq!(file_stars(&phone.electronic.join("00 New/a.mp3")), 2);
    }
}
