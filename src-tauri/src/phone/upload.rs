//! A file sent by a phone: received into a folder of its own in the temp directory, then added to the
//! incoming folder as "Add files…" does.

use super::api::{open_library, Open};
use super::calls::{respond, INVALID, TOO_MUCH};
use super::paths::Mask;
use super::results::{Done, Started, KEPT_FOR};
use super::{paired_token, Limits, Shared};
use crate::intake::files::add_file;
use crate::library::{is_supported_media, Library};
use crate::tags::track_info_from_path;
use axum::body::{Body, HttpBody};
use axum::extract::{Path as Segment, Query, Request, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::Value;
use std::fs;
use std::io::{self, Write};
use std::os::unix::fs::DirBuilderExt;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::async_runtime::{block_on, spawn, spawn_blocking};
use tokio::time::timeout;

/// Room for the number of a taken name within the 255 bytes of a file name.
const NAME_BYTES: usize = 200;
/// Every folder a file is received into starts so, followed by 32 random hex digits.
const TEMP_PREFIX: &str = "cratekeeper-upload-";
const INCOMPLETE: &str = "The file did not arrive complete. Send it again.";

#[derive(Deserialize)]
pub(super) struct Upload {
    /// Made by the phone, so it can ask what became of the file.
    id: String,
    name: String,
    /// What the phone is about to send, in bytes.
    size: u64,
}

fn check_name(name: &str) -> Result<(), &'static str> {
    if name.is_empty()
        || name.starts_with('.')
        || name.contains('/')
        || name.chars().any(char::is_control)
    {
        return Err("this file name can't be used");
    }
    if name.len() > NAME_BYTES {
        return Err("the file name is too long");
    }
    if !is_supported_media(Path::new(name)) {
        return Err("not an audio file");
    }
    Ok(())
}

/// What the user can do about a file that couldn't be written.
fn why(error: io::Error) -> String {
    // ENOSPC; `ErrorKind::StorageFull` is newer than the Rust version this builds with.
    if error.raw_os_error() == Some(28) {
        "The Mac's disk is full. Free some space and send the file again.".to_string()
    } else {
        format!("The Mac couldn't save the file: {error}")
    }
}

/// A new folder that only this user can open, under a name nobody can have prepared.
fn new_folder(base: &Path) -> Result<PathBuf, String> {
    let mut random = [0u8; 16];
    getrandom::fill(&mut random).map_err(|e| why(io::Error::other(e.to_string())))?;
    let digits: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
    let folder = base.join(format!("{TEMP_PREFIX}{digits}"));
    fs::DirBuilder::new()
        .mode(0o700)
        .create(&folder)
        .map_err(why)?;
    Ok(folder)
}

/// Removes what a quit or a crash left behind in `base`, and only folders of this kind.
pub(super) fn sweep(base: &Path) {
    let Ok(entries) = fs::read_dir(base) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let digits = name
            .to_str()
            .and_then(|name| name.strip_prefix(TEMP_PREFIX));
        let ours =
            digits.is_some_and(|d| d.len() == 32 && d.bytes().all(|byte| byte.is_ascii_hexdigit()));
        // A link is no folder here, so nothing behind one is touched.
        if ours && entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            if let Err(error) = fs::remove_dir_all(entry.path()) {
                log::error!("leftover upload: {error}");
            }
        }
    }
}

/// Writes exactly `size` bytes of the body to `file`, giving up after `idle` without any.
fn receive(mut body: Body, file: &Path, size: u64, idle: Duration) -> Result<(), String> {
    let mut out = fs::File::create_new(file).map_err(why)?;
    let mut received = 0;
    loop {
        let next = std::future::poll_fn(|cx| Pin::new(&mut body).poll_frame(cx));
        let frame = block_on(async { timeout(idle, next).await }).map_err(|_| INCOMPLETE)?;
        let Some(frame) = frame else { break };
        let Ok(data) = frame.map_err(|_| INCOMPLETE)?.into_data() else {
            continue;
        };
        received += data.len() as u64;
        if received > size {
            return Err(INCOMPLETE.to_string());
        }
        out.write_all(&data).map_err(why)?;
    }
    (received == size)
        .then_some(())
        .ok_or_else(|| INCOMPLETE.to_string())
}

/// Copies the received file into the incoming folder, under a number if the name is taken.
fn add(shared: &Shared, open: &Open, file: &Path) -> Result<Value, String> {
    let library = fs::canonicalize(&open.root).map_err(why)?;
    let target = add_file(file, &open.root, &library, &open.incoming)
        .map_err(why)?
        .ok_or("The Mac couldn't save the file.")?;
    shared.tell(open, None, Some(&target));
    serde_json::to_value(track_info_from_path(&target)).map_err(|e| e.to_string())
}

/// Blocks until the file is in the library or nothing of it is left.
fn take(
    shared: &Shared,
    token: &str,
    library: Library,
    upload: &Upload,
    body: Body,
    limits: Limits,
) -> Result<Value, String> {
    check_name(&upload.name)?;
    if upload.size > limits.upload {
        return Err("larger than 1 GB".to_string());
    }
    let _place = shared.uploading.try_acquire().map_err(|_| TOO_MUCH)?;
    let open = open_library(shared, library).map_err(|(_, message)| message)?;
    let folder = new_folder(&shared.uploads)?;
    let file = folder.join(&upload.name);
    let added = receive(body, &file, upload.size, limits.idle).and_then(|()| {
        // "Unpair all" may have come while the file was on its way.
        if !shared.pairing().is_paired(token) {
            return Err("Pair this phone again.".to_string());
        }
        add(shared, &open, &file)
    });
    if let Err(error) = fs::remove_dir_all(&folder) {
        log::error!("upload: {error}");
    }
    added
}

/// Only a content type that another website can't send without asking first, which is never granted.
fn is_a_file(headers: &HeaderMap) -> bool {
    headers
        .get(header::CONTENT_TYPE)
        .is_some_and(|kind| kind == "application/octet-stream")
}

pub(super) async fn upload(
    State((shared, limits)): State<(Arc<Shared>, Limits)>,
    Segment(library): Segment<Library>,
    Query(upload): Query<Upload>,
    request: Request,
) -> Response {
    let headers = request.headers().clone();
    let Some(token) = paired_token(&shared, &headers) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    if !is_a_file(&headers) {
        return StatusCode::UNSUPPORTED_MEDIA_TYPE.into_response();
    }
    if upload.id.is_empty() || upload.id.len() > 64 {
        return (StatusCode::BAD_REQUEST, INVALID).into_response();
    }
    let started = shared
        .calls
        .start(token, &upload.id, KEPT_FOR, Instant::now());
    let mut done = match started {
        Started::Full => return (StatusCode::TOO_MANY_REQUESTS, TOO_MUCH).into_response(),
        Started::Known(done) => done,
        Started::New(sender, done) => {
            let (shared, token) = (shared.clone(), token.to_string());
            // A task of its own: what became of the file is kept also when the phone has gone.
            spawn(async move {
                let answer = spawn_blocking(move || {
                    let mut mask = Mask::new(&shared);
                    let body = request.into_body();
                    let taken = take(&shared, &token, library, &upload, body, limits);
                    mask.join(Mask::new(&shared));
                    match taken {
                        Ok(mut value) => {
                            mask.value(&mut value);
                            Ok(value.to_string())
                        }
                        Err(message) => Err(mask.error(&message)),
                    }
                })
                .await
                .unwrap_or_else(|error| {
                    log::error!("phone upload: {error}");
                    Err("Something went wrong on the Mac.".to_string())
                });
                sender.send_replace(Some(Arc::new(Done {
                    at: Instant::now(),
                    answer,
                })));
            });
            done
        }
    };
    let _ = done.wait_for(Option::is_some).await;
    respond(&shared, &headers, &done)
}

#[cfg(test)]
mod tests {
    use super::super::api::tests::Running;
    use super::super::tests::port;
    use super::*;
    use crate::test_support::temp_library;
    use serde_json::json;
    use std::io::Read;
    use std::net::{Shutdown, TcpStream};
    use std::os::unix::fs::symlink;

    const LIBRARIES: [&str; 2] = ["electronic", "commercial"];

    fn phone(name: &str) -> Running {
        Running::new(&format!("upload-{name}"), &[], &[])
    }

    fn root<'a>(phone: &'a Running, library: &str) -> &'a Path {
        if library == "electronic" {
            &phone.electronic
        } else {
            &phone.commercial
        }
    }

    fn names(folder: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(folder)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    /// Nothing listed, no partial file and nothing received left over.
    fn nothing_left(phone: &Running) {
        for library in LIBRARIES {
            assert_eq!(names(&root(phone, library).join("00 New")), [""; 0]);
        }
        assert_eq!(names(&phone.phone.shared.uploads), [""; 0]);
    }

    /// One upload as the phone's page makes it: status and body.
    fn send(phone: &Running, library: &str, id: &str, name: &str, content: &[u8]) -> (u16, String) {
        let size = content.len().to_string();
        let response = phone
            .client
            .post(format!("{}/{library}/upload", phone.base))
            .query(&[("id", id), ("name", name), ("size", &size)])
            .header("cookie", &phone.cookie)
            .header("content-type", "application/octet-stream")
            .body(content.to_vec())
            .send()
            .unwrap();
        (response.status().as_u16(), response.text().unwrap())
    }

    /// The head of an upload and some of its body, on a connection the test holds.
    fn start(phone: &Running, id: &str, size: u64, framing: &str, body: &[u8]) -> TcpStream {
        start_in(phone, "electronic", id, size, framing, body)
    }

    fn start_in(
        phone: &Running,
        library: &str,
        id: &str,
        size: u64,
        framing: &str,
        body: &[u8],
    ) -> TcpStream {
        let mut open = TcpStream::connect(("127.0.0.1", port(&phone.phone))).unwrap();
        open.set_read_timeout(Some(Duration::from_secs(30)))
            .unwrap();
        let head = format!(
            "POST /api/{library}/upload?id={id}&name={id}.mp3&size={size} HTTP/1.1\r\nHost: m\r\n\
             Cookie: {}\r\nContent-Type: application/octet-stream\r\nConnection: close\r\n\
             {framing}\r\n\r\n",
            phone.cookie
        );
        open.write_all(head.as_bytes()).unwrap();
        open.write_all(body).unwrap();
        open
    }

    fn read(mut open: TcpStream) -> String {
        let mut answer = String::new();
        let _ = open.read_to_string(&mut answer);
        answer
    }

    /// The result of an upload, asked for as the phone does after a lost connection.
    fn asked(phone: &Running, id: &str) -> (u16, String) {
        for _ in 0..250 {
            let answer = phone.ask(&phone.cookie, id);
            if answer.0 != 202 && answer.0 != 404 {
                return answer;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        panic!("no result for {id}");
    }

    fn limited(name: &str, change: impl FnOnce(&mut Limits)) -> Running {
        let mut phone = phone(name);
        phone.turn_off();
        change(&mut phone.phone.limits);
        phone.restart();
        phone
    }

    #[test]
    fn a_sent_file_arrives_complete_in_the_incoming_folder_and_the_window_is_told() {
        let phone = phone("complete");
        let content = vec![7u8; 3_000_000];
        for library in LIBRARIES {
            let (status, body) = send(&phone, library, library, "My Track.mp3", &content);
            assert_eq!(status, 200, "{body}");
            let added: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(
                added["path"],
                json!(format!("/{library}/00 New/My Track.mp3"))
            );
            let file = root(&phone, library).join("00 New/My Track.mp3");
            assert_eq!(fs::read(&file).unwrap(), content);
            assert_eq!(
                names(&root(&phone, library).join("00 New")),
                ["My Track.mp3"]
            );
            let told = phone.told();
            assert_eq!(told.len(), 1, "{told:?}");
            assert_eq!(told[0]["arrived"]["path"], json!(file.to_string_lossy()));
            // Kept, so a phone that lost the connection learns that the file arrived.
            assert_eq!(phone.ask(&phone.cookie, library), (200, body));
        }
        assert_eq!(names(&phone.phone.shared.uploads), [""; 0]);
    }

    #[test]
    fn a_taken_name_is_numbered_and_an_id_sent_twice_adds_once() {
        let phone = phone("taken");
        for library in LIBRARIES {
            let incoming = root(&phone, library).join("00 New");
            fs::write(incoming.join("x.mp3"), "already there").unwrap();
            let id = format!("{library}-1");
            let first = send(&phone, library, &id, "x.mp3", b"new");
            assert_eq!(first.0, 200, "{}", first.1);
            assert_eq!(send(&phone, library, &id, "x.mp3", b"new"), first);
            assert_eq!(names(&incoming), ["x (1).mp3", "x.mp3"]);
            assert_eq!(fs::read(incoming.join("x.mp3")).unwrap(), b"already there");
            assert_eq!(fs::read(incoming.join("x (1).mp3")).unwrap(), b"new");
        }
    }

    #[test]
    fn a_cut_connection_leaves_nothing_and_says_so_when_asked() {
        let phone = phone("cut");
        for library in LIBRARIES {
            let framing = "Content-Length: 1000";
            let open = start_in(&phone, library, library, 1000, framing, &[1; 500]);
            open.shutdown(Shutdown::Both).unwrap();
            assert_eq!(asked(&phone, library), (422, INCOMPLETE.to_string()));
        }
        nothing_left(&phone);
    }

    #[test]
    fn a_body_shorter_or_longer_than_announced_leaves_nothing() {
        let phone = phone("length");
        let chunk = |length: usize| format!("{length:x}\r\n{}\r\n0\r\n\r\n", "a".repeat(length));
        for library in LIBRARIES {
            for (id, framing, body) in [
                ("short", "Content-Length: 50", "a".repeat(50)),
                ("ends-early", "Transfer-Encoding: chunked", chunk(50)),
                ("longer", "Content-Length: 150", "a".repeat(150)),
                ("goes-on", "Transfer-Encoding: chunked", chunk(150)),
            ] {
                let id = format!("{library}-{id}");
                let open = start_in(&phone, library, &id, 100, framing, body.as_bytes());
                let answer = read(open);
                assert!(answer.starts_with("HTTP/1.1 422"), "{id}: {answer}");
                assert!(answer.ends_with(INCOMPLETE), "{id}: {answer}");
            }
        }
        nothing_left(&phone);
    }

    #[test]
    fn a_file_over_the_limit_is_refused_by_its_announced_and_its_received_size() {
        let phone = limited("limit", |limits| limits.upload = 1000);
        for library in LIBRARIES {
            let answer = send(&phone, library, library, "x.wav", &[1; 1001]);
            assert_eq!(answer, (422, "larger than 1 GB".to_string()));
        }
        // Announced as allowed, then more is sent.
        let body = format!("7d0\r\n{}\r\n0\r\n\r\n", "a".repeat(2000));
        let open = start(
            &phone,
            "sly",
            1000,
            "Transfer-Encoding: chunked",
            body.as_bytes(),
        );
        assert!(read(open).starts_with("HTTP/1.1 422"));
        nothing_left(&phone);
        assert_eq!(
            send(&phone, "electronic", "fits", "y.wav", &[1; 1000]).0,
            200
        );
    }

    #[test]
    fn a_stalled_upload_is_given_up_and_frees_its_place() {
        let phone = limited("stalled", |limits| limits.idle = Duration::from_secs(3));
        let held: Vec<TcpStream> = ["one", "two"]
            .iter()
            .map(|id| start(&phone, id, 1000, "Content-Length: 1000", &[1; 10]))
            .collect();
        std::thread::sleep(Duration::from_millis(200));
        let third = send(&phone, "electronic", "three", "x.mp3", b"abc");
        assert_eq!(
            third,
            (422, "Too much at once. Try again in a moment.".to_string())
        );
        for open in held {
            assert!(read(open).ends_with(INCOMPLETE));
        }
        nothing_left(&phone);
        assert_eq!(send(&phone, "electronic", "four", "x.mp3", b"abc").0, 200);
    }

    #[test]
    fn only_a_plain_audio_file_name_is_taken() {
        let phone = phone("names");
        let long = format!("{}.mp3", "x".repeat(200));
        let unusable = "this file name can't be used";
        let mut number = 0;
        for library in LIBRARIES {
            for (name, reason) in [
                ("../x.mp3", unusable),
                ("a/b.mp3", unusable),
                ("/tmp/x.mp3", unusable),
                ("..", unusable),
                (".hidden.mp3", unusable),
                ("a\nb.mp3", unusable),
                ("a\0b.mp3", unusable),
                ("", unusable),
                (long.as_str(), "the file name is too long"),
                ("x.zip", "not an audio file"),
                ("mp3", "not an audio file"),
            ] {
                number += 1;
                let answer = send(&phone, library, &number.to_string(), name, b"abc");
                assert_eq!(answer, (422, reason.to_string()), "{name:?}");
            }
        }
        nothing_left(&phone);
        assert!(!phone.electronic.join("x.mp3").exists());
        assert_eq!(
            send(&phone, "electronic", "dots", "Wait...mp3", b"abc").0,
            200
        );
    }

    #[test]
    fn nothing_is_written_without_a_cookie_or_as_another_website_would_send_it() {
        let phone = phone("refused");
        for (cookie, kind, status) in [
            ("", Some("application/octet-stream"), 401),
            ("cratekeeper=wrong", Some("application/octet-stream"), 401),
            (phone.cookie.as_str(), Some("text/plain"), 415),
            (phone.cookie.as_str(), None, 415),
        ] {
            let mut request = phone
                .client
                .post(format!("{}/electronic/upload", phone.base))
                .query(&[("id", "1"), ("name", "x.mp3"), ("size", "3")])
                .header("cookie", cookie)
                .body("abc");
            if let Some(kind) = kind {
                request = request.header("content-type", kind);
            }
            assert_eq!(
                request.send().unwrap().status().as_u16(),
                status,
                "{kind:?}"
            );
        }
        nothing_left(&phone);
    }

    #[test]
    fn a_file_still_on_its_way_at_unpair_all_is_not_added() {
        let phone = phone("unpaired");
        let mut open = start(&phone, "late", 100, "Content-Length: 100", &[1; 50]);
        std::thread::sleep(Duration::from_millis(200));
        tauri::async_runtime::block_on(phone.phone.unpair_all()).unwrap();
        open.write_all(&[1; 50]).unwrap();
        assert!(read(open).starts_with("HTTP/1.1 401"));
        nothing_left(&phone);
    }

    #[test]
    fn only_its_own_leftovers_are_removed() {
        let base = temp_library("upload-sweep", &[]);
        let digits = "0123456789abcdef0123456789abcdef";
        let left = base.join(format!("{TEMP_PREFIX}{digits}"));
        fs::create_dir_all(&left).unwrap();
        fs::write(left.join("half.mp3"), "half").unwrap();
        let others = [
            "cratekeeper-download-1".to_string(),
            format!("{TEMP_PREFIX}mine"),
        ];
        for other in &others {
            fs::create_dir(base.join(other)).unwrap();
        }
        // A link under such a name leads elsewhere.
        let link = format!("{TEMP_PREFIX}{}", "f".repeat(32));
        symlink(base.join(&others[0]), base.join(&link)).unwrap();
        fs::write(base.join(&others[0]).join("keep"), "kept").unwrap();

        sweep(&base);

        assert!(!left.exists());
        assert!(base.join(&others[0]).join("keep").exists());
        assert_eq!(names(&base), [others[0].clone(), link, others[1].clone()]);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_full_disk_is_said_in_words_the_user_can_act_on() {
        assert_eq!(
            why(io::Error::from_raw_os_error(28)),
            "The Mac's disk is full. Free some space and send the file again."
        );
    }

    #[test]
    fn a_file_sent_while_too_much_runs_is_told_to_try_again() {
        let phone = phone("full");
        let token = phone.cookie.split('=').nth(1).unwrap();
        let held: Vec<_> = (0..16)
            .map(|call| {
                let calls = &phone.phone.shared.calls;
                calls.start(token, &call.to_string(), KEPT_FOR, Instant::now())
            })
            .collect();

        assert_eq!(
            send(&phone, "electronic", "seventeenth", "x.mp3", b"abc"),
            (429, "Too much at once. Try again in a moment.".to_string())
        );
        drop(held);
        nothing_left(&phone);
    }
}
