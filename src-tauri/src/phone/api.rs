//! Opening a library for a phone, and the audio of its tracks.

use super::paths::{self, Mask, Place};
use super::Shared;
use crate::library::{
    check_library_root, detect_library_root, find_incoming_dir, Library, RootStatus,
};
use axum::body::Body;
use axum::extract::{Query, Request, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::Response;
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::async_runtime::spawn_blocking;
use tower_http::services::ServeFile;

/// Why a request was not done: the status, and the text the phone shows.
pub(super) type Failure = (StatusCode, String);

pub(super) const GONE: &str = "Source file no longer exists.";

pub(super) fn refused(message: impl Into<String>) -> Failure {
    (StatusCode::BAD_REQUEST, message.into())
}

pub(super) fn failed(message: impl ToString) -> Failure {
    (StatusCode::INTERNAL_SERVER_ERROR, message.to_string())
}

/// A library as the window has it, read anew for every request.
pub(super) struct Open {
    pub(super) library: Library,
    pub(super) root: PathBuf,
    pub(super) incoming: PathBuf,
}

pub(super) fn open_library(shared: &Shared, library: Library) -> Result<Open, Failure> {
    let unavailable = |message| (StatusCode::SERVICE_UNAVAILABLE, message);
    let found = detect_library_root(library, shared.roots().get(library)).map_err(failed)?;
    let root = PathBuf::from(&found.root);
    // As in the window: an Electronic folder chosen before Commercial existed stays usable.
    if library == Library::Commercial {
        let other = shared.roots().get(library.other());
        check_library_root(library, found.root.clone(), other).map_err(unavailable)?;
    }
    match found.status {
        RootStatus::Missing => Err(unavailable(format!(
            "The {library:?} folder was not found. Connect its disk or choose the folder on the Mac."
        ))),
        RootStatus::NoIncoming => Err(unavailable(format!(
            "{library:?} has no incoming folder. Switch to {library:?} on the Mac and create {}.",
            found.incoming_dir_name
        ))),
        RootStatus::Ready => {
            let incoming = find_incoming_dir(&root).map_err(failed)?;
            Ok(Open {
                library,
                root,
                incoming,
            })
        }
    }
}

fn content_type(file: &Path) -> &'static str {
    let extension = file.extension().unwrap_or_default().to_ascii_lowercase();
    match extension.to_str() {
        Some("mp3") => "audio/mpeg",
        Some("m4a") => "audio/mp4",
        Some("wav") => "audio/wav",
        Some("aiff") => "audio/aiff",
        Some("flac") => "audio/flac",
        Some("ogg") => "audio/ogg",
        _ => "application/octet-stream",
    }
}

#[derive(Deserialize)]
pub(super) struct TrackQuery {
    path: String,
}

pub(super) async fn audio(
    State(shared): State<Arc<Shared>>,
    Query(query): Query<TrackQuery>,
    request: Request,
) -> Result<Response, Failure> {
    let file = spawn_blocking(move || {
        let open = open_library(&shared, paths::library_of(&query.path)?)
            // It can name the folders, when the two libraries overlap.
            .map_err(|(status, message)| (status, Mask::new(&shared).error(&message)))?;
        let places = [Place::Incoming, Place::Genre, Place::Draft, Place::Set];
        paths::file(&open, &query.path, &places)
    })
    .await
    .map_err(failed)??;
    let mut response = ServeFile::new(&file)
        .try_call(request)
        .await
        .map_err(failed)?
        .map(Body::new);
    let ok = response.status().is_success();
    let headers = response.headers_mut();
    // A rating rewrites the file, so the phone must not play bytes it kept.
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if ok {
        headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static(content_type(&file)),
        );
    }
    Ok(response)
}

#[cfg(test)]
pub(super) mod tests {
    use super::super::tests::{client, new_code, pair, phone, port};
    use super::super::{Phone, Roots};
    use crate::test_support::{temp_library, text, write_tags};
    use lofty::tag::TagType;
    use serde_json::{json, Value};
    use std::fs;
    use std::os::unix::fs::symlink;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    /// A running phone with a paired client and both libraries in temporary folders.
    pub(in super::super) struct Running {
        pub(in super::super) phone: Phone,
        pub(in super::super) client: reqwest::blocking::Client,
        pub(in super::super) base: String,
        pub(in super::super) cookie: String,
        pub(in super::super) electronic: PathBuf,
        pub(in super::super) commercial: PathBuf,
        /// What the window has been told.
        changes: Arc<Mutex<Vec<Value>>>,
    }

    fn pair_with(phone: &Phone, client: &reqwest::blocking::Client) -> String {
        let response = pair(client, port(phone), &new_code(phone).unwrap());
        let cookie = response.headers()["set-cookie"].to_str().unwrap();
        cookie.split(';').next().unwrap().to_string()
    }

    impl Running {
        pub(in super::super) fn new(
            name: &str,
            electronic: &[&str],
            commercial: &[&str],
        ) -> Running {
            let electronic = temp_library(&format!("phone-{name}-electronic"), electronic);
            let commercial = temp_library(&format!("phone-{name}-commercial"), commercial);
            fs::create_dir_all(electronic.join("00 New")).unwrap();
            fs::create_dir_all(commercial.join("00 New")).unwrap();
            let (mut phone, _) = phone(&format!("api-{name}"));
            let changes = Arc::new(Mutex::new(Vec::new()));
            let told = changes.clone();
            let uploads = temp_library(&format!("phone-{name}-uploads"), &[]);
            fs::create_dir_all(&uploads).unwrap();
            let shared = Arc::get_mut(&mut phone.shared).unwrap();
            shared.uploads = uploads;
            shared.changed = Box::new(move |change| {
                told.lock()
                    .unwrap()
                    .push(serde_json::to_value(change).unwrap());
            });
            let mut running = Running {
                phone,
                client: client(),
                base: String::new(),
                cookie: String::new(),
                electronic,
                commercial,
                changes,
            };
            running.choose(&running.electronic.clone(), &running.commercial.clone());
            running.base = format!("http://127.0.0.1:{}/api", port(&running.phone));
            running.cookie = pair_with(&running.phone, &running.client);
            running
        }

        /// The cookie of one more phone.
        pub(in super::super) fn another_phone(&self) -> String {
            pair_with(&self.phone, &self.client)
        }

        /// The changes the window was told of since the last call.
        pub(in super::super) fn told(&self) -> Vec<Value> {
            std::mem::take(&mut self.changes.lock().unwrap())
        }

        /// What the window does when a folder is chosen on the Mac.
        pub(in super::super) fn choose(&self, electronic: &Path, commercial: &Path) {
            self.configure(true, electronic, commercial);
        }

        /// Starts the server again after `turn_off`, at a new port.
        pub(in super::super) fn restart(&mut self) {
            self.choose(&self.electronic.clone(), &self.commercial.clone());
            self.base = format!("http://127.0.0.1:{}/api", port(&self.phone));
        }

        pub(in super::super) fn turn_off(&self) {
            self.configure(false, &self.electronic, &self.commercial);
        }

        // Always both folders: without one, the library in ~/Music would be opened.
        fn configure(&self, enabled: bool, electronic: &Path, commercial: &Path) {
            let roots = Roots {
                electronic: Some(text(electronic)),
                commercial: Some(text(commercial)),
            };
            tauri::async_runtime::block_on(self.phone.configure(enabled, roots)).unwrap();
        }

        pub(in super::super) fn get(&self, path: &str) -> reqwest::blocking::Response {
            self.client
                .get(format!("{}{path}", self.base))
                .header("cookie", &self.cookie)
                .send()
                .unwrap()
        }

        /// One request to `/api/call`: status and body.
        pub(in super::super) fn send(
            &self,
            cookie: &str,
            id: &str,
            command: &str,
            args: &Value,
        ) -> (u16, String) {
            let response = self
                .client
                .post(format!("{}/call", self.base))
                .header("cookie", cookie)
                .json(&json!({ "id": id, "command": command, "args": args }))
                .send()
                .unwrap();
            (response.status().as_u16(), response.text().unwrap())
        }

        /// Asks for the result of a call: status and body.
        pub(in super::super) fn ask(&self, cookie: &str, id: &str) -> (u16, String) {
            let response = self
                .client
                .get(format!("{}/call/{id}", self.base))
                .header("cookie", cookie)
                .send()
                .unwrap();
            (response.status().as_u16(), response.text().unwrap())
        }

        /// A call as the phone's page makes it, with its answer or why it failed.
        pub(in super::super) fn call(&self, command: &str, args: Value) -> Result<Value, String> {
            static NEXT: AtomicUsize = AtomicUsize::new(0);
            let id = format!("test-{}", NEXT.fetch_add(1, Ordering::Relaxed));
            let mut answer = self.send(&self.cookie, &id, command, &args);
            while answer.0 == 202 {
                std::thread::sleep(std::time::Duration::from_millis(20));
                answer = self.ask(&self.cookie, &id);
            }
            let real = [&self.electronic, &self.commercial].map(|root| text(root));
            for root in &real {
                assert!(!answer.1.contains(root), "{command}: {}", answer.1);
            }
            match answer.0 {
                200 => Ok(serde_json::from_str(&answer.1).unwrap()),
                422 => Err(answer.1),
                status => panic!("{command}: {status} {}", answer.1),
            }
        }

        pub(in super::super) fn list(&self, library: &str) -> Value {
            let args = json!({ "request": { "root": format!("/{library}") } });
            self.call("scan_library", args).unwrap()
        }

        pub(in super::super) fn audio(&self, path: &str) -> reqwest::blocking::Response {
            self.client
                .get(format!("{}/audio", self.base))
                .query(&[("path", path)])
                .header("cookie", &self.cookie)
                .send()
                .unwrap()
        }
    }

    pub(in super::super) fn paths(tracks: &Value) -> Vec<&str> {
        tracks
            .as_array()
            .unwrap()
            .iter()
            .map(|track| track["path"].as_str().unwrap())
            .collect()
    }

    #[test]
    fn each_library_lists_its_incoming_tracks_by_made_up_path() {
        let phone = Running::new(
            "list",
            &["00 New/b.mp3", "00 New/sub/a.mp3", "Techno/2020/x.mp3"],
            &["00 New/c.mp3", "Pop/y.mp3"],
        );
        let file = phone.electronic.join("00 New/b.mp3");
        write_tags(&file, TagType::Id3v2, "Artist", "Title");

        let list = phone.list("electronic");
        assert_eq!(
            paths(&list["tracks"]),
            ["/electronic/00 New/sub/a.mp3", "/electronic/00 New/b.mp3"]
        );
        assert_eq!(list["incoming_path"], json!("/electronic/00 New"));
        assert_eq!(list["genres"], json!(["Techno"]));
        assert_eq!(list["can_undo"], json!(false));
        assert_eq!(list["tracks"][1]["title"], json!("Title"));
        assert_eq!(list["tracks"][1]["artist"], json!("Artist"));
        assert_eq!(list["tracks"][1]["file_name"], json!("b.mp3"));

        let list = phone.list("commercial");
        assert_eq!(paths(&list["tracks"]), ["/commercial/00 New/c.mp3"]);
        assert_eq!(list["genres"], json!(["Pop"]));
    }

    #[test]
    fn an_answer_renews_the_cookie() {
        let phone = Running::new("renewed", &[], &[]);
        let response = phone
            .client
            .post(format!("{}/call", phone.base))
            .header("cookie", &phone.cookie)
            .json(&json!({ "id": "1", "command": "vinyl_tools" }))
            .send()
            .unwrap();
        let renewed = response.headers()["set-cookie"].to_str().unwrap();
        assert!(renewed.starts_with(&format!("{}; Max-Age=34560000", phone.cookie)));
        assert_eq!(response.headers()["content-type"], "application/json");
    }

    #[test]
    fn an_empty_incoming_folder_lists_nothing() {
        let phone = Running::new("empty", &[], &[]);
        assert_eq!(phone.list("electronic")["tracks"], json!([]));
        assert_eq!(phone.list("commercial")["tracks"], json!([]));
    }

    #[test]
    fn a_missing_folder_says_so_while_the_other_library_works() {
        let phone = Running::new("missing", &["00 New/a.mp3"], &[]);
        let list = |phone: &Running| {
            phone.call(
                "scan_library",
                json!({ "request": { "root": "/commercial" } }),
            )
        };
        let detect = |phone: &Running| {
            phone
                .call("detect_library_root", json!({ "library": "commercial" }))
                .unwrap()
        };
        fs::remove_dir_all(&phone.commercial).unwrap();
        assert_eq!(
            list(&phone).unwrap_err(),
            "The Commercial folder was not found. Connect its disk or choose the folder on the Mac."
        );
        assert_eq!(
            detect(&phone),
            json!({ "root": "/commercial", "incoming_dir_name": "00 New", "status": "missing" })
        );
        assert_eq!(
            paths(&phone.list("electronic")["tracks"]),
            ["/electronic/00 New/a.mp3"]
        );

        fs::create_dir(&phone.commercial).unwrap();
        assert_eq!(
            list(&phone).unwrap_err(),
            "Commercial has no incoming folder. Switch to Commercial on the Mac and create 00 New."
        );
        assert_eq!(detect(&phone)["status"], json!("no_incoming"));
    }

    #[test]
    fn a_folder_chosen_on_the_mac_is_used_from_the_next_request_on() {
        let phone = Running::new("chosen", &["00 New/a.mp3"], &[]);
        let other = temp_library("phone-chosen-other", &["00 New/z.mp3"]);
        phone.choose(&other, &phone.commercial);
        assert_eq!(
            paths(&phone.list("electronic")["tracks"]),
            ["/electronic/00 New/z.mp3"]
        );
        let status = phone.audio("/electronic/00 New/z.mp3").status();
        assert_eq!(status.as_u16(), 200);
    }

    #[test]
    fn a_file_outside_the_libraries_folders_is_neither_read_nor_changed() {
        let phone = Running::new(
            "outside",
            &["00 New/a.mp3", "Techno/2020/x.mp3", "root.mp3"],
            &[],
        );
        let incoming = phone.electronic.join("00 New");
        let sorted = phone.electronic.join("Techno/2020/x.mp3");
        symlink(&sorted, incoming.join("link.mp3")).unwrap();
        let before = fs::read(phone.electronic.join("root.mp3")).unwrap();
        let root = "/electronic";

        for path in [
            "/electronic/00 New/../Techno/2020/x.mp3",
            "/electronic/00 New/link.mp3",
            "/electronic/root.mp3",
            &text(&sorted),
        ] {
            let response = phone.audio(path);
            assert_eq!(response.status().as_u16(), 403, "{path}");
            assert_eq!(
                response.text().unwrap(),
                "This track is not in the library."
            );
            for (command, args) in [
                (
                    "set_track_rating",
                    json!({ "request": { "path": path, "stars": 3 } }),
                ),
                (
                    "sort_track",
                    json!({ "request": { "library": "electronic", "root": root, "path": path, "genre": "Techno", "year": "2021" } }),
                ),
                ("trash_track", json!({ "root": root, "path": path })),
                ("move_to_incoming", json!({ "root": root, "path": path })),
                (
                    "move_to_other_library",
                    json!({ "library": "electronic", "root": root, "path": path }),
                ),
                (
                    "resolve_duplicate",
                    json!({ "request": { "library": "electronic", "root": root, "paths": [path], "keep": path } }),
                ),
                ("track_waveform", json!({ "path": path })),
            ] {
                let message = phone.call(command, args).unwrap_err();
                // A duplicate that is no track of the library is just not one any more.
                let expected = if command == "resolve_duplicate" && path.ends_with("x.mp3") {
                    message.as_str()
                } else {
                    "This track is not in the library."
                };
                assert_eq!(message, expected, "{command} {path}");
            }
        }
        assert_eq!(fs::read(phone.electronic.join("root.mp3")).unwrap(), before);
        assert!(sorted.is_file() && incoming.join("a.mp3").is_file());
        assert!(!phone.electronic.join("_BACKUP_ORGANIZE").exists());
    }

    #[test]
    fn a_real_folder_as_the_library_is_refused() {
        let phone = Running::new("real-root", &["00 New/a.mp3"], &[]);
        for root in [&text(&phone.electronic), "/commercial/x", "/", ""] {
            assert_eq!(
                phone
                    .call("scan_library", json!({ "request": { "root": root } }))
                    .unwrap_err(),
                "This track is not in the library."
            );
        }
    }

    #[test]
    fn audio_is_served_whole_or_from_the_middle() {
        let phone = Running::new("audio", &["Techno/2020/x.mp3"], &[]);
        let bytes: Vec<u8> = (0..5000u32).map(|i| (i % 251) as u8).collect();
        let draft = phone.electronic.join("_VINYL/drafts/000001");
        fs::create_dir_all(&draft).unwrap();
        for (path, kind) in [
            ("00 New/a b.mp3", "audio/mpeg"),
            ("00 New/a.m4a", "audio/mp4"),
            ("00 New/a.wav", "audio/wav"),
            ("00 New/a.aiff", "audio/aiff"),
            ("00 New/a.flac", "audio/flac"),
            ("00 New/a.OGG", "audio/ogg"),
            ("Techno/2020/y.mp3", "audio/mpeg"),
            ("_VINYL/drafts/000001/snippet-1.mp3", "audio/mpeg"),
        ] {
            fs::write(phone.electronic.join(path), &bytes).unwrap();
            let response = phone.audio(&format!("/electronic/{path}"));
            assert_eq!(response.status().as_u16(), 200, "{path}");
            assert_eq!(response.headers()["content-type"], kind);
            assert_eq!(response.headers()["cache-control"], "no-store");
            assert_eq!(response.headers()["accept-ranges"], "bytes");
            assert_eq!(response.bytes().unwrap(), bytes);
        }

        let response = phone
            .client
            .get(format!(
                "{}/audio?path=/electronic/00%20New/a%20b.mp3",
                phone.base
            ))
            .header("cookie", &phone.cookie)
            .header("range", "bytes=2000-2999")
            .send()
            .unwrap();
        assert_eq!(response.status().as_u16(), 206);
        assert_eq!(response.headers()["content-range"], "bytes 2000-2999/5000");
        assert_eq!(response.headers()["content-type"], "audio/mpeg");
        assert_eq!(response.bytes().unwrap(), bytes[2000..3000]);
    }

    #[test]
    fn a_track_that_has_left_says_so() {
        let phone = Running::new("left", &[], &[]);
        let response = phone.audio("/electronic/00 New/gone.mp3");
        assert_eq!(response.status().as_u16(), 404);
        assert_eq!(response.text().unwrap(), "Source file no longer exists.");
    }

    #[test]
    fn a_long_download_outlasts_the_time_limit_for_requests() {
        let phone = Running::new("long", &[], &[]);
        let content = vec![7u8; 8 * 1024 * 1024];
        fs::write(phone.electronic.join("00 New/a.wav"), &content).unwrap();
        // A server with a short limit, in place of the one `Running` started.
        phone.turn_off();
        let mut phone = phone;
        phone.phone.limits.head = std::time::Duration::from_millis(200);
        phone.restart();

        let response = phone.get("/audio?path=/electronic/00%20New/a.wav");
        std::thread::sleep(std::time::Duration::from_millis(700));

        assert_eq!(response.bytes().unwrap().len(), content.len());
    }

    #[test]
    fn a_commercial_folder_overlapping_electronic_is_refused_without_naming_the_folders() {
        let phone = Running::new("overlap", &["00 New/a.mp3"], &[]);
        let inside = phone.electronic.join("Commercial");
        fs::create_dir_all(inside.join("00 New")).unwrap();
        phone.choose(&phone.electronic, &inside);
        let overlap = "/commercial overlaps with the Electronic library in /electronic. Choose a separate folder.";

        assert_eq!(
            phone
                .call(
                    "scan_library",
                    json!({ "request": { "root": "/commercial" } })
                )
                .unwrap_err(),
            overlap
        );
        assert_eq!(
            phone
                .call(
                    "check_library_root",
                    json!({ "library": "commercial", "root": "/commercial" })
                )
                .unwrap_err(),
            overlap
        );
        let response = phone.audio("/commercial/00 New/a.mp3");
        assert_eq!(response.status().as_u16(), 503);
        assert_eq!(response.text().unwrap(), overlap);
        phone.list("electronic");
    }
}
