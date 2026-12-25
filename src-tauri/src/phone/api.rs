//! What a phone reads: the incoming tracks and their audio, and the file a request names.

use super::{cookie, paired_token, Shared};
use crate::library::{
    check_library_root, detect_library_root, find_incoming_dir, is_supported_media, Library,
    RootStatus,
};
use crate::scan::{scan_library, ScanRequest};
use crate::tags::TrackInfo;
use axum::body::Body;
use axum::extract::{Path as Segment, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};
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

/// Files, tags and the file lock block. Work that has started runs to its end,
/// also when the phone has disconnected meanwhile.
pub(super) async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, Failure> + Send + 'static,
) -> Result<T, Failure> {
    spawn_blocking(work).await.map_err(failed)?
}

/// A library as the window has it, read anew for every request.
pub(super) struct Open {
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
            Ok(Open { root, incoming })
        }
    }
}

/// The only way a path from a phone becomes a file: an audio file in the incoming folder,
/// reached without `..` and not through a link that leads out of it.
pub(super) fn track_file(incoming: &Path, relative: &str) -> Result<PathBuf, Failure> {
    let outside = || {
        (
            StatusCode::FORBIDDEN,
            "This track is not in the incoming folder.".to_string(),
        )
    };
    let unreadable = |error: std::io::Error| match error.kind() {
        ErrorKind::NotFound => (StatusCode::NOT_FOUND, GONE.to_string()),
        _ => failed(error),
    };
    let relative = Path::new(relative);
    if relative.as_os_str().is_empty()
        || !relative
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
    {
        return Err(outside());
    }
    let file = incoming.join(relative);
    let resolved = fs::canonicalize(&file).map_err(unreadable)?;
    // The list has no links to files, so a request can't name one either.
    let listed = fs::symlink_metadata(&file).map_err(unreadable)?.is_file();
    if !listed
        || !resolved.starts_with(fs::canonicalize(incoming).map_err(unreadable)?)
        || !is_supported_media(&file)
    {
        return Err(outside());
    }
    Ok(file)
}

/// The path a phone names a track by.
pub(super) fn relative_to(incoming: &Path, path: &Path) -> Result<String, Failure> {
    let relative = path.strip_prefix(incoming).map_err(failed)?;
    Ok(relative.to_string_lossy().into_owned())
}

#[derive(Serialize)]
pub(super) struct TrackList {
    tracks: Vec<TrackInfo>,
    genres: Vec<String>,
    can_undo: bool,
}

fn read_list(shared: &Shared, library: Library) -> Result<TrackList, Failure> {
    let open = open_library(shared, library)?;
    let found = scan_library(ScanRequest {
        root: open.root.to_string_lossy().into_owned(),
    })
    .map_err(failed)?;
    let mut tracks = found.tracks;
    for track in &mut tracks {
        track.path = relative_to(&open.incoming, Path::new(&track.path))?;
        track.tags = Vec::new();
    }
    tracks.sort_by(|a, b| (&a.file_name, &a.path).cmp(&(&b.file_name, &b.path)));
    Ok(TrackList {
        tracks,
        genres: found.genres,
        can_undo: shared.can_undo(library, &open.root),
    })
}

pub(super) async fn list(
    State(shared): State<Arc<Shared>>,
    Segment(library): Segment<Library>,
    headers: HeaderMap,
) -> Response {
    // Renewed here, so a phone in use never runs out of its 400 days.
    let renewed =
        paired_token(&shared, &headers).map(|token| [(header::SET_COOKIE, cookie(token))]);
    let list = blocking(move || read_list(&shared, library)).await;
    (renewed, list.map(Json)).into_response()
}

#[derive(Deserialize)]
pub(super) struct TrackQuery {
    path: String,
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

pub(super) async fn audio(
    State(shared): State<Arc<Shared>>,
    Segment(library): Segment<Library>,
    Query(query): Query<TrackQuery>,
    request: Request,
) -> Result<Response, Failure> {
    let file = blocking(move || {
        let open = open_library(&shared, library)?;
        track_file(&open.incoming, &query.path)
    })
    .await?;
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
            Arc::get_mut(&mut phone.shared).unwrap().changed = Box::new(move |change| {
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
            let port = port(&running.phone);
            running.base = format!("http://127.0.0.1:{port}/api");
            let response = pair(&running.client, port, &new_code(&running.phone).unwrap());
            let cookie = response.headers()["set-cookie"].to_str().unwrap();
            running.cookie = cookie.split(';').next().unwrap().to_string();
            running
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

        pub(in super::super) fn post(&self, path: &str, body: Value) -> (u16, String) {
            let response = self
                .client
                .post(format!("{}{path}", self.base))
                .header("cookie", &self.cookie)
                .json(&body)
                .send()
                .unwrap();
            (response.status().as_u16(), response.text().unwrap())
        }

        pub(in super::super) fn list(&self, library: &str) -> Value {
            let response = self.get(&format!("/{library}"));
            assert_eq!(response.status().as_u16(), 200);
            response.json().unwrap()
        }

        pub(in super::super) fn audio(&self, path: &str) -> reqwest::blocking::Response {
            self.client
                .get(format!("{}/electronic/audio", self.base))
                .query(&[("path", path)])
                .header("cookie", &self.cookie)
                .send()
                .unwrap()
        }
    }

    fn paths(list: &Value) -> Vec<&str> {
        list["tracks"]
            .as_array()
            .unwrap()
            .iter()
            .map(|track| track["path"].as_str().unwrap())
            .collect()
    }

    #[test]
    fn each_library_lists_its_incoming_tracks_by_relative_path() {
        let phone = Running::new(
            "list",
            &["00 New/b.mp3", "00 New/sub/a.mp3", "Techno/2020/x.mp3"],
            &["00 New/c.mp3", "Pop/y.mp3"],
        );
        let file = phone.electronic.join("00 New/b.mp3");
        write_tags(&file, TagType::Id3v2, "Artist", "Title");

        let response = phone.get("/electronic");
        let renewed = response.headers()["set-cookie"].to_str().unwrap();
        assert!(renewed.starts_with(&format!("{}; Max-Age=34560000", phone.cookie)));
        let list: Value = response.json().unwrap();
        assert_eq!(paths(&list), ["sub/a.mp3", "b.mp3"]);
        assert_eq!(list["genres"], json!(["Techno"]));
        assert_eq!(list["can_undo"], json!(false));
        assert_eq!(list["tracks"][1]["title"], json!("Title"));
        assert_eq!(list["tracks"][1]["artist"], json!("Artist"));
        assert_eq!(list["tracks"][1]["file_name"], json!("b.mp3"));
        assert_eq!(list["tracks"][1]["tags"], json!([]));

        let list = phone.list("commercial");
        assert_eq!(paths(&list), ["c.mp3"]);
        assert_eq!(list["genres"], json!(["Pop"]));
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
        fs::remove_dir_all(&phone.commercial).unwrap();
        let response = phone.get("/commercial");
        assert_eq!(response.status().as_u16(), 503);
        assert_eq!(
            response.text().unwrap(),
            "The Commercial folder was not found. Connect its disk or choose the folder on the Mac."
        );
        assert_eq!(paths(&phone.list("electronic")), ["a.mp3"]);

        fs::create_dir(&phone.commercial).unwrap();
        let response = phone.get("/commercial");
        assert_eq!(response.status().as_u16(), 503);
        assert_eq!(
            response.text().unwrap(),
            "Commercial has no incoming folder. Switch to Commercial on the Mac and create 00 New."
        );
    }

    #[test]
    fn a_folder_chosen_on_the_mac_is_used_from_the_next_request_on() {
        let phone = Running::new("chosen", &["00 New/a.mp3"], &[]);
        let other = temp_library("phone-chosen-other", &["00 New/z.mp3"]);
        phone.choose(&other, &phone.commercial);
        assert_eq!(paths(&phone.list("electronic")), ["z.mp3"]);
        assert_eq!(phone.audio("z.mp3").status().as_u16(), 200);
    }

    #[test]
    fn only_audio_files_inside_the_incoming_folder_are_reached() {
        let phone = Running::new("outside", &["00 New/a.mp3", "Techno/2020/x.mp3"], &[]);
        let incoming = phone.electronic.join("00 New");
        let sorted = phone.electronic.join("Techno/2020/x.mp3");
        symlink(&sorted, incoming.join("link.mp3")).unwrap();
        symlink(
            phone.electronic.join("Techno"),
            incoming.join("folder link"),
        )
        .unwrap();
        symlink(incoming.join("a.mp3"), incoming.join("inner.mp3")).unwrap();
        fs::create_dir(incoming.join("dir.mp3")).unwrap();
        fs::write(incoming.join("notes.txt"), "text").unwrap();
        let before = fs::read(&sorted).unwrap();

        let absolute = text(&incoming.join("a.mp3"));
        for path in [
            "../Techno/2020/x.mp3",
            "../nothing.mp3",
            &text(&sorted),
            &absolute,
            "link.mp3",
            "folder link/2020/x.mp3",
            "inner.mp3",
            "dir.mp3",
            "notes.txt",
            "",
        ] {
            let response = phone.audio(path);
            assert_eq!(response.status().as_u16(), 403, "{path}");
            assert_eq!(
                response.text().unwrap(),
                "This track is not in the incoming folder."
            );
            for (route, body) in [
                ("rate", json!({ "path": path, "stars": 3 })),
                (
                    "move",
                    json!({ "path": path, "genre": "Techno", "year": "2021" }),
                ),
                ("trash", json!({ "path": path })),
            ] {
                let (status, message) = phone.post(&format!("/electronic/{route}"), body);
                assert_eq!(status, 403, "{route} {path}: {message}");
            }
        }
        assert_eq!(fs::read(&sorted).unwrap(), before);
        assert!(incoming.join("a.mp3").is_file() && incoming.join("notes.txt").is_file());
        assert!(!phone.electronic.join("_BACKUP_ORGANIZE").exists());
    }

    #[test]
    fn audio_is_served_whole_or_from_the_middle() {
        let phone = Running::new("audio", &[], &[]);
        let bytes: Vec<u8> = (0..5000u32).map(|i| (i % 251) as u8).collect();
        for (name, kind) in [
            ("a b.mp3", "audio/mpeg"),
            ("a.m4a", "audio/mp4"),
            ("a.wav", "audio/wav"),
            ("a.aiff", "audio/aiff"),
            ("a.flac", "audio/flac"),
            ("a.OGG", "audio/ogg"),
        ] {
            fs::write(phone.electronic.join("00 New").join(name), &bytes).unwrap();
            let response = phone.audio(name);
            assert_eq!(response.status().as_u16(), 200, "{name}");
            assert_eq!(response.headers()["content-type"], kind);
            assert_eq!(response.headers()["cache-control"], "no-store");
            assert_eq!(response.headers()["accept-ranges"], "bytes");
            assert_eq!(response.bytes().unwrap(), bytes);
        }

        let response = phone
            .client
            .get(format!("{}/electronic/audio?path=a%20b.mp3", phone.base))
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
        let response = phone.audio("gone.mp3");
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

        let response = phone.get("/electronic/audio?path=a.wav");
        std::thread::sleep(std::time::Duration::from_millis(700));

        assert_eq!(response.bytes().unwrap().len(), content.len());
    }

    #[test]
    fn a_commercial_folder_overlapping_electronic_is_refused() {
        let phone = Running::new("overlap", &["00 New/a.mp3"], &[]);
        let inside = phone.electronic.join("Commercial");
        fs::create_dir_all(inside.join("00 New")).unwrap();
        phone.choose(&phone.electronic, &inside);

        let response = phone.get("/commercial");

        assert_eq!(response.status().as_u16(), 503);
        assert_eq!(
            response.text().unwrap(),
            format!(
                "{} overlaps with the Electronic library in {}. Choose a separate folder.",
                text(&inside),
                text(&phone.electronic)
            )
        );
        assert_eq!(phone.get("/electronic").status().as_u16(), 200);
    }
}
