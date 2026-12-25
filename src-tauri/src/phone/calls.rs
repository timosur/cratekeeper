//! What a phone may ask for: a list of calls, named and shaped like the window's commands.
//! Paths in them are the made-up ones; anything not listed here is refused.

use super::api::{open_library, refused, Failure, Open, GONE};
use super::changes::change;
use super::paths::{self, Mask, Place};
use super::results::{Done, Pending, Started, KEPT_FOR, READS_KEPT_FOR};
use super::undo::{self, Change};
use super::{cookie, paired_token, vinyl, Shared};
use crate::intake::{
    bandcamp::{bandcamp_price, bandcamp_search},
    spotify::load_playlist,
    vinyl_offers::{vinyl_candidates, vinyl_offer, vinyl_price},
};
use crate::library::{
    check_library_root, create_genre, detect_library_root, discover_genres, GenreRequest, Library,
};
use crate::moves::{
    move_across_locked, move_to_incoming_locked, resolve_locked, sort_locked, trash_locked,
    ConflictDecision, MoveResult, ResolveRequest, SortRequest,
};
use crate::playlists::{playlists_load, playlists_save, Playlist};
use crate::release_year::{release_matches, ReleaseLookupRequest};
use crate::scan::{
    find_duplicates, find_unrated, library_mp3s, scan_library, ScanRequest, SortedRequest,
};
use crate::sets::list_sets;
use crate::tags::{file_stars, save_rating, track_cover, RatingRequest, TrackInfo};
use crate::vinyl::{
    discogs::{vinyl_has_token, vinyl_search},
    drafts::vinyl_list_drafts,
    recording::{phone_recordings, vinyl_audio_inputs},
    tools::vinyl_tools,
};
use crate::waveform::overview;
use axum::extract::{Path as Segment, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::async_runtime::{spawn, spawn_blocking};
use tokio::time::timeout;

pub(super) const NOT_ALLOWED: &str = "This can't be done from the phone.";
pub(super) const INVALID: &str = "Invalid request.";
pub(super) const TOO_MUCH: &str = "Too much at once. Try again in a moment.";

/// `{ "request": … }`, as most commands take their arguments.
#[derive(Deserialize)]
struct Request<T> {
    request: T,
}

/// For calls without arguments, so that they too are parsed before they run.
#[derive(Deserialize)]
struct NoArgs {}

#[derive(Deserialize)]
struct RootArgs {
    root: String,
}

#[derive(Deserialize)]
struct LibraryArgs {
    library: Library,
}

#[derive(Deserialize)]
struct SortedArgs {
    library: Library,
    root: String,
}

#[derive(Deserialize)]
struct PathArgs {
    path: String,
}

#[derive(Deserialize)]
struct TrackArgs {
    root: String,
    path: String,
}

#[derive(Deserialize)]
struct OtherArgs {
    library: Library,
    root: String,
    path: String,
}

#[derive(Deserialize)]
struct RateArgs {
    path: String,
    stars: u8,
}

#[derive(Deserialize)]
struct SortArgs {
    library: Library,
    root: String,
    path: String,
    genre: String,
    #[serde(default)]
    year: String,
    on_conflict: Option<String>,
}

#[derive(Deserialize)]
struct GenreArgs {
    root: String,
    genre: String,
}

#[derive(Deserialize)]
struct ResolveArgs {
    library: Library,
    root: String,
    paths: Vec<String>,
    keep: String,
    target_genre: Option<String>,
}

#[derive(Deserialize)]
struct LinkArgs {
    link: String,
}

#[derive(Deserialize)]
struct QueryArgs {
    query: String,
}

#[derive(Deserialize)]
struct UrlArgs {
    url: String,
}

#[derive(Deserialize)]
struct ReleaseArgs {
    id: u64,
}

#[derive(Deserialize)]
struct VideoArgs {
    artist: String,
    title: String,
}

pub(super) fn parse<T: DeserializeOwned>(args: Value) -> Result<T, Failure> {
    serde_json::from_value(args).map_err(|_| refused(INVALID))
}

fn request<T: DeserializeOwned>(args: Value) -> Result<T, Failure> {
    parse::<Request<T>>(args).map(|args| args.request)
}

pub(super) fn answer(value: impl Serialize) -> Result<Value, Failure> {
    serde_json::to_value(value).map_err(super::api::failed)
}

pub(super) fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// The library a phone names by its folder.
pub(super) fn open_at(shared: &Shared, root: &str) -> Result<Open, Failure> {
    let library = paths::library_of(root)?;
    open_as(shared, library, root)
}

fn open_as(shared: &Shared, library: Library, root: &str) -> Result<Open, Failure> {
    if root != paths::virtual_root(library) {
        return Err(refused(paths::OUTSIDE));
    }
    open_library(shared, library)
}

/// The library and real file behind a path, for a change that holds the lock.
fn change_file<T>(
    shared: &Shared,
    library: Library,
    path: &str,
    places: &[Place],
    work: impl FnOnce(&Open, PathBuf) -> Result<T, Failure>,
) -> Result<T, Failure> {
    change(shared, library, |open| {
        work(open, paths::file(open, path, places)?)
    })
}

fn detect(shared: &Shared, library: Library) -> Result<Value, Failure> {
    let found = detect_library_root(library, shared.roots().get(library)).map_err(refused)?;
    let mut found = answer(found)?;
    found["root"] = json!(paths::virtual_root(library));
    Ok(found)
}

fn scan(shared: &Shared, root: &str) -> Result<Value, Failure> {
    let open = open_at(shared, root)?;
    let mut found = scan_library(ScanRequest {
        root: text(&open.root),
    })
    .map_err(refused)?;
    found
        .tracks
        .sort_by(|a, b| (&a.file_name, &a.path).cmp(&(&b.file_name, &b.path)));
    let mut found = answer(found)?;
    found["can_undo"] = json!(shared.can_undo(open.library, &open.root));
    Ok(found)
}

/// Every MP3 a phone can do something with: the incoming and the sorted ones.
fn all_tracks(shared: &Shared, root: &str) -> Result<Value, Failure> {
    let open = open_at(shared, root)?;
    let genres = discover_genres(&open.root).map_err(refused)?;
    let mut tracks = library_mp3s(ScanRequest {
        root: text(&open.root),
    });
    tracks.retain(|entry| {
        let below = Path::new(&entry.track.path).strip_prefix(&open.root);
        let first = below.ok().and_then(|path| path.components().next());
        first.is_some_and(|first| {
            open.root.join(first) == open.incoming
                || genres.iter().any(|genre| first.as_os_str() == &**genre)
        })
    });
    answer(tracks)
}

fn sets(shared: &Shared, root: &str) -> Result<Value, Failure> {
    let open = open_at(shared, root)?;
    // Commercial has none: its `01 Sets`, if there is one, is out of a phone's reach.
    if open.library != Library::Electronic {
        return Err(refused(paths::OUTSIDE));
    }
    answer(list_sets(text(&open.root)).map_err(refused)?)
}

/// The sorted lists, without the tags their screens don't show.
fn sorted_lists(shared: &Shared, command: &str, args: Value) -> Result<Value, Failure> {
    let args: SortedArgs = request(args)?;
    let open = open_as(shared, args.library, &args.root)?;
    let sorted = SortedRequest {
        library: args.library,
        root: text(&open.root),
    };
    if command == "find_unrated" {
        let mut unrated = find_unrated(sorted).map_err(refused)?;
        unrated.iter_mut().for_each(|copy| copy.track.tags.clear());
        return answer(unrated);
    }
    let mut groups = find_duplicates(sorted).map_err(refused)?;
    let copies = groups.iter_mut().flatten();
    copies.for_each(|copy| copy.track.tags.clear());
    answer(groups)
}

fn waveform(shared: &Shared, path: &str) -> Result<Value, Failure> {
    let open = open_library(shared, paths::library_of(path)?)?;
    let places = [Place::Incoming, Place::Genre, Place::Draft, Place::Set];
    let file = paths::file(&open, path, &places)?;
    answer(overview(&file).map_err(refused)?)
}

fn cover(shared: &Shared, path: &str) -> Result<Value, Failure> {
    let open = open_library(shared, paths::library_of(path)?)?;
    let file = paths::file(&open, path, &[Place::Incoming, Place::Genre, Place::Set])?;
    answer(track_cover(text(&file)).map_err(refused)?)
}

#[derive(Deserialize)]
struct SaveArgs {
    root: String,
    revision: u64,
    playlists: Vec<Playlist>,
}

fn read(shared: &Shared, command: &str, args: Value) -> Result<Value, Failure> {
    match command {
        "detect_library_root" => detect(shared, parse::<LibraryArgs>(args)?.library),
        "check_library_root" => {
            let args: SortedArgs = parse(args)?;
            let open = open_as(shared, args.library, &args.root)?;
            let other = shared.roots().get(args.library.other());
            check_library_root(args.library, text(&open.root), other).map_err(refused)?;
            Ok(Value::Null)
        }
        "scan_library" => scan(shared, &request::<RootArgs>(args)?.root),
        "library_mp3s" => all_tracks(shared, &request::<RootArgs>(args)?.root),
        "find_unrated" | "find_duplicates" => sorted_lists(shared, command, args),
        "list_sets" => sets(shared, &parse::<RootArgs>(args)?.root),
        "track_waveform" => waveform(shared, &parse::<PathArgs>(args)?.path),
        "track_cover" => cover(shared, &parse::<PathArgs>(args)?.path),
        "playlists_load" => {
            let open = open_at(shared, &parse::<RootArgs>(args)?.root)?;
            answer(playlists_load(text(&open.root)).map_err(refused)?)
        }
        _ => Err(refused(NOT_ALLOWED)),
    }
}

fn rate(shared: &Shared, args: RateArgs) -> Result<Value, Failure> {
    let library = paths::library_of(&args.path)?;
    let places = [Place::Incoming, Place::Genre, Place::Set];
    change_file(shared, library, &args.path, &places, |open, file| {
        let before = file_stars(&file);
        let stars = save_rating(RatingRequest {
            path: text(&file),
            stars: args.stars,
        })
        .map_err(refused)?;
        shared.remember(open, &file, Change::Rated(before));
        shared.tell(open, None, Some(&file));
        answer(stars)
    })
}

/// Keeps the undo step of a move and tells the window; nothing for a result that moved nothing.
fn moved(shared: &Shared, open: &Open, file: &Path, result: MoveResult) -> Result<Value, Failure> {
    if let Some(to) = result.moved_to.as_deref().map(Path::new) {
        shared.remember(open, file, Change::Moved(to.to_path_buf()));
        shared.tell(open, Some(file), Some(to));
    }
    answer(result)
}

fn sort(shared: &Shared, args: SortArgs) -> Result<Value, Failure> {
    let on_conflict = match args.on_conflict.as_deref() {
        None => None,
        Some("rename") => Some(ConflictDecision::Rename),
        Some("overwrite") => return Err(refused("A phone can't overwrite a file.")),
        Some(_) => return Err(refused(INVALID)),
    };
    if args.root != paths::virtual_root(args.library) {
        return Err(refused(paths::OUTSIDE));
    }
    let places = [Place::Incoming];
    change_file(shared, args.library, &args.path, &places, |open, file| {
        let result = sort_locked(SortRequest {
            library: open.library,
            root: text(&open.root),
            path: text(&file),
            genre: args.genre,
            year: args.year,
            on_conflict,
        })
        .map_err(refused)?;
        moved(shared, open, &file, result)
    })
}

fn trash(shared: &Shared, args: TrackArgs) -> Result<Value, Failure> {
    let library = paths::library_of(&args.root)?;
    let places = [Place::Incoming, Place::Genre];
    change_file(shared, library, &args.path, &places, |open, file| {
        let target = trash_locked(&open.root, &file).map_err(refused)?;
        let result = MoveResult {
            status: "moved".to_string(),
            moved_to: Some(text(&target)),
        };
        moved(shared, open, &file, result)
    })
}

fn back_to_sorting(shared: &Shared, args: TrackArgs) -> Result<Value, Failure> {
    let library = paths::library_of(&args.root)?;
    let places = [Place::Genre];
    change_file(shared, library, &args.path, &places, |open, file| {
        let result = move_to_incoming_locked(text(&open.root), text(&file)).map_err(refused)?;
        moved(shared, open, &file, result)
    })
}

fn to_other_library(shared: &Shared, args: OtherArgs) -> Result<Value, Failure> {
    if args.root != paths::virtual_root(args.library) {
        return Err(refused(paths::OUTSIDE));
    }
    let places = [Place::Incoming];
    change_file(shared, args.library, &args.path, &places, |open, file| {
        let other = open.library.other();
        let result = move_across_locked(
            open.library,
            text(&open.root),
            shared.roots().get(other),
            text(&file),
        )
        .map_err(refused)?;
        if let Some(to) = result.moved_to.as_deref().map(Path::new) {
            shared.remember(open, &file, Change::Moved(to.to_path_buf()));
            shared.tell(open, Some(&file), None);
            if let Ok(other) = open_library(shared, other) {
                shared.tell(&other, None, Some(to));
            }
        }
        answer(result)
    })
}

fn new_genre(shared: &Shared, args: GenreArgs) -> Result<Value, Failure> {
    change(shared, paths::library_of(&args.root)?, |open| {
        if args.root != paths::virtual_root(open.library) {
            return Err(refused(paths::OUTSIDE));
        }
        let made = create_genre(GenreRequest {
            root: text(&open.root),
            genre: args.genre,
        })
        .map_err(refused)?;
        shared.tell_sorted(open.library);
        answer(made)
    })
}

fn resolve(shared: &Shared, args: ResolveArgs) -> Result<Value, Failure> {
    if args.root != paths::virtual_root(args.library) {
        return Err(refused(paths::OUTSIDE));
    }
    change(shared, args.library, |open| {
        // Only compared with what the duplicate check finds, so a copy that has left is no error here.
        let real = |path: &str| {
            paths::real_path(open, path, &[Place::Genre])
                .map(|path| text(&path))
                // Its whole genre folder has left.
                .map_err(|error| match error.1.as_str() {
                    GONE => refused("Duplicates have changed. Check the list and try again."),
                    _ => error,
                })
        };
        let resolved = resolve_locked(ResolveRequest {
            library: open.library,
            root: text(&open.root),
            paths: args
                .paths
                .iter()
                .map(|path| real(path))
                .collect::<Result<_, _>>()?,
            keep: real(&args.keep)?,
            target_genre: args.target_genre,
        })
        .map_err(refused)?;
        for step in &resolved.moves {
            let change = Change::Moved(step.from_path.clone().into());
            shared.remember(open, Path::new(&step.to_path), change);
        }
        if !resolved.moves.is_empty() {
            shared.tell_sorted(open.library);
        }
        answer(resolved)
    })
}

fn change_files(shared: &Shared, command: &str, args: Value) -> Result<Value, Failure> {
    match command {
        "set_track_rating" => rate(shared, request(args)?),
        "sort_track" => sort(shared, request(args)?),
        "trash_track" => trash(shared, parse(args)?),
        "move_to_incoming" => back_to_sorting(shared, parse(args)?),
        "move_to_other_library" => to_other_library(shared, parse(args)?),
        "create_genre" => new_genre(shared, request(args)?),
        "resolve_duplicate" => resolve(shared, request(args)?),
        "undo" => {
            let library = parse::<LibraryArgs>(args)?.library;
            let path = change(shared, library, |open| undo::undo(shared, open))?;
            Ok(json!({ "path": path }))
        }
        _ => Err(refused(NOT_ALLOWED)),
    }
}

/// What changes no music file: lookups on the Mac and on the services it asks, and the playlists.
fn look_up(shared: &Shared, command: &str, args: Value) -> Result<Value, Failure> {
    match command {
        "playlists_save" => {
            let args: SaveArgs = parse(args)?;
            let open = open_at(shared, &args.root)?;
            let saved = playlists_save(text(&open.root), args.revision, args.playlists);
            answer(saved.map_err(refused)?)
        }
        "lookup_release_year" => {
            let lookup: ReleaseLookupRequest = request(args)?;
            answer(release_matches(lookup, &|_| {}).map_err(refused)?)
        }
        "load_playlist" => answer(load_playlist(parse::<LinkArgs>(args)?.link).map_err(refused)?),
        "bandcamp_search" => {
            answer(bandcamp_search(parse::<QueryArgs>(args)?.query).map_err(refused)?)
        }
        "bandcamp_price" => answer(bandcamp_price(parse::<UrlArgs>(args)?.url).map_err(refused)?),
        "vinyl_candidates" => {
            let args: VideoArgs = parse(args)?;
            answer(vinyl_candidates(args.artist, args.title).map_err(refused)?)
        }
        "vinyl_offer" => answer(vinyl_offer(parse::<ReleaseArgs>(args)?.id).map_err(refused)?),
        "vinyl_price" => answer(vinyl_price(parse::<ReleaseArgs>(args)?.id).map_err(refused)?),
            let args: VideoArgs = parse(args)?;
        }
        "vinyl_search" => answer(vinyl_search(parse::<QueryArgs>(args)?.query).map_err(refused)?),
        "vinyl_list_drafts" => {
            let open = open_at(shared, &parse::<RootArgs>(args)?.root)?;
            answer(vinyl_list_drafts(text(&open.root)).map_err(refused)?)
        }
        "vinyl_tools" => parse::<NoArgs>(args).and_then(|_| answer(vinyl_tools())),
        "vinyl_has_token" => parse::<NoArgs>(args).and_then(|_| answer(vinyl_has_token())),
        "vinyl_audio_inputs" => {
            parse::<NoArgs>(args)?;
            answer(vinyl_audio_inputs().map_err(refused)?)
        }
        "vinyl_record_state" => parse::<NoArgs>(args).and_then(|_| {
            vinyl::end_strays(shared);
            answer(phone_recordings())
        }),
        _ => Err(refused(NOT_ALLOWED)),
    }
}

/// Calls that change nothing. A new command counts as a change until it is listed here.
fn reads_only(command: &str) -> bool {
    matches!(
        command,
        "detect_library_root"
            | "check_library_root"
            | "scan_library"
            | "library_mp3s"
            | "find_unrated"
            | "find_duplicates"
            | "list_sets"
            | "track_waveform"
            | "track_cover"
            | "playlists_load"
            | "lookup_release_year"
            | "load_playlist"
            | "bandcamp_search"
            | "bandcamp_price"
            | "vinyl_candidates"
            | "vinyl_offer"
            | "vinyl_price"
            | "vinyl_search"
            | "vinyl_list_drafts"
            | "vinyl_tools"
            | "vinyl_has_token"
            | "vinyl_audio_inputs"
            | "vinyl_record_state"
    )
}

/// How long an answer is kept for a phone that lost the connection.
fn kept_for(command: &str) -> Duration {
    match command {
        // Asked twice a second while recording: kept, it would push out the answers of changes.
        "vinyl_record_state" => Duration::ZERO,
        _ if reads_only(command) => READS_KEPT_FOR,
        _ => KEPT_FOR,
    }
}

/// Runs one call. Blocks; the answer and the error name no real folder.
fn run(shared: &Shared, command: &str, args: Value) -> Result<Value, String> {
    let mut mask = Mask::new(shared);
    let result = match command {
        "detect_library_root"
        | "check_library_root"
        | "scan_library"
        | "library_mp3s"
        | "find_unrated"
        | "find_duplicates"
        | "list_sets"
        | "track_waveform"
        | "track_cover"
        | "playlists_load" => read(shared, command, args),
        "set_track_rating"
        | "sort_track"
        | "trash_track"
        | "move_to_incoming"
        | "move_to_other_library"
        | "create_genre"
        | "resolve_duplicate"
        | "undo" => change_files(shared, command, args),
        | "vinyl_cut" | "vinyl_record_start" | "vinyl_record_stop" | "vinyl_finish" => {
            vinyl::change(shared, command, args)
        }
        _ => look_up(shared, command, args),
    };
    mask.join(Mask::new(shared));
    match result {
        Ok(mut value) => {
            mask.value(&mut value);
            Ok(value)
        }
        Err((_, message)) => Err(mask.error(&message)),
    }
}

#[derive(Deserialize)]
pub(super) struct CallRequest {
    /// Made by the phone, so it can ask again for the same call.
    id: String,
    command: String,
    #[serde(default)]
    args: Value,
}

/// 202 while the call runs, else its answer, or 422 with why it failed.
pub(super) fn respond(shared: &Shared, headers: &HeaderMap, done: &Pending) -> Response {
    // Looked up now: the phones may have been unpaired while the call ran.
    let Some(token) = paired_token(shared, headers) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    // Renewed here, so a phone in use never runs out of its 400 days.
    let renewed = [(header::SET_COOKIE, cookie(token))];
    match done.borrow().as_deref().map(|done| &done.answer) {
        None => (StatusCode::ACCEPTED, renewed).into_response(),
        Some(Ok(json)) => {
            let kind = [(header::CONTENT_TYPE, "application/json")];
            (renewed, kind, json.clone()).into_response()
        }
        Some(Err(message)) => {
            (StatusCode::UNPROCESSABLE_ENTITY, renewed, message.clone()).into_response()
        }
    }
}

pub(super) async fn call(
    State((shared, wait)): State<(Arc<Shared>, Duration)>,
    headers: HeaderMap,
    Json(request): Json<CallRequest>,
) -> Response {
    let Some(token) = paired_token(&shared, &headers) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let id_fits = !request.id.is_empty() && request.id.len() <= 64;
    if !id_fits {
        return (StatusCode::BAD_REQUEST, INVALID).into_response();
    }
    let keep = kept_for(&request.command);
    let mut done = match shared.calls.start(token, &request.id, keep, Instant::now()) {
        Started::Full => return (StatusCode::TOO_MANY_REQUESTS, TOO_MUCH).into_response(),
        Started::Known(done) => done,
        Started::New(sender, done) => {
            let shared = shared.clone();
            let args = match request.args {
                Value::Null => json!({}),
                args => args,
            };
            // A task of its own: the call runs to its end also when the phone has gone.
            spawn(async move {
                let answer = spawn_blocking(move || {
                    run(&shared, &request.command, args).map(|value| value.to_string())
                })
                .await
                .unwrap_or_else(|error| {
                    log::error!("phone call: {error}");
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
    // Still running after the wait is what 202 says.
    let _ = timeout(wait, done.wait_for(Option::is_some)).await;
    respond(&shared, &headers, &done)
}

/// What a phone asks for after a 202 or a lost connection; 404 means "not known".
pub(super) async fn result(
    State(shared): State<Arc<Shared>>,
    Segment(id): Segment<String>,
    headers: HeaderMap,
) -> Response {
    let Some(token) = paired_token(&shared, &headers) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    match shared.calls.find(token, &id, Instant::now()) {
        Some(done) => respond(&shared, &headers, &done),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::super::api::tests::{paths, Running};
    use super::super::changes::tests::{
        new, on_track, rate, rate_at, rated_mp3, refused, sort, sort_with, trash, undo,
    };
    use super::*;
    use crate::moves::lock_files;
    use crate::tags::{file_stars, track_info_from_path, TrackInfo};
    use crate::test_support::{temp_library, text, write_tagged_mp3};
    use std::fs;
    use std::os::unix::fs::{symlink, PermissionsExt};

    /// Each library with a genre folder for a sorted track in it.
    const BOTH: [(&str, &str, &str); 2] = [
        ("electronic", "Techno", "Techno/2021"),
        ("commercial", "Pop", "Pop"),
    ];

    fn library(name: &str) -> Running {
        Running::new(name, &["Techno/2020/y.mp3"], &["Pop/y.mp3"])
    }

    fn root<'a>(phone: &'a Running, library: &str) -> &'a Path {
        if library == "electronic" {
            &phone.electronic
        } else {
            &phone.commercial
        }
    }

    fn sorted(library: &str) -> Value {
        json!({ "request": { "library": library, "root": format!("/{library}") } })
    }

    #[test]
    fn sorting_moves_the_track_and_refuses_what_it_must() {
        for (name, genre, folder) in BOTH {
            let phone = library(&format!("sort-{name}"));
            let root = root(&phone, name);
            rated_mp3(root, "a.mp3", 3);
            fs::write(root.join("00 New/b.wav"), "audio").unwrap();
            rated_mp3(root, "c.mp3", 0);

            assert_eq!(
                sort(&phone, name, "a.mp3", "Nope", "2021"),
                refused("This genre no longer exists.")
            );
            assert_eq!(
                sort(&phone, name, "a.mp3", "../Other", "2021"),
                refused("This genre no longer exists.")
            );
            assert_eq!(
                sort(&phone, name, "c.mp3", genre, "2021"),
                refused("Rate the track first.")
            );
            assert_eq!(
                sort(&phone, name, "gone.mp3", genre, "2021"),
                refused("Source file no longer exists.")
            );
            assert_eq!(
                sort_with(&phone, name, "a.mp3", genre, "2021", Some("overwrite")),
                refused("A phone can't overwrite a file.")
            );
            assert!(root.join("00 New/a.mp3").is_file() && !root.join("Nope").exists());

            let moved = sort(&phone, name, "a.mp3", genre, "2021").unwrap();
            assert_eq!(
                moved,
                json!({ "status": "moved", "moved_to": format!("/{name}/{folder}/a.mp3") })
            );
            assert_eq!(file_stars(&root.join(folder).join("a.mp3")), 3);

            // A taken name moves nothing, until "Keep both".
            rated_mp3(root, "a.mp3", 5);
            assert_eq!(
                sort(&phone, name, "a.mp3", genre, "2021").unwrap()["status"],
                json!("conflict")
            );
            assert!(root.join("00 New/a.mp3").is_file());
            sort_with(&phone, name, "a.mp3", genre, "2021", Some("rename")).unwrap();
            assert_eq!(file_stars(&root.join(folder).join("a (1).mp3")), 5);
            assert_eq!(file_stars(&root.join(folder).join("a.mp3")), 3);
        }
    }

    #[test]
    fn electronic_needs_a_year() {
        let phone = library("year");
        rated_mp3(&phone.electronic, "a.mp3", 3);
        for year in ["", "21", "abcd", "../.."] {
            assert_eq!(
                sort(&phone, "electronic", "a.mp3", "Techno", year),
                refused("Move year is required and must be four digits.")
            );
        }
        assert!(phone.electronic.join("00 New/a.mp3").is_file());
    }

    #[test]
    fn rating_and_trashing_work_on_incoming_and_sorted_tracks() {
        for (name, _, folder) in BOTH {
            let phone = library(&format!("rate-{name}"));
            let root = root(&phone, name);
            rated_mp3(root, "a.mp3", 0);
            write_tagged_mp3(&root.join(folder).join("s.mp3"), "A", "T", 2);
            fs::write(root.join("00 New/b.wav"), "audio").unwrap();

            assert_eq!(rate(&phone, name, "a.mp3", 4), Ok(json!(4)));
            assert_eq!(file_stars(&root.join("00 New/a.mp3")), 4);
            let path = format!("/{name}/{folder}/s.mp3");
            super::super::changes::tests::rate_at(&phone, &path, 5).unwrap();
            assert_eq!(file_stars(&root.join(folder).join("s.mp3")), 5);
            assert_eq!(
                rate(&phone, name, "a.mp3", 6),
                refused("Rating must be 0 to 5 stars.")
            );
            assert_eq!(
                rate(&phone, name, "b.wav", 3),
                refused("Star ratings can only be saved to MP3 files.")
            );

            let trashed = trash(&phone, name, "a.mp3").unwrap();
            let to = trashed["moved_to"].as_str().unwrap();
            assert!(to.starts_with(&format!("/{name}/_BACKUP_ORGANIZE/_TRASH/a (")));
            on_track(&phone, "trash_track", name, &format!("{folder}/s.mp3")).unwrap();
            assert!(!root.join(folder).join("s.mp3").exists());
            assert_eq!(
                trash(&phone, name, "a.mp3"),
                refused("Source file no longer exists.")
            );
            assert_eq!(
                rate(&phone, name, "a.mp3", 1),
                refused("Source file no longer exists.")
            );
        }
    }

    #[test]
    fn a_sorted_track_goes_back_to_sorting_and_an_incoming_one_to_the_other_library() {
        for (name, _, folder) in BOTH {
            let phone = library(&format!("back-{name}"));
            let root = root(&phone, name);
            let other = if name == "electronic" {
                "commercial"
            } else {
                "electronic"
            };
            rated_mp3(root, "a.mp3", 1);
            write_tagged_mp3(&root.join(folder).join("s.mp3"), "A", "T", 2);

            for command in ["move_to_incoming", "move_to_other_library"] {
                let wrong = if command == "move_to_incoming" {
                    "00 New/a.mp3".to_string()
                } else {
                    format!("{folder}/s.mp3")
                };
                assert_eq!(
                    on_track(&phone, command, name, &wrong),
                    refused(paths::OUTSIDE)
                );
            }
            let back = on_track(&phone, "move_to_incoming", name, &format!("{folder}/s.mp3"));
            assert_eq!(back.unwrap()["moved_to"], json!(new(name, "s.mp3")));
            on_track(&phone, "move_to_other_library", name, "00 New/a.mp3").unwrap();
            assert!(self::root(&phone, other).join("00 New/a.mp3").is_file());
            assert_eq!(
                on_track(&phone, "move_to_other_library", name, "00 New/a.mp3"),
                refused("Source file no longer exists.")
            );
        }
    }

    #[test]
    fn the_lists_of_sorted_tracks_come_with_made_up_paths() {
        for (name, genre, folder) in BOTH {
            let phone = Running::new(&format!("lists-{name}"), &[], &[]);
            let root = root(&phone, name);
            let copies = [format!("{folder}/x.mp3"), "Disco/2020/x.mp3".to_string()];
            for copy in &copies {
                write_tagged_mp3(&root.join(copy), "A", "T", 2);
            }
            fs::create_dir_all(root.join(genre)).unwrap();
            rated_mp3(root, "n.mp3", 1);
            write_tagged_mp3(&root.join("root.mp3"), "B", "U", 2);

            let all = phone
                .call(
                    "library_mp3s",
                    json!({ "request": { "root": format!("/{name}") } }),
                )
                .unwrap();
            let mut listed: Vec<&str> = all
                .as_array()
                .unwrap()
                .iter()
                .map(|entry| entry["track"]["path"].as_str().unwrap())
                .collect();
            listed.sort_unstable();
            let mut expected: Vec<String> = copies
                .iter()
                .map(|copy| format!("/{name}/{copy}"))
                .chain([new(name, "n.mp3")])
                .collect();
            expected.sort();
            assert_eq!(listed, expected);

            let unrated = phone.call("find_unrated", sorted(name)).unwrap();
            assert_eq!(unrated.as_array().unwrap().len(), 2);
            assert_eq!(unrated[0]["track"]["tags"], json!([]));
            let groups = phone.call("find_duplicates", sorted(name)).unwrap();
            assert_eq!(groups.as_array().unwrap().len(), 1);
            assert_eq!(groups[0][0]["track"]["tags"], json!([]));
            let tracks = json!([groups[0][0]["track"], groups[0][1]["track"]]);
            let mut found = paths(&tracks);
            found.sort_unstable();
            expected.retain(|path| !path.contains("00 New"));
            assert_eq!(found, expected);
        }
    }

    #[test]
    fn a_duplicate_is_resolved_only_as_it_is_listed() {
        for (name, genre, folder) in BOTH {
            let phone = Running::new(&format!("resolve-{name}"), &[], &[]);
            let root = root(&phone, name);
            let copies = [format!("{folder}/x.mp3"), "Disco/2021/x.mp3".to_string()];
            for copy in &copies {
                write_tagged_mp3(&root.join(copy), "A", "T", 2);
            }
            let listed = copies.clone().map(|copy| format!("/{name}/{copy}"));
            let resolve = |keep: &str, target: Option<&str>| {
                let args = json!({ "request": {
                    "library": name, "root": format!("/{name}"), "paths": listed,
                    "keep": keep, "target_genre": target,
                } });
                phone.call("resolve_duplicate", args)
            };
            assert_eq!(
                resolve(&listed[0], Some("Nope")),
                refused("This genre no longer exists.")
            );
            fs::remove_file(root.join(&copies[1])).unwrap();
            assert_eq!(
                resolve(&listed[0], Some(genre)),
                refused("Duplicates have changed. Check the list and try again.")
            );
            assert!(root.join(&copies[0]).is_file());
            assert!(!root.join("_BACKUP_ORGANIZE").exists());
        }
    }

    #[test]
    fn what_left_with_its_genre_folder_is_named_as_gone_not_as_outside() {
        for (name, _, folder) in BOTH {
            let phone = Running::new(&format!("gone-genre-{name}"), &[], &[]);
            let root = root(&phone, name);
            let copies = [format!("{folder}/x.mp3"), "Disco/2021/x.mp3".to_string()];
            for copy in &copies {
                write_tagged_mp3(&root.join(copy), "A", "T", 2);
            }
            let listed = copies.clone().map(|copy| format!("/{name}/{copy}"));
            fs::remove_dir_all(root.join("Disco")).unwrap();

            let args = json!({ "request": { "path": listed[1], "stars": 3 } });
            assert_eq!(
                phone.call("set_track_rating", args),
                refused("Source file no longer exists.")
            );
            let args = json!({ "request": {
                "library": name, "root": format!("/{name}"), "paths": listed,
                "keep": listed[0], "target_genre": null,
            } });
            assert_eq!(
                phone.call("resolve_duplicate", args),
                refused("Duplicates have changed. Check the list and try again.")
            );
            // Outside stays outside, whether it is there or not.
            for path in [
                format!("/{name}/../x.mp3"),
                format!("/{name}/Nope/../../x.mp3"),
                format!("/{name}/_BACKUP_ORGANIZE/x.mp3"),
                format!("/{name}/x.mp3"),
            ] {
                fs::create_dir_all(root.join("_BACKUP_ORGANIZE")).unwrap();
                let args = json!({ "request": { "path": path, "stars": 3 } });
                assert_eq!(
                    phone.call("set_track_rating", args),
                    refused(paths::OUTSIDE),
                    "{path}"
                );
            }
        }
    }

    #[test]
    fn a_missing_folder_the_scans_never_list_is_outside_and_one_that_could_be_a_genre_is_gone() {
        for (name, _, _) in BOTH {
            let phone = Running::new(&format!("never-genre-{name}"), &[], &[]);
            let rate = |folder: &str| {
                let args =
                    json!({ "request": { "path": format!("/{name}/{folder}/x.mp3"), "stars": 3 } });
                phone.call("set_track_rating", args)
            };
            for folder in [
                "_BACKUP_ORGANIZE",
                "_Anything",
                ".hidden",
                "cratekeeper",
                "Genre Sorter.app",
                "01 App",
                "_REKORDBOX_M3U",
            ] {
                assert_eq!(rate(folder), refused(paths::OUTSIDE), "{folder}");
            }
            for folder in ["Disco", "Nope"] {
                assert_eq!(
                    rate(folder),
                    refused("Source file no longer exists."),
                    "{folder}"
                );
            }
        }
    }

    #[test]
    fn switching_the_library_on_the_phone_leaves_the_mac_as_it_is() {
        let phone = library("switch");
        let files = |root: &Path| {
            walkdir::WalkDir::new(root)
                .sort_by_file_name()
                .into_iter()
                .map(|entry| entry.unwrap().into_path())
                .collect::<Vec<_>>()
        };
        let before = (files(&phone.electronic), files(&phone.commercial));
        let roots = phone.phone.shared.roots();
        phone.told();

        // What the page asks when a library is opened, for one, the other and back.
        for name in ["electronic", "commercial", "electronic"] {
            let library = json!({ "library": name, "root": format!("/{name}") });
            phone.call("detect_library_root", library.clone()).unwrap();
            phone.call("check_library_root", library.clone()).unwrap();
            let request = json!({ "request": { "root": format!("/{name}") } });
            phone.call("scan_library", request).unwrap();
            let sorted = json!({ "request": library });
            for list in ["library_mp3s", "find_unrated", "find_duplicates"] {
                phone.call(list, sorted.clone()).unwrap();
            }
        }

        assert_eq!(phone.told(), [] as [Value; 0]);
        let after = phone.phone.shared.roots();
        assert_eq!(
            (after.electronic, after.commercial),
            (roots.electronic, roots.commercial)
        );
        assert_eq!((files(&phone.electronic), files(&phone.commercial)), before);
    }

    /// The page asks again by itself only for calls that change nothing, so both must agree on them.
    #[test]
    fn the_page_and_the_mac_agree_on_which_calls_only_read() {
        let source = include_str!("../../../src/phone/backend.ts");
        let (_, after) = source.split_once("const READS = new Set([").unwrap();
        let (list, _) = after.split_once("])").unwrap();
        let mut page: Vec<&str> = list.split('\'').skip(1).step_by(2).collect();
        let mut mac: Vec<&str> = [ALLOWED, MAC_ONLY]
            .concat()
            .into_iter()
            .chain(["vinyl_record_state"])
            .filter(|command| reads_only(command))
            .collect();
        page.sort_unstable();
        mac.sort_unstable();
        mac.dedup();
        assert_eq!(page, mac);
    }

    #[test]
    fn a_genre_is_created_in_the_named_library_only() {
        let phone = library("create");
        let create = |root: &str, genre: &str| {
            phone.call(
                "create_genre",
                json!({ "request": { "root": root, "genre": genre } }),
            )
        };
        assert_eq!(
            create("/commercial", "Dub Techno"),
            Ok(json!("/commercial/Dub Techno"))
        );
        assert!(phone.commercial.join("Dub Techno").is_dir());
        assert!(!phone.electronic.join("Dub Techno").exists());
        assert!(create("/electronic", "../x").is_err());
        assert!(create("/electronic/..", "x").is_err());
    }

    #[test]
    fn the_waveform_is_drawn_for_a_track_of_the_library() {
        let phone = library("waveform");
        for name in ["commercial", "electronic"] {
            write_tagged_mp3(&root(&phone, name).join("00 New/a.mp3"), "A", "T", 2);
            let found = phone
                .call("track_waveform", json!({ "path": new(name, "a.mp3") }))
                .unwrap();
            assert_eq!(found["bands"].as_array().unwrap().len(), 3600);
            let seconds = found["seconds"].as_f64().unwrap();
            assert!((seconds - 2.0).abs() < 0.1, "{seconds}");
        }
        fs::write(phone.electronic.join("00 New/b.mp3"), "text").unwrap();
        let message = phone
            .call(
                "track_waveform",
                json!({ "path": new("electronic", "b.mp3") }),
            )
            .unwrap_err();
        assert!(
            message.starts_with("Could not draw waveform: "),
            "{message}"
        );
    }

    #[test]
    fn a_phone_loads_and_saves_playlists_of_each_library_and_cannot_name_a_file_outside() {
        let phone = library("playlists");
        for (name, ..) in BOTH {
            let place = format!("/{name}");
            let load = || phone.call("playlists_load", json!({ "root": place }));
            assert_eq!(load(), Ok(json!({ "revision": 0, "playlists": [] })));
            let save = |revision: u64, track: &str| {
                let playlists = json!([{ "name": "Car", "tracks": [track] }]);
                let args = json!({ "root": place, "revision": revision, "playlists": playlists });
                phone.call("playlists_save", args)
            };
            assert_eq!(
                save(0, "../../etc/passwd"),
                Err("A playlist names a file outside the library.".to_string())
            );
            assert!(!root(&phone, name).join("playlists.json").exists());
            assert_eq!(save(0, "Pop/y.mp3").unwrap()["revision"], 1);
            assert_eq!(load().unwrap()["playlists"][0]["name"], "Car");
        }
        let other = phone.call("playlists_load", json!({ "root": text(&phone.electronic) }));
        assert_eq!(other, Err(paths::OUTSIDE.to_string()));
    }

    #[test]
    fn a_phone_gets_the_cover_of_a_track_and_not_of_a_file_outside_the_library() {
        let phone = library("cover");
        for (name, ..) in BOTH {
            let file = root(&phone, name).join("00 New/a.mp3");
            write_tagged_mp3(&file, "A", "T", 1);
            let found = phone.call("track_cover", json!({ "path": new(name, "a.mp3") }));
            assert_eq!(found, Ok(Value::Null), "no picture is no cover");
            assert!(phone
                .call(
                    "track_cover",
                    json!({ "path": format!("/{name}/../x.mp3") })
                )
                .is_err());
        }
        assert!(phone
            .call("track_cover", json!({ "path": "/etc/passwd" }))
            .is_err());
    }

    #[test]
    fn each_library_opens_under_its_made_up_folder() {
        let phone = library("open");
        for name in ["electronic", "commercial"] {
            assert_eq!(
                phone.call("detect_library_root", json!({ "library": name })),
                Ok(
                    json!({ "root": format!("/{name}"), "incoming_dir_name": "00 New", "status": "ready" })
                )
            );
            let args = json!({ "library": name, "root": format!("/{name}") });
            assert_eq!(phone.call("check_library_root", args), Ok(Value::Null));
        }
    }

    #[test]
    fn lookups_and_drafts_answer_without_changing_files() {
        let phone = library("lookups");
        assert_eq!(
            phone.call("load_playlist", json!({ "link": "https://evil.com/x" })),
            refused("That is not a Spotify playlist link.")
        );
        assert_eq!(
            phone.call(
                "bandcamp_price",
                json!({ "url": "https://192.168.1.1/track/a" })
            ),
            refused("Not a page on Bandcamp.")
        );
        assert_eq!(
            phone.call(
                "lookup_release_year",
                json!({ "request": { "artist": "", "title": "x" } })
            ),
            refused("MusicBrainz lookup needs both artist and title tags.")
        );
        assert_eq!(
            phone.call("vinyl_list_drafts", json!({ "root": "/commercial" })),
            Ok(json!([]))
        );
        assert!(phone.call("vinyl_tools", Value::Null).unwrap()["ffmpeg"].is_boolean());
        assert!(!phone.commercial.join("_VINYL").exists());
    }

    /// The names the window registers.
    fn window_commands() -> Vec<&'static str> {
        let source = include_str!("../lib.rs");
        let (_, after) = source.split_once("generate_handler![").unwrap();
        let (list, _) = after.split_once(']').unwrap();
        list.split(',')
            .map(|entry| entry.trim().rsplit("::").next().unwrap())
            .filter(|name| !name.is_empty())
            .collect()
    }

    const ALLOWED: &[&str] = &[
        "detect_library_root",
        "check_library_root",
        "scan_library",
        "create_genre",
        "sort_track",
        "lookup_release_year",
        "trash_track",
        "resolve_duplicate",
        "move_to_other_library",
        "move_to_incoming",
        "find_duplicates",
        "find_unrated",
        "library_mp3s",
        "set_track_rating",
        "track_waveform",
        "track_cover",
        "playlists_load",
        "playlists_save",
        "list_sets",
        "load_playlist",
        "bandcamp_search",
        "bandcamp_price",
        "vinyl_candidates",
        "vinyl_offer",
        "vinyl_price",
        "vinyl_tools",
        "vinyl_has_token",
        "vinyl_search",
        "vinyl_list_drafts",
        "vinyl_audio_inputs",
        "vinyl_create_draft",
        "vinyl_save_draft",
        "vinyl_delete_draft",
        "vinyl_cut",
        "vinyl_record_start",
        "vinyl_record_stop",
        "vinyl_finish",
    ];

    /// The Mac's own: exports, backup, folders, the token, pairing, deleting and overwriting.
    const MAC_ONLY: &[&str] = &[
        "create_incoming_dir",
        "undo_move",
        "delete_track",
        "export_rekordbox_xml",
        "export_rekordbox_db",
        "backup_library",
        "card_plan",
        "card_sync",
        "add_files",
        "track_beats",
        "vinyl_set_token",
        "vinyl_clear_token",
        "vinyl_records",
        "vinyl_delete_record",
        "vinyl_stickers",
        "vinyl_mark_printed",
        "phone_configure",
        "phone_state",
        "phone_pair_code",
        "phone_unpair_all",
        "add_sets",
        "save_set",
    ];

    #[test]
    fn every_command_of_the_window_is_allowed_on_purpose_or_refused() {
        let phone = library("commands");
        let commands = window_commands();
        let mut listed = [ALLOWED, MAC_ONLY].concat();
        listed.sort_unstable();
        let mut registered = commands.clone();
        registered.sort_unstable();
        assert_eq!(registered, listed, "a command is not decided on");

        for command in commands {
            // Arguments no call takes, so that an allowed one is not run.
            let expected = if ALLOWED.contains(&command) {
                INVALID
            } else {
                NOT_ALLOWED
            };
            assert_eq!(
                phone.call(command, json!("x")),
                refused(expected),
                "{command}"
            );
        }
        assert_eq!(
            phone.call("undo", json!("x")),
            refused(INVALID),
            "the phone's own call"
        );
        assert_eq!(phone.call("rm", json!({})), refused(NOT_ALLOWED));
    }

    const FILED: &str = "01 Sets/2024/2024-11-22 einstein.mp3";
    const TO_FILE: &str = "01 Sets/new.mp3";

    /// Both libraries with the same files in `01 Sets`; only Electronic's are sets.
    fn with_sets(name: &str) -> Running {
        let files = [FILED, TO_FILE, "Techno/2021/x.mp3"];
        Running::new(name, &files, &files)
    }

    fn contents(phone: &Running) -> Vec<Vec<u8>> {
        [&phone.electronic, &phone.commercial]
            .iter()
            .flat_map(|root| [FILED, TO_FILE].map(|path| fs::read(root.join(path)).unwrap()))
            .collect()
    }

    #[test]
    fn a_phone_lists_the_sets_of_electronic_by_made_up_path() {
        let phone = with_sets("sets-list");
        let found = phone
            .call("list_sets", json!({ "root": "/electronic" }))
            .unwrap();
        let listed: Vec<_> = found
            .as_array()
            .unwrap()
            .iter()
            .map(|set| (set["track"]["path"].as_str().unwrap(), set["filed"] == true))
            .collect();
        assert_eq!(
            listed,
            [
                (format!("/electronic/{FILED}").as_str(), true),
                (format!("/electronic/{TO_FILE}").as_str(), false),
            ]
        );
        for root in ["/commercial", &text(&phone.electronic)] {
            assert_eq!(
                phone.call("list_sets", json!({ "root": root })),
                refused(paths::OUTSIDE)
            );
        }
        // The message would name the real folder.
        let locked = phone.electronic.join("01 Sets/2024");
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        let message = phone
            .call("list_sets", json!({ "root": "/electronic" }))
            .unwrap_err();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(message.contains("/electronic/01 Sets/2024"), "{message}");
    }

    #[test]
    fn a_phone_plays_and_rates_a_set_and_takes_the_rating_back() {
        let phone = with_sets("sets-play");
        for path in [FILED, TO_FILE] {
            let made_up = format!("/electronic/{path}");
            let real = phone.electronic.join(path);
            let found = phone.call("track_waveform", json!({ "path": made_up }));
            assert_eq!(found.unwrap()["bands"].as_array().unwrap().len(), 3600);
            assert_eq!(
                phone.call("track_cover", json!({ "path": made_up })),
                Ok(Value::Null)
            );
            let bytes = fs::read(&real).unwrap();
            let response = phone
                .client
                .get(format!("{}/audio", phone.base))
                .query(&[("path", &made_up)])
                .header("cookie", &phone.cookie)
                .header("range", "bytes=2000-2999")
                .send()
                .unwrap();
            assert_eq!(response.status().as_u16(), 206);
            assert_eq!(response.bytes().unwrap(), bytes[2000..3000]);

            phone.told();
            rate_at(&phone, &made_up, 4).unwrap();
            assert_eq!(file_stars(&real), 4);
            assert_eq!(phone.told()[0]["sorted"], true, "the window hears of it");
            assert_eq!(undo(&phone, "electronic"), Ok(json!({ "path": made_up })));
            assert_eq!(file_stars(&real), 0);
        }
    }

    #[test]
    fn a_phone_cannot_move_trash_add_or_edit_a_set() {
        let phone = with_sets("sets-refused");
        let before = contents(&phone);
        let root = "/electronic";
        for path in [format!("{root}/{FILED}"), format!("{root}/{TO_FILE}")] {
            for (command, args) in [
                ("trash_track", json!({ "root": root, "path": path })),
                ("move_to_incoming", json!({ "root": root, "path": path })),
                (
                    "move_to_other_library",
                    json!({ "library": "electronic", "root": root, "path": path }),
                ),
                (
                    "sort_track",
                    json!({ "request": { "library": "electronic", "root": root, "path": path, "genre": "Techno", "year": "2021" } }),
                ),
                (
                    "resolve_duplicate",
                    json!({ "request": { "library": "electronic", "root": root, "paths": [path], "keep": path } }),
                ),
            ] {
                let message = phone.call(command, args).unwrap_err();
                assert_eq!(message, paths::OUTSIDE, "{command} {path}");
            }
        }
        for command in ["save_set", "add_sets"] {
            let args = json!({ "root": root, "path": format!("{root}/{TO_FILE}"), "paths": [] });
            assert_eq!(phone.call(command, args), refused(NOT_ALLOWED));
        }
        assert_eq!(contents(&phone), before);
        assert!(!phone.electronic.join("_BACKUP_ORGANIZE").exists());
    }

    #[test]
    fn a_path_leaving_the_sets_folder_or_of_commercial_is_refused() {
        let phone = with_sets("sets-outside");
        let sets = phone.electronic.join("01 Sets");
        let track = phone.electronic.join("Techno/2021/x.mp3");
        symlink(&track, sets.join("link.mp3")).unwrap();
        symlink(phone.electronic.join("Techno"), sets.join("2023")).unwrap();
        let before = fs::read(&track).unwrap();
        for path in [
            "/electronic/01 Sets/../Techno/2021/x.mp3".to_string(),
            "/electronic/01 Sets/link.mp3".to_string(),
            "/electronic/01 Sets/2023/2021/x.mp3".to_string(),
            format!("/commercial/{FILED}"),
            format!("/commercial/{TO_FILE}"),
        ] {
            let response = phone.audio(&path);
            assert_eq!(response.status().as_u16(), 403, "{path}");
            assert_eq!(response.text().unwrap(), paths::OUTSIDE);
            for command in ["track_waveform", "track_cover"] {
                let message = phone.call(command, json!({ "path": path })).unwrap_err();
                assert_eq!(message, paths::OUTSIDE, "{command} {path}");
            }
            assert_eq!(rate_at(&phone, &path, 3), refused(paths::OUTSIDE), "{path}");
        }
        assert_eq!(fs::read(&track).unwrap(), before);
        assert_eq!(file_stars(&phone.commercial.join(FILED)), 0);
    }

    #[test]
    fn the_window_is_told_of_a_download_a_phone_asked_for() {
        let phone = library("download-told");
        for (name, ..) in BOTH {
            let args = parse(download_args(name, "x")).unwrap();
            let added = download(&phone.phone.shared, args, fetched).unwrap();
            let file = root(&phone, name).join("00 New/A - B.mp3");
            assert_eq!(added["path"], json!(text(&file)));
            let told = phone.told();
            assert_eq!(told.len(), 1, "{told:?}");
            assert_eq!(told[0]["arrived"]["path"], json!(text(&file)));
        }
    }

    #[test]
    fn without_a_cookie_every_route_is_refused_and_nothing_is_written() {
        let phone = library("cookie");
        rated_mp3(&phone.electronic, "a.mp3", 1);
        rate(&phone, "electronic", "a.mp3", 2).unwrap();
        let file = phone.electronic.join("00 New/a.mp3");
        let before = fs::read(&file).unwrap();
        let path = new("electronic", "a.mp3");
        phone.send(&phone.cookie, "known", "vinyl_tools", &json!({}));
        for cookie in ["", "cratekeeper=wrong"] {
            for (command, args) in [
                (
                    "set_track_rating",
                    json!({ "request": { "path": path, "stars": 5 } }),
                ),
                (
                    "trash_track",
                    json!({ "root": "/electronic", "path": path }),
                ),
                ("undo", json!({ "library": "electronic" })),
                (
                    "playlists_save",
                    json!({ "root": "/electronic", "revision": 0, "playlists": [] }),
                ),
                ("playlists_load", json!({ "root": "/electronic" })),
                ("track_cover", json!({ "path": path })),
                (
                    "create_genre",
                    json!({ "request": { "root": "/electronic", "genre": "New" } }),
                ),
                (
                    "scan_library",
                    json!({ "request": { "root": "/electronic" } }),
                ),
            ] {
                let answer = phone.send(cookie, "new", command, &args);
                assert_eq!(answer, (401, String::new()), "{command}");
            }
            assert_eq!(phone.ask(cookie, "known"), (401, String::new()));
            for route in ["/audio?path=/electronic/00%20New/a.mp3", "/electronic"] {
                let response = phone
                    .client
                    .get(format!("{}{route}", phone.base))
                    .header("cookie", cookie)
                    .send()
                    .unwrap();
                assert_eq!(response.status().as_u16(), 401, "{route}");
                assert!(response.bytes().unwrap().is_empty());
            }
        }
        assert_eq!(fs::read(&file).unwrap(), before);
        assert!(!phone.electronic.join("playlists.json").exists());
        assert!(!phone.electronic.join("_BACKUP_ORGANIZE").exists());
        assert!(!phone.electronic.join("New").exists());
    }

    #[test]
    fn a_call_is_only_taken_as_json() {
        let phone = library("json");
        rated_mp3(&phone.electronic, "a.mp3", 1);
        // What another website's form could send along with the cookie.
        let response = phone
            .client
            .post(format!("{}/call", phone.base))
            .header("cookie", &phone.cookie)
            .header("content-type", "text/plain")
            .body(r#"{"id":"1","command":"undo","args":{"library":"electronic"}}"#)
            .send()
            .unwrap();
        assert_eq!(response.status().as_u16(), 415);
        for id in [String::new(), "x".repeat(65)] {
            let answer = phone.send(&phone.cookie, &id, "vinyl_tools", &json!({}));
            assert_eq!(answer.0, 400);
        }
    }

    /// A phone whose calls are waited for only briefly.
    fn impatient(name: &str) -> Running {
        let mut phone = library(name);
        phone.turn_off();
        phone.phone.limits.answer = Duration::from_millis(100);
        phone.restart();
        phone
    }

    fn trash_args(name: &str) -> Value {
        json!({ "root": "/electronic", "path": new("electronic", name) })
    }

    fn finished(phone: &Running, id: &str) -> (u16, String) {
        for _ in 0..3000 {
            let answer = phone.ask(&phone.cookie, id);
            if answer.0 != 202 {
                return answer;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("{id} never finished");
    }

    fn in_trash(phone: &Running) -> usize {
        fs::read_dir(phone.electronic.join("_BACKUP_ORGANIZE/_TRASH")).map_or(0, |dir| dir.count())
    }

    #[test]
    fn a_quick_call_answers_at_once_and_its_result_can_be_asked_for_again() {
        let phone = library("at-once");
        rated_mp3(&phone.electronic, "a.mp3", 1);
        let first = phone.send(&phone.cookie, "1", "trash_track", &trash_args("a.mp3"));
        assert_eq!(first.0, 200);
        assert_eq!(phone.ask(&phone.cookie, "1"), first);
        // Sent again, as after a lost connection: not run again.
        rated_mp3(&phone.electronic, "a.mp3", 1);
        let again = phone.send(&phone.cookie, "1", "trash_track", &trash_args("a.mp3"));
        assert_eq!(again, first);
        assert_eq!(in_trash(&phone), 1);
        assert_eq!(phone.ask(&phone.cookie, "2"), (404, String::new()));
    }

    #[test]
    fn a_slow_call_answers_202_and_its_result_later() {
        let phone = impatient("slow");
        rated_mp3(&phone.electronic, "a.mp3", 1);
        let held = lock_files();
        let answer = phone.send(&phone.cookie, "1", "trash_track", &trash_args("a.mp3"));
        assert_eq!(answer, (202, String::new()));
        assert_eq!(phone.ask(&phone.cookie, "1"), (202, String::new()));
        drop(held);
        let (status, body) = finished(&phone, "1");
        assert_eq!(status, 200);
        assert!(body.contains("\"moved\""), "{body}");
    }

    #[test]
    fn one_id_sent_twice_at_the_same_time_runs_once() {
        let phone = library("twice");
        rated_mp3(&phone.electronic, "a.mp3", 1);
        let held = lock_files();
        let answers = std::thread::scope(|scope| {
            let send = || phone.send(&phone.cookie, "1", "trash_track", &trash_args("a.mp3"));
            let both = [scope.spawn(send), scope.spawn(send)];
            std::thread::sleep(Duration::from_millis(200));
            drop(held);
            both.map(|running| running.join().unwrap())
        });
        assert_eq!(answers[0].0, 200);
        assert_eq!(answers[0], answers[1]);
        assert_eq!(in_trash(&phone), 1);
        assert_eq!(undo(&phone, "electronic").map(|_| ()), Ok(()));
        assert!(undo(&phone, "electronic").is_err());
    }

    #[test]
    fn a_result_is_only_for_the_phone_that_asked_and_ends_with_unpair_all() {
        let phone = library("own-results");
        let other = phone.another_phone();
        let (status, _) = phone.send(&phone.cookie, "1", "vinyl_tools", &json!({}));
        assert_eq!(status, 200);
        assert_eq!(phone.ask(&other, "1"), (404, String::new()));

        tauri::async_runtime::block_on(phone.phone.unpair_all()).unwrap();
        assert_eq!(phone.ask(&phone.cookie, "1"), (401, String::new()));
        let new = phone.another_phone();
        assert_eq!(phone.ask(&new, "1"), (404, String::new()));
    }

    #[test]
    fn a_call_waiting_while_the_phones_are_unpaired_gets_no_answer() {
        let phone = library("unpaired-while");
        rated_mp3(&phone.electronic, "a.mp3", 1);
        let held = lock_files();
        std::thread::scope(|scope| {
            let waiting =
                scope.spawn(|| phone.send(&phone.cookie, "1", "trash_track", &trash_args("a.mp3")));
            std::thread::sleep(Duration::from_millis(200));
            tauri::async_runtime::block_on(phone.phone.unpair_all()).unwrap();
            drop(held);
            assert_eq!(waiting.join().unwrap(), (401, String::new()));
        });
    }

    #[test]
    fn the_17th_running_call_is_refused() {
        let phone = impatient("seventeen");
        for i in 0..17 {
            rated_mp3(&phone.electronic, &format!("{i}.mp3"), 1);
        }
        let held = lock_files();
        let send = |i: usize| {
            let args = trash_args(&format!("{i}.mp3"));
            phone.send(&phone.cookie, &i.to_string(), "trash_track", &args)
        };
        for i in 0..16 {
            assert_eq!(send(i).0, 202, "{i}");
        }
        assert_eq!(
            send(16),
            (429, "Too much at once. Try again in a moment.".to_string())
        );
        // A known one is not one more.
        assert_eq!(send(0).0, 202);
        drop(held);
        for i in 0..16 {
            assert_eq!(finished(&phone, &i.to_string()).0, 200);
        }
        // Refused is not remembered: the same ID runs now, however long that takes.
        assert_ne!(send(16).0, 429);
        assert_eq!(finished(&phone, "16").0, 200);
    }

    #[test]
    fn a_call_runs_to_its_end_when_the_phone_is_gone() {
        let phone = library("gone");
        rated_mp3(&phone.electronic, "a.mp3", 1);
        let held = lock_files();
        let gone = phone
            .client
            .post(format!("{}/call", phone.base))
            .header("cookie", &phone.cookie)
            .timeout(Duration::from_millis(200))
            .json(&json!({ "id": "1", "command": "trash_track", "args": trash_args("a.mp3") }))
            .send();
        assert!(gone.is_err());
        // Phone access is turned off while it waits.
        phone.turn_off();
        assert!(phone.electronic.join("00 New/a.mp3").is_file());
        drop(held);
        for _ in 0..200 {
            if in_trash(&phone) == 1 {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("the track was never trashed");
    }

    #[test]
    fn a_temporary_library_name_is_not_in_an_error() {
        let phone = library("masked");
        let other = temp_library("phone-masked-blocked", &["00 New/keep.mp3"]);
        fs::write(other.join("Blocked"), "a file in the way").unwrap();
        phone.choose(&other, &phone.commercial);
        let message = phone
            .call(
                "create_genre",
                json!({ "request": { "root": "/electronic", "genre": "Blocked" } }),
            )
            .unwrap_err();
        assert!(!message.contains(other.to_str().unwrap()), "{message}");
    }
}
