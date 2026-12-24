use lofty::config::{ParseOptions, WriteOptions};
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::id3::v2::{Frame, FrameFlags, PopularimeterFrame};
use lofty::mpeg::MpegFile;
use lofty::prelude::{Accessor, ItemKey};
use lofty::probe::Probe;
use lofty::tag::ItemValue;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};
use walkdir::WalkDir;

mod backup;
mod vinyl;

/// The two libraries; each has a fixed folder layout.
#[derive(Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
enum Library {
    /// `Genre/Year/<file>`
    Electronic,
    /// `Genre/<file>`
    Commercial,
}

impl Library {
    /// Tried first when the user has not set a root.
    fn default_root_in_home(self) -> &'static str {
        match self {
            Library::Electronic => "Music/Library/Electronic",
            Library::Commercial => "Music/Library/Commercial",
        }
    }
}

/// rekordbox folder that holds all of Commercial's playlists.
const COMMERCIAL_FOLDER: &str = "Commercial";
const INCOMING_CANDIDATES: [&str; 2] = ["00 New", "00_NEW_IN"];
const SKIP_TOP_LEVEL: [&str; 9] = [
    "00 New",
    "00_NEW_IN",
    "01 App",
    "Genre Sorter.app",
    "Cratekeeper.app",
    "_REKORDBOX_M3U",
    "_BACKUP_ORGANIZE",
    "genre-sorter",
    "cratekeeper",
];
const MEDIA_EXTENSIONS: [&str; 6] = ["mp3", "m4a", "wav", "aiff", "flac", "ogg"];

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
enum RootStatus {
    Ready,
    NoIncoming,
    Missing,
}

#[derive(Serialize)]
struct LibraryRoot {
    root: String,
    incoming_dir_name: String,
    status: RootStatus,
}

#[derive(Serialize)]
struct TagField {
    key: String,
    value: String,
}

#[derive(Serialize)]
struct TrackInfo {
    path: String,
    file_name: String,
    extension: String,
    size_bytes: u64,
    created_epoch: i64,
    modified_epoch: i64,
    duration_seconds: Option<f64>,
    bitrate_kbps: Option<u32>,
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    genre: Option<String>,
    year: Option<String>,
    bpm: Option<String>,
    musical_key: Option<String>,
    /// 0–5 stars.
    rating: u8,
    tags: Vec<TagField>,
}

#[derive(Deserialize)]
struct RatingRequest {
    path: String,
    stars: u8,
}

#[derive(Serialize)]
struct ScanResult {
    tracks: Vec<TrackInfo>,
    genres: Vec<String>,
    incoming_path: String,
}

#[derive(Deserialize)]
struct ScanRequest {
    root: String,
}

/// For commands that depend on the folder layout.
#[derive(Deserialize)]
struct SortedRequest {
    library: Library,
    root: String,
}

#[derive(Deserialize)]
struct GenreRequest {
    root: String,
    genre: String,
}

#[derive(Deserialize)]
struct MovePlanRequest {
    library: Library,
    root: String,
    source_path: String,
    target_genre: String,
    /// Ignored for Commercial, which has no year folders.
    year: String,
}

#[derive(Deserialize)]
struct ReleaseLookupRequest {
    artist: String,
    title: String,
}

#[derive(Serialize)]
struct ReleaseMatch {
    title: String,
    artist: String,
    year: String,
    score: String,
}

#[derive(Serialize)]
struct MovePlan {
    target_dir: String,
    target_path: String,
    rename_candidate: String,
    conflict: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum ConflictDecision {
    Skip,
    Overwrite,
    Rename,
}

#[derive(Deserialize)]
struct ExecuteMoveRequest {
    source_path: String,
    target_path: String,
    rename_candidate: String,
    conflict: bool,
    decision: Option<ConflictDecision>,
}

#[derive(Serialize)]
struct MoveResult {
    status: String,
    moved_to: Option<String>,
}

#[derive(Deserialize)]
struct UndoMoveRequest {
    from_path: String,
    to_path: String,
}

#[derive(Deserialize)]
struct DeleteTrackRequest {
    root: String,
    path: String,
}

#[derive(Serialize)]
struct DeleteTrackResult {
    status: String,
    moved_to: Option<String>,
}

#[derive(Deserialize)]
struct ExportXmlRequest {
    library: Library,
    root: String,
    output_path: String,
}

#[derive(Serialize)]
struct ExportXmlResult {
    folder_count: usize,
    playlist_count: usize,
    track_count: usize,
    output_path: String,
}

#[derive(Serialize, Default)]
struct ExportDbResult {
    playlist_count: usize,
    added_count: usize,
    existing_count: usize,
    deleted_count: usize,
    relocated_count: usize,
    removed_count: usize,
    favorite_count: usize,
    refused: Vec<String>,
}

#[derive(Serialize)]
struct DuplicateCopy {
    genre: String,
    year: String,
    track: TrackInfo,
}

#[derive(Serialize)]
struct LibraryTrack {
    /// Folder below the root: "Genre/Year", in Commercial "Genre" (or a subfolder), or the incoming folder.
    location: String,
    track: TrackInfo,
}

type Playlist = (String, String, Vec<usize>);
/// (genre, year, files) on disk, or (rekordbox folder, playlist, files) for an export.
type TrackGroup = (String, String, Vec<PathBuf>);
type GenrePlaylists = (String, Vec<(String, Vec<usize>)>);

#[tauri::command]
fn detect_library_root(library: Library, root: Option<String>) -> Result<LibraryRoot, String> {
    // A root the user set is used as is, never swapped for a detected one.
    if let Some(root) = root.as_deref().map(str::trim).filter(|r| !r.is_empty()) {
        return Ok(library_root_at(Path::new(root)));
    }

    let home = std::env::var_os("HOME")
        .ok_or("No home folder found. Choose the library folder under Settings.")?;
    let default = library_root_at(&PathBuf::from(home).join(library.default_root_in_home()));
    if default.status == RootStatus::Ready || library == Library::Commercial {
        return Ok(default);
    }

    let mut candidates = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.extend(cwd.ancestors().map(Path::to_path_buf));
    }
    // Bundled macOS apps do not inherit the project directory as their CWD.
    if let Ok(executable) = std::env::current_exe() {
        candidates.extend(executable.ancestors().map(Path::to_path_buf));
    }
    Ok(candidates
        .iter()
        .map(|c| library_root_at(c))
        .find(|found| found.status == RootStatus::Ready)
        .unwrap_or(default))
}

fn library_root_at(candidate: &Path) -> LibraryRoot {
    let incoming = find_incoming_dir(candidate).ok();
    LibraryRoot {
        root: candidate.to_string_lossy().to_string(),
        status: match incoming {
            Some(_) => RootStatus::Ready,
            None if candidate.is_dir() => RootStatus::NoIncoming,
            None => RootStatus::Missing,
        },
        incoming_dir_name: incoming
            .and_then(|dir| dir.file_name().map(|v| v.to_string_lossy().to_string()))
            .unwrap_or_else(|| INCOMING_CANDIDATES[0].to_string()),
    }
}

/// The library next to this one, or None while it is not in use: a default folder that does not exist.
fn other_library(
    library: Library,
    other_root: Option<String>,
) -> Result<Option<(Library, LibraryRoot)>, String> {
    let other = if library == Library::Electronic {
        Library::Commercial
    } else {
        Library::Electronic
    };
    let user_set = other_root.is_some();
    let found = detect_library_root(other, other_root)?;
    Ok((user_set || found.status != RootStatus::Missing).then_some((other, found)))
}

/// Refuses a root equal to, inside or above the other library's: an export of one would treat
/// the other's tracks as its own. `other_root` is the one the user set, if any.
#[tauri::command]
fn check_library_root(
    library: Library,
    root: String,
    other_root: Option<String>,
) -> Result<(), String> {
    let Some((other, found)) = other_library(library, other_root)? else {
        return Ok(());
    };
    let (this, that) = (
        resolve_path(Path::new(&root)),
        resolve_path(Path::new(&found.root)),
    );
    if this.starts_with(&that) || that.starts_with(&this) {
        return Err(format!(
            "{root} overlaps with the {other:?} library in {}. Choose a separate folder.",
            found.root
        ));
    }
    Ok(())
}

/// Canonical path; of a folder that is missing (disk not connected), as far as it exists.
fn resolve_path(path: &Path) -> PathBuf {
    fs::canonicalize(path).unwrap_or_else(|_| match (path.parent(), path.file_name()) {
        (Some(parent), Some(name)) => resolve_path(parent).join(name),
        _ => path.to_path_buf(),
    })
}

#[tauri::command]
fn create_incoming_dir(root: String) -> Result<(), String> {
    let root = Path::new(&root);
    if !root.is_dir() {
        return Err(format!("{} does not exist.", root.display()));
    }
    if let Ok(existing) = find_incoming_dir(root) {
        return Err(format!("{} already exists.", existing.display()));
    }
    let incoming = root.join(INCOMING_CANDIDATES[0]);
    fs::create_dir(&incoming).map_err(|e| format!("Creating {} failed: {e}", incoming.display()))
}

#[tauri::command]
fn scan_library(request: ScanRequest) -> Result<ScanResult, String> {
    let root = PathBuf::from(&request.root);
    let incoming_path = find_incoming_dir(&root)?;

    let tracks = WalkDir::new(&incoming_path)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_file())
        .filter(|entry| is_supported_media(entry.path()))
        .map(|entry| track_info_from_path(entry.path()))
        .collect::<Vec<_>>();

    let mut genres = discover_genres(&root)?;
    genres.sort();

    Ok(ScanResult {
        tracks,
        genres,
        incoming_path: incoming_path.to_string_lossy().to_string(),
    })
}

#[tauri::command]
fn create_genre(request: GenreRequest) -> Result<String, String> {
    let genre_name = request.genre.trim();
    if genre_name.is_empty() {
        return Err("Genre name cannot be empty.".to_string());
    }
    let path = PathBuf::from(request.root).join(genre_name);
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn plan_move(request: MovePlanRequest) -> Result<MovePlan, String> {
    let source_path = PathBuf::from(&request.source_path);
    if !source_path.is_file() {
        return Err("Source file no longer exists.".to_string());
    }

    let target_genre = request.target_genre.trim();
    if target_genre.is_empty() {
        return Err("Choose a target genre first.".to_string());
    }

    let mut target_dir = PathBuf::from(&request.root).join(target_genre);
    if request.library == Library::Electronic {
        let year = request.year.trim();
        if !is_valid_year(year) {
            return Err("Move year is required and must be four digits.".to_string());
        }
        target_dir.push(year);
    }
    let file_name = source_path
        .file_name()
        .map(|v| v.to_string_lossy().to_string())
        .ok_or_else(|| "Invalid source file name.".to_string())?;

    let target_path = target_dir.join(file_name);
    let rename_candidate = unique_candidate(&target_path);
    let conflict = target_path.exists() && source_path != target_path;

    Ok(MovePlan {
        target_dir: target_dir.to_string_lossy().to_string(),
        target_path: target_path.to_string_lossy().to_string(),
        rename_candidate: rename_candidate.to_string_lossy().to_string(),
        conflict,
    })
}

// async: runs off the main thread, so the window stays live and progress events arrive during retries.
#[tauri::command(async)]
fn lookup_release_year(
    app: tauri::AppHandle,
    request: ReleaseLookupRequest,
) -> Result<Vec<ReleaseMatch>, String> {
    use tauri::Emitter;
    let progress = |message: String| {
        let _ = app.emit("release-lookup-progress", message);
    };
    let artist = request.artist.trim();
    let title = vinyl::strip_vinyl_prefix(request.title.trim());
    if artist.is_empty() || title.is_empty() {
        return Err("MusicBrainz lookup needs both artist and title tags.".to_string());
    }

    let query = format!(
        "recording:\"{}\" AND artist:\"{}\"",
        escape_lucene(title),
        escape_lucene(artist)
    );
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent(concat!(
            "Cratekeeper/",
            env!("CARGO_PKG_VERSION"),
            " ( https://github.com/timosur/cratekeeper )"
        ))
        .build()
        .map_err(|e| e.to_string())?;
    progress(format!(
        "Searching MusicBrainz for \"{title}\" by {artist}…"
    ));
    let mut response = musicbrainz_search(&client, query, &progress)?;

    let base_title = title.split('(').next().unwrap_or(title).trim();
    if base_title != title
        && response["recordings"]
            .as_array()
            .map(|recordings| recordings.is_empty())
            .unwrap_or(true)
    {
        progress(format!(
            "No match for the full title, trying \"{base_title}\"…"
        ));
        thread::sleep(std::time::Duration::from_secs(1));
        response = musicbrainz_search(
            &client,
            format!(
                "recording:\"{}\" AND artist:\"{}\"",
                escape_lucene(base_title),
                escape_lucene(artist)
            ),
            &progress,
        )?;
    }

    Ok(response["recordings"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|recording| {
            let year = recording["first-release-date"].as_str()?.get(..4)?;
            is_valid_year(year).then(|| ReleaseMatch {
                title: recording["title"].as_str().unwrap_or_default().to_string(),
                artist: recording["artist-credit"]
                    .as_array()
                    .and_then(|artists| artists.first())
                    .and_then(|artist| artist["name"].as_str())
                    .unwrap_or_default()
                    .to_string(),
                year: year.to_string(),
                score: recording["score"].as_str().unwrap_or_default().to_string(),
            })
        })
        .collect())
}

fn musicbrainz_search(
    client: &reqwest::blocking::Client,
    query: String,
    progress: &dyn Fn(String),
) -> Result<Value, String> {
    // MusicBrainz often answers 502/503 under load; those clear up within seconds.
    const ATTEMPTS: u32 = 4;
    for attempt in 1..=ATTEMPTS {
        let sent = client
            .get("https://musicbrainz.org/ws/2/recording")
            .query(&[
                ("query", query.clone()),
                ("fmt", "json".to_string()),
                ("limit", "5".to_string()),
            ])
            .send();
        let transient = match &sent {
            Ok(response) => {
                response.status().is_server_error()
                    || response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS
            }
            Err(e) => e.is_timeout() || e.is_connect(),
        };
        if transient && attempt < ATTEMPTS {
            let wait = 1u64 << (attempt - 1);
            let why = match &sent {
                Ok(response) => format!("busy ({})", response.status()),
                Err(_) => "not reachable".to_string(),
            };
            progress(format!(
                "MusicBrainz {why}, retrying in {wait}s (attempt {} of {ATTEMPTS})…",
                attempt + 1
            ));
            thread::sleep(std::time::Duration::from_secs(wait));
            continue;
        }
        let failed = |e: reqwest::Error| {
            format!("MusicBrainz request failed after {attempt} attempt(s): {e}")
        };
        return sent
            .map_err(failed)?
            .error_for_status()
            .map_err(failed)?
            .json()
            .map_err(|e| format!("Could not read MusicBrainz response: {e}"));
    }
    unreachable!()
}

#[tauri::command]
fn execute_move(request: ExecuteMoveRequest) -> Result<MoveResult, String> {
    let source_path = PathBuf::from(&request.source_path);
    if !source_path.exists() {
        return Err("Source file no longer exists.".to_string());
    }

    let mut final_target = PathBuf::from(&request.target_path);
    if request.conflict {
        match request.decision {
            Some(ConflictDecision::Skip) => {
                return Ok(MoveResult {
                    status: "skipped".to_string(),
                    moved_to: None,
                })
            }
            Some(ConflictDecision::Overwrite) => {
                if final_target.exists() {
                    fs::remove_file(&final_target).map_err(|e| e.to_string())?;
                }
            }
            Some(ConflictDecision::Rename) => {
                final_target = PathBuf::from(&request.rename_candidate);
            }
            None => return Err("Conflict decision is required.".to_string()),
        }
    }

    if let Some(parent) = final_target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    rename_with_retry(&source_path, &final_target).map_err(|e| e.to_string())?;
    Ok(MoveResult {
        status: "moved".to_string(),
        moved_to: Some(final_target.to_string_lossy().to_string()),
    })
}

#[tauri::command]
fn undo_move(request: UndoMoveRequest) -> Result<(), String> {
    let from = PathBuf::from(&request.from_path);
    let to = PathBuf::from(&request.to_path);
    if !from.exists() {
        return Err("Undo source does not exist anymore.".to_string());
    }
    if to.exists() {
        return Err("Original path already exists. Undo aborted.".to_string());
    }
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    rename_with_retry(&from, &to).map_err(|e| e.to_string())
}

fn rename_with_retry(source: &Path, target: &Path) -> std::io::Result<()> {
    for attempt in 0..6 {
        match fs::rename(source, target) {
            Ok(()) => return Ok(()),
            Err(error)
                if attempt < 5
                    && matches!(error.kind(), ErrorKind::PermissionDenied | ErrorKind::Other) =>
            {
                thread::sleep(std::time::Duration::from_millis(120));
            }
            Err(error) => return Err(error),
        }
    }
    unreachable!()
}

#[tauri::command]
fn delete_track(request: DeleteTrackRequest) -> Result<DeleteTrackResult, String> {
    let root = PathBuf::from(&request.root);
    let path = PathBuf::from(&request.path);
    if !path.exists() {
        return Err("File no longer exists.".to_string());
    }
    if !path.is_file() {
        return Err("Path is not a file.".to_string());
    }

    let mut last_error = String::new();
    for attempt in 0..6 {
        match fs::remove_file(&path) {
            Ok(_) => {
                return Ok(DeleteTrackResult {
                    status: "deleted".to_string(),
                    moved_to: None,
                })
            }
            Err(err) => {
                last_error = err.to_string();
                if err.kind() != ErrorKind::PermissionDenied && err.kind() != ErrorKind::Other {
                    break;
                }

                if attempt < 5 {
                    thread::sleep(std::time::Duration::from_millis(120));
                }
            }
        }
    }

    let trash_dir = root.join("_BACKUP_ORGANIZE").join("_TRASH");
    fs::create_dir_all(&trash_dir).map_err(|e| e.to_string())?;
    let file_name = path
        .file_name()
        .ok_or_else(|| "Invalid file name for delete operation.".to_string())?;
    let trash_target = unique_candidate(&trash_dir.join(file_name));

    match fs::rename(&path, &trash_target) {
        Ok(_) => Ok(DeleteTrackResult {
            status: "trashed".to_string(),
            moved_to: Some(trash_target.to_string_lossy().to_string()),
        }),
        Err(trash_error) => Err(format!(
            "Could not delete file '{}': {}. Also failed to move to trash: {}",
            path.to_string_lossy(),
            last_error,
            trash_error
        )),
    }
}

#[tauri::command]
fn export_rekordbox_xml(request: ExportXmlRequest) -> Result<ExportXmlResult, String> {
    let (_, groups) = export_groups(request.library, Path::new(&request.root))?;

    let mut known_tracks: Vec<TrackInfo> = Vec::new();
    let mut playlists: Vec<(String, String, Vec<usize>)> = Vec::new();

    for (folder, playlist, paths) in groups {
        let mut track_ids = Vec::new();
        for path in paths {
            let track = track_info_from_path(&path);
            let id = if let Some(pos) = known_tracks.iter().position(|v| v.path == track.path) {
                pos + 1
            } else {
                known_tracks.push(track);
                known_tracks.len()
            };
            track_ids.push(id);
        }
        playlists.push((folder, playlist, track_ids));
    }

    let xml = build_rekordbox_xml(&known_tracks, &playlists);
    fs::write(&request.output_path, xml).map_err(|e| e.to_string())?;

    let folder_count = playlists
        .iter()
        .map(|(genre, _, _)| genre.clone())
        .collect::<HashSet<_>>()
        .len();

    Ok(ExportXmlResult {
        folder_count,
        playlist_count: playlists.len(),
        track_count: known_tracks.len(),
        output_path: request.output_path,
    })
}

/// The library's genre folders and what to export as (rekordbox folder, playlist, files).
fn export_groups(library: Library, root: &Path) -> Result<(Vec<String>, Vec<TrackGroup>), String> {
    let mut genres = discover_genres(root)?;
    genres.sort();
    let groups = genre_year_tracks(library, root, &genres)?;
    if library == Library::Commercial {
        if genres.iter().any(|genre| genre == FAVS_PLAYLIST) {
            return Err(format!("The genre folder \"{FAVS_PLAYLIST}\" has the name of the favourites playlist. Rename it and export again."));
        }
        let groups = groups
            .into_iter()
            .map(|(genre, _, paths)| (COMMERCIAL_FOLDER.to_string(), genre, paths));
        return Ok((genres, groups.collect()));
    }
    if let Some(genre) = genres
        .iter()
        .find(|genre| genre.eq_ignore_ascii_case(COMMERCIAL_FOLDER))
    {
        return Err(format!(
            "Electronic has a genre folder \"{genre}\", but that name is reserved for the Commercial library in rekordbox. Rename the genre folder and export again."
        ));
    }
    Ok((genres, groups))
}

/// Every non-empty `Genre/Year` folder with its media files, years ascending.
/// Commercial has no years: one group per genre, with an empty year.
fn genre_year_tracks(
    library: Library,
    root: &Path,
    genres: &[String],
) -> Result<Vec<TrackGroup>, String> {
    let mut groups = Vec::new();
    for genre in genres {
        let genre_path = root.join(genre);
        if !genre_path.is_dir() {
            continue;
        }

        let mut year_dirs = match library {
            Library::Commercial => vec![(String::new(), genre_path)],
            Library::Electronic => fs::read_dir(&genre_path)
                .map_err(|e| e.to_string())?
                .filter_map(Result::ok)
                .filter(|e| e.path().is_dir())
                .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
                .filter(|(name, _)| is_valid_year(name))
                .collect::<Vec<_>>(),
        };
        year_dirs.sort();

        for (year, year_path) in year_dirs {
            let paths = WalkDir::new(year_path)
                .sort_by_file_name()
                .into_iter()
                // A folder that can't be read must not look empty: the export would delete its tracks.
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("Reading the library failed: {e}"))?
                .into_iter()
                .filter(|entry| entry.file_type().is_file())
                .filter(|entry| is_supported_media(entry.path()))
                .map(|entry| entry.into_path())
                .collect::<Vec<_>>();
            if !paths.is_empty() {
                groups.push((genre.clone(), year, paths));
            }
        }
    }
    Ok(groups)
}

#[tauri::command]
fn export_rekordbox_db(request: SortedRequest) -> Result<ExportDbResult, String> {
    let root = PathBuf::from(&request.root);
    let (genres, groups) = export_groups(request.library, &root)?;
    let location = rbl_db::detect().map_err(|e| e.to_string())?;
    write_rekordbox_db(location, request.library, &root, &genres, groups)
}

/// Files with the same name (case ignored) in more than one Genre/Year folder, or genre for Commercial.
#[tauri::command]
fn find_duplicates(request: SortedRequest) -> Result<Vec<Vec<DuplicateCopy>>, String> {
    let root = PathBuf::from(&request.root);
    let mut genres = discover_genres(&root)?;
    genres.sort();
    let mut by_name: std::collections::BTreeMap<String, Vec<(String, String, PathBuf)>> =
        Default::default();
    for (genre, year, paths) in genre_year_tracks(request.library, &root, &genres)? {
        for path in paths {
            let name = path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase();
            by_name
                .entry(name)
                .or_default()
                .push((genre.clone(), year.clone(), path));
        }
    }
    // Tags are read only for the duplicates, not the whole library.
    Ok(by_name
        .into_values()
        .filter(|copies| match request.library {
            Library::Electronic => copies.len() > 1,
            Library::Commercial => copies.iter().any(|(genre, _, _)| *genre != copies[0].0),
        })
        .map(|copies| {
            copies
                .into_iter()
                .map(|(genre, year, path)| DuplicateCopy {
                    genre,
                    year,
                    track: track_info_from_path(&path),
                })
                .collect()
        })
        .collect())
}

/// Sorted MP3s without a star rating; other formats can't store one.
// async: reads the tags of every MP3 in the library, so it must not block the window.
#[tauri::command(async)]
fn find_unrated(request: SortedRequest) -> Result<Vec<DuplicateCopy>, String> {
    let root = PathBuf::from(&request.root);
    let mut genres = discover_genres(&root)?;
    genres.sort();
    let mut unrated = Vec::new();
    for (genre, year, paths) in genre_year_tracks(request.library, &root, &genres)? {
        for path in paths {
            if path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("mp3"))
                && file_stars(&path) == 0
            {
                unrated.push(DuplicateCopy {
                    genre: genre.clone(),
                    year: year.clone(),
                    track: track_info_from_path(&path),
                });
            }
        }
    }
    Ok(unrated)
}

/// Every MP3 in the library, incoming ones included, ordered by path.
// async: reads the tags of every MP3 in the library, so it must not block the window.
#[tauri::command(async)]
fn library_mp3s(request: ScanRequest) -> Vec<LibraryTrack> {
    let root = PathBuf::from(&request.root);
    let mut paths: Vec<PathBuf> = vinyl::library_files(&root)
        .filter(|path| {
            path.extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("mp3"))
        })
        .collect();
    paths.sort();
    paths
        .iter()
        .map(|path| LibraryTrack {
            location: path
                .parent()
                .and_then(|dir| dir.strip_prefix(&root).ok())
                .map(|dir| dir.to_string_lossy().to_string())
                .unwrap_or_default(),
            // The screen doesn't show the full tag list; leaving it out keeps the payload small.
            track: TrackInfo {
                tags: Vec::new(),
                ..track_info_from_path(path)
            },
        })
        .collect()
}

/// Playlist in each genre folder holding its 5-star tracks.
const FAVS_PLAYLIST: &str = "★ Alltime Favs";

/// Alltime Favs first, then by name (four-digit years oldest first).
fn genre_folder_order(a: &str, b: &str) -> std::cmp::Ordering {
    (a != FAVS_PLAYLIST, a).cmp(&(b != FAVS_PLAYLIST, b))
}

/// Imports the tracks into master.db and files them under folder / playlist as given in `groups`
/// (see `export_groups`), plus an Alltime Favs playlist per folder with its 5-star tracks.
/// Safe to rerun: known files, folders, playlists and memberships are reused.
/// Deletes year playlists under a genre on disk whose Year folder is gone or empty; for Commercial,
/// playlists of genre folders that are on disk but empty.
#[allow(clippy::too_many_lines)] // to be split up; do not add to it
fn write_rekordbox_db(
    location: rbl_db::LibraryLocation,
    library: Library,
    root: &Path,
    genres: &[String],
    groups: Vec<TrackGroup>,
) -> Result<ExportDbResult, String> {
    use rbl_db::write::{ImportOutcome, Writer, ATTRIBUTE_FOLDER, ATTRIBUTE_PLAYLIST, ROOT};
    let err = |e: rbl_db::DbError| e.to_string();
    // rbl-db hands out its rusqlite connection; that crate is not a direct dependency here.
    fn sql(e: impl std::fmt::Display) -> String {
        e.to_string()
    }

    // Refuses while rekordbox runs; backs master.db up before the first write.
    let mut writer =
        Writer::open(location, root.join("_BACKUP_ORGANIZE").join("rekordbox-db")).map_err(err)?;
    let mut result = ExportDbResult::default();

    // Names are matched whatever they belong to. Stop before the first write if one is taken by
    // something else, instead of failing halfway.
    let kind_of = |id: &str| -> Result<i64, String> {
        let connection = writer.library().connection();
        connection
            .query_row(
                "SELECT Attribute FROM djmdPlaylist WHERE ID = ?1",
                [id],
                |r| r.get(0),
            )
            .map_err(sql)
    };
    for (folder_name, playlist_name, _) in &groups {
        let Some(folder) = writer.child_named(ROOT, folder_name).map_err(err)? else {
            continue;
        };
        if kind_of(&folder)? != ATTRIBUTE_FOLDER {
            return Err(format!("rekordbox has a playlist \"{folder_name}\" where the export needs a folder. Rename it in rekordbox and export again."));
        }
        for name in [playlist_name, FAVS_PLAYLIST] {
            if let Some(id) = writer.child_named(&folder, name).map_err(err)? {
                if kind_of(&id)? != ATTRIBUTE_PLAYLIST {
                    return Err(format!("\"{folder_name}/{name}\" in rekordbox is a folder or smart playlist, but the export needs a playlist there. Rename it in rekordbox and export again."));
                }
            }
        }
    }

    // Import matches by exact path, so a file moved/renamed/deleted under the root leaves a row
    // pointing nowhere and its new path becomes a second track. Point such a row at the one
    // unimported file of the same name (keeps cues and memberships), otherwise drop it. Of several
    // such files the one sharing the most parent folders wins, so a renamed genre keeps its rows.
    // The is_dir guard keeps an unmounted root from looking like every file was deleted.
    if root.is_dir() {
        let rows: Vec<(String, String)> = writer
            .library()
            .connection()
            .prepare(
                "SELECT ID, COALESCE(FolderPath, '') FROM djmdContent WHERE rb_local_deleted = 0",
            )
            .and_then(|mut stmt| {
                stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                    .collect::<Result<Vec<_>, _>>()
            })
            .map_err(sql)?;
        let on_disk: HashSet<&Path> = groups
            .iter()
            .flat_map(|(_, _, paths)| paths)
            .map(PathBuf::as_path)
            .collect();
        let lowercase = |path: &Path| path.to_string_lossy().to_lowercase();
        let by_lowercase: HashMap<String, &Path> = on_disk
            .iter()
            .map(|path| (lowercase(path), *path))
            .collect();
        let mut gone = Vec::new();
        for (id, stored) in rows {
            let stored = Path::new(&stored);
            if !stored.starts_with(root) {
                continue;
            }
            // Unreadable is not gone.
            if stored.try_exists().unwrap_or(true) {
                // Still found after a rename from "pop" to "Pop", but the import compares the spelling.
                if let Some(path) = by_lowercase
                    .get(&lowercase(stored))
                    .filter(|_| !on_disk.contains(stored))
                {
                    if writer.track_id_at(path).map_err(err)?.is_none() {
                        writer.relocate(&id, path).map_err(err)?;
                        result.relocated_count += 1;
                    }
                }
                continue;
            }
            let shared_folders = |path: &Path| {
                path.components()
                    .rev()
                    .zip(stored.components().rev())
                    .take_while(|(a, b)| a == b)
                    .count()
            };
            let mut candidates = Vec::new();
            for (_, _, paths) in &groups {
                for path in paths.iter().filter(|p| p.file_name() == stored.file_name()) {
                    if writer.track_id_at(path).map_err(err)?.is_none() {
                        candidates.push(path);
                    }
                }
            }
            let best = candidates.iter().map(|path| shared_folders(path)).max();
            candidates.retain(|path| Some(shared_folders(path)) == best);
            if let [path] = candidates[..] {
                writer.relocate(&id, path).map_err(err)?;
                result.relocated_count += 1;
            } else {
                gone.push(id);
            }
        }
        if !gone.is_empty() {
            writer.delete_tracks(&gone).map_err(err)?;
            result.removed_count = gone.len();
        }
    }
    let on_disk: HashSet<(String, String)> = groups
        .iter()
        .map(|(folder, playlist, _)| (folder.clone(), playlist.clone()))
        .collect();
    // Folder name, its rekordbox id and the track ids filed under it this run.
    let mut folder_tracks: Vec<(String, String, Vec<String>)> = Vec::new();

    for (folder_name, playlist_name, paths) in groups {
        let mut ids = Vec::new();
        for (path, outcome) in paths.iter().zip(writer.import_files(&paths).map_err(err)?) {
            match outcome {
                ImportOutcome::Added(id) => {
                    result.added_count += 1;
                    // The file's stars go in once, on import; afterwards rekordbox/rbxport own the rating.
                    let stars = file_stars(path);
                    if stars > 0 {
                        writer.set_rating(&id, stars).map_err(err)?;
                    }
                    ids.push(id);
                }
                ImportOutcome::Existing(id) => {
                    result.existing_count += 1;
                    ids.push(id);
                }
                ImportOutcome::Refused(reason) => {
                    result.refused.push(format!("{}: {reason}", path.display()))
                }
            }
        }
        if ids.is_empty() {
            continue;
        }

        let folder = match writer.child_named(ROOT, &folder_name).map_err(err)? {
            Some(id) => id,
            None => writer.create_folder(&folder_name, ROOT).map_err(err)?,
        };
        let playlist = match writer.child_named(&folder, &playlist_name).map_err(err)? {
            Some(id) => id,
            None => writer
                .create_playlist(&playlist_name, &folder)
                .map_err(err)?,
        };
        // Exactly what is on disk, so a track moved to another folder leaves the playlist.
        writer.set_tracks(&playlist, &ids).map_err(err)?;
        result.playlist_count += 1;
        match folder_tracks
            .iter_mut()
            .find(|(name, _, _)| *name == folder_name)
        {
            Some((_, _, all)) => all.extend(ids),
            None => folder_tracks.push((folder_name, folder, ids)),
        }
    }

    for (_, folder, ids) in &folder_tracks {
        let mut favs = Vec::new();
        for id in ids {
            let stars: i64 = writer
                .library()
                .connection()
                .query_row(
                    "SELECT COALESCE(Rating, 0) FROM djmdContent WHERE ID = ?1",
                    [id],
                    |r| r.get(0),
                )
                .map_err(sql)?;
            if stars == 5 {
                favs.push(id.clone());
            }
        }

        let existing = writer.child_named(folder, FAVS_PLAYLIST).map_err(err)?;
        if let Some(keep) = &existing {
            // Earlier versions created a new Alltime Favs on every export; drop those copies.
            let copies: Vec<String> = writer
                .library()
                .connection()
                .prepare(
                    "SELECT ID FROM djmdPlaylist
                     WHERE ParentID = ?1 AND Name = ?2 AND ID != ?3 AND Attribute = ?4 AND rb_local_deleted = 0",
                )
                .and_then(|mut stmt| {
                    stmt.query_map((folder, FAVS_PLAYLIST, keep, ATTRIBUTE_PLAYLIST), |r| r.get(0))?
                        .collect::<Result<Vec<_>, _>>()
                })
                .map_err(sql)?;
            for id in copies {
                writer.delete_playlist(&id).map_err(err)?;
            }
        }
        let playlist = match existing {
            Some(id) => Some(id),
            None if favs.is_empty() => None,
            None => Some(writer.create_playlist(FAVS_PLAYLIST, folder).map_err(err)?),
        };
        if let Some(playlist) = playlist {
            let members: Vec<String> = writer
                .library()
                .connection()
                .prepare(
                    "SELECT ContentID FROM djmdSongPlaylist
                     WHERE PlaylistID = ?1 AND rb_local_deleted = 0",
                )
                .and_then(|mut stmt| {
                    stmt.query_map([&playlist], |r| r.get(0))?
                        .collect::<Result<Vec<_>, _>>()
                })
                .map_err(sql)?;
            // No longer 5 stars, or no longer filed under this folder on disk.
            let gone: Vec<String> = members
                .into_iter()
                .filter(|id| !favs.contains(id))
                .collect();
            if !gone.is_empty() {
                writer.remove_tracks(&playlist, &gone).map_err(err)?;
            }
            if !favs.is_empty() {
                writer.add_tracks(&playlist, &favs).map_err(err)?;
            }
            result.favorite_count += favs.len();
        }

        // New playlists are appended; reorder so they land in place.
        writer
            .sort_children_with_undo(folder, genre_folder_order)
            .map_err(err)?;
    }

    // Only plain playlists named like a year (Commercial: like a genre): hand-made playlists and smart lists stay.
    let commercial = [COMMERCIAL_FOLDER.to_string()];
    let folder_names = if library == Library::Commercial {
        &commercial[..]
    } else {
        genres
    };
    for folder_name in folder_names {
        let Some(folder) = writer.child_named(ROOT, folder_name).map_err(err)? else {
            continue;
        };
        let stale = writer
            .library()
            .connection()
            .prepare(
                "SELECT ID, Name FROM djmdPlaylist
                 WHERE ParentID = ?1 AND Attribute = ?2 AND rb_local_deleted = 0",
            )
            .and_then(|mut stmt| {
                stmt.query_map((&folder, ATTRIBUTE_PLAYLIST), |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                })?
                .collect::<Result<Vec<_>, _>>()
            })
            .map_err(sql)?
            .into_iter()
            .filter(|(_, name)| {
                let ours = match library {
                    Library::Electronic => is_valid_year(name),
                    Library::Commercial => genres.contains(name),
                };
                ours && !on_disk.contains(&(folder_name.clone(), name.clone()))
            })
            .collect::<Vec<_>>();
        for (id, _) in stale {
            writer.delete_playlist(&id).map_err(err)?;
            result.deleted_count += 1;
        }
    }

    Ok(result)
}

fn build_rekordbox_xml(known_tracks: &[TrackInfo], playlists: &[Playlist]) -> String {
    let mut output = String::new();
    output.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    output.push_str("<DJ_PLAYLISTS Version=\"1.0.0\">\n");
    output.push_str("  <PRODUCT Name=\"Cratekeeper\" Version=\"0.1.0\"/>\n");
    output.push_str("  <COLLECTION Entries=\"");
    output.push_str(&known_tracks.len().to_string());
    output.push_str("\">\n");

    for (idx, track) in known_tracks.iter().enumerate() {
        let location = format!("file://localhost{}", escape_xml(&track.path));
        output.push_str("    <TRACK TrackID=\"");
        output.push_str(&(idx + 1).to_string());
        output.push_str("\" Name=\"");
        let name = track.title.as_deref().unwrap_or_else(|| {
            track
                .file_name
                .strip_suffix(&format!(".{}", track.extension))
                .unwrap_or(&track.file_name)
        });
        output.push_str(&escape_xml(name));
        output.push('"');
        for (attribute, value) in [
            ("Artist", track.artist.as_deref()),
            ("Album", track.album.as_deref()),
            ("Genre", track.genre.as_deref()),
            ("Year", track.year.as_deref()),
            ("AverageBpm", track.bpm.as_deref()),
            ("Tonality", track.musical_key.as_deref()),
        ] {
            if let Some(value) = value.filter(|value| !value.trim().is_empty()) {
                output.push(' ');
                output.push_str(attribute);
                output.push_str("=\"");
                output.push_str(&escape_xml(value));
                output.push('"');
            }
        }
        output.push_str(" Location=\"");
        output.push_str(&location);
        output.push_str("\"/>\n");
    }

    output.push_str("  </COLLECTION>\n");
    output.push_str("  <PLAYLISTS>\n");
    output.push_str("    <NODE Type=\"0\" Name=\"ROOT\" Count=\"");

    let genre_count = playlists
        .iter()
        .map(|(genre, _, _)| genre.clone())
        .collect::<HashSet<_>>()
        .len();
    output.push_str(&genre_count.to_string());
    output.push_str("\">\n");

    let mut by_genre: Vec<GenrePlaylists> = Vec::new();
    for (genre, year, ids) in playlists {
        if let Some((_, existing)) = by_genre.iter_mut().find(|(g, _)| g == genre) {
            existing.push((year.clone(), ids.clone()));
        } else {
            by_genre.push((genre.clone(), vec![(year.clone(), ids.clone())]));
        }
    }

    for (genre, mut year_playlists) in by_genre {
        year_playlists.sort_by(|(left, _), (right, _)| left.cmp(right));
        output.push_str("      <NODE Type=\"0\" Name=\"");
        output.push_str(&escape_xml(&genre));
        output.push_str("\" Count=\"");
        output.push_str(&year_playlists.len().to_string());
        output.push_str("\">\n");

        for (year, ids) in year_playlists {
            output.push_str("        <NODE Type=\"1\" Name=\"");
            output.push_str(&escape_xml(&year));
            output.push_str("\" KeyType=\"0\" Entries=\"");
            output.push_str(&ids.len().to_string());
            output.push_str("\">\n");
            for id in ids {
                output.push_str("          <TRACK Key=\"");
                output.push_str(&id.to_string());
                output.push_str("\"/>\n");
            }
            output.push_str("        </NODE>\n");
        }
        output.push_str("      </NODE>\n");
    }

    output.push_str("    </NODE>\n");
    output.push_str("  </PLAYLISTS>\n");
    output.push_str("</DJ_PLAYLISTS>\n");

    output
}

fn find_incoming_dir(root: &Path) -> Result<PathBuf, String> {
    for candidate in INCOMING_CANDIDATES {
        let path = root.join(candidate);
        if path.is_dir() {
            return Ok(path);
        }
    }
    Err("No incoming folder found. Expected 00 New or 00_NEW_IN.".to_string())
}

fn discover_genres(root: &Path) -> Result<Vec<String>, String> {
    let entries = fs::read_dir(root).map_err(|e| e.to_string())?;
    let mut genres = Vec::new();

    for entry in entries.filter_map(Result::ok) {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.')
            || SKIP_TOP_LEVEL
                .iter()
                .any(|skip| skip.eq_ignore_ascii_case(&name))
        {
            continue;
        }
        if name.starts_with('_') {
            continue;
        }
        if is_app_workspace_dir(&path) {
            continue;
        }
        genres.push(name);
    }
    Ok(genres)
}

fn is_app_workspace_dir(path: &Path) -> bool {
    path.join("src-tauri").is_dir()
}

fn track_info_from_path(path: &Path) -> TrackInfo {
    let metadata = fs::metadata(path).ok();
    let created_epoch = metadata
        .as_ref()
        .and_then(|m| m.created().ok())
        .or_else(|| metadata.as_ref().and_then(|m| m.modified().ok()))
        .and_then(systemtime_to_epoch)
        .unwrap_or(0);
    let modified_epoch = metadata
        .as_ref()
        .and_then(|m| m.modified().ok())
        .and_then(systemtime_to_epoch)
        .unwrap_or(0);

    let file_name = path
        .file_name()
        .map(|v| v.to_string_lossy().to_string())
        .unwrap_or_else(|| "unknown".to_string());

    let extension = path
        .extension()
        .map(|v| v.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    let mut info = TrackInfo {
        path: path.to_string_lossy().to_string(),
        file_name,
        extension,
        size_bytes: metadata.map(|m| m.len()).unwrap_or(0),
        created_epoch,
        modified_epoch,
        duration_seconds: None,
        bitrate_kbps: None,
        title: None,
        artist: None,
        album: None,
        genre: None,
        year: None,
        bpm: None,
        musical_key: None,
        rating: file_stars(path),
        tags: Vec::new(),
    };

    if let Ok(tagged_file) = Probe::open(path).and_then(|probe| probe.read()) {
        info.duration_seconds = Some(tagged_file.properties().duration().as_secs_f64());
        info.bitrate_kbps = tagged_file.properties().audio_bitrate();
        let mut seen_tags = HashSet::new();

        for tag in tagged_file.tags() {
            if info.title.is_none() {
                info.title = tag.title().map(|v| v.to_string());
            }
            if info.artist.is_none() {
                info.artist = tag.artist().map(|v| v.to_string());
            }
            if info.album.is_none() {
                info.album = tag.album().map(|v| v.to_string());
            }
            if info.genre.is_none() {
                info.genre = tag.genre().map(|v| v.to_string());
            }
            if info.year.is_none() {
                info.year = tag.year().map(|v| v.to_string());
            }

            if info.bpm.is_none() {
                // lofty maps ID3 TBPM / MP4 tmpo to IntegerBpm, not Bpm
                info.bpm = tag
                    .get_string(&ItemKey::Bpm)
                    .or_else(|| tag.get_string(&ItemKey::IntegerBpm))
                    .map(|v| v.to_string());
            }
            if info.musical_key.is_none() {
                info.musical_key = tag.get_string(&ItemKey::InitialKey).map(|v| v.to_string());
            }

            for item in tag.items() {
                let key = format!("{:?}", item.key());
                let value = item
                    .value()
                    .text()
                    .or_else(|| item.value().locator())
                    .map(|v| v.to_string())
                    .unwrap_or_default();
                if value.trim().is_empty() {
                    continue;
                }
                if seen_tags.insert((key.clone(), value.clone())) {
                    info.tags.push(TagField { key, value });
                }
            }
        }
    }

    info
}

/// POPM byte per star count, the Windows Media Player scale most players read.
const POPM_BY_STARS: [u8; 6] = [0, 1, 64, 128, 196, 255];
const POPM_EMAIL: &str = "Windows Media Player 9 Series";

fn popm_stars(rating: u8) -> u8 {
    match rating {
        0 => 0,
        1..=63 => 1,
        64..=127 => 2,
        128..=195 => 3,
        196..=254 => 4,
        255 => 5,
    }
}

/// ID3v2 POPM (raw frame) or a text rating: 0–5 as stars, else 0–100.
fn stars_from_tag(value: &ItemValue) -> Option<u8> {
    match value {
        ItemValue::Binary(bytes) => {
            let popm = PopularimeterFrame::parse(&mut &bytes[..], FrameFlags::default()).ok()?;
            Some(popm_stars(popm.rating))
        }
        ItemValue::Text(text) => {
            let n: u32 = text.trim().parse().ok()?;
            Some(if n <= 5 {
                n as u8
            } else {
                ((n + 10) / 20).min(5) as u8
            })
        }
        _ => None,
    }
}

fn file_stars(path: &Path) -> u8 {
    // lofty's generic Tag leaves POPM out, so MP3s are read through the ID3v2 tag itself.
    if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("mp3"))
    {
        return fs::File::open(path)
            .ok()
            .and_then(|mut f| MpegFile::read_from(&mut f, ParseOptions::new()).ok())
            .and_then(|file| {
                file.id3v2()?.into_iter().find_map(|frame| match frame {
                    Frame::Popularimeter(popm) => Some(popm_stars(popm.rating)),
                    _ => None,
                })
            })
            .unwrap_or(0);
    }
    Probe::open(path)
        .and_then(|probe| probe.read())
        .ok()
        .and_then(|file| {
            file.tags().iter().find_map(|tag| {
                tag.get(&ItemKey::Popularimeter)
                    .and_then(|item| stars_from_tag(item.value()))
            })
        })
        .unwrap_or(0)
}

/// rekordbox's 3-band overview (`PWV6`, 1,200 columns of low/mid/high) for the player, computed the way rbxport does.
#[tauri::command]
async fn track_waveform(path: String) -> Result<Vec<u8>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        three_band_overview(Path::new(&path)).map_err(|e| format!("Could not draw waveform: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn three_band_overview(path: &Path) -> Result<Vec<u8>, symphonia::core::errors::Error> {
    use symphonia::core::audio::SampleBuffer;
    use symphonia::core::errors::Error;
    use symphonia::core::io::MediaSourceStream;
    use symphonia::core::probe::Hint;

    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let source = MediaSourceStream::new(Box::new(fs::File::open(path)?), Default::default());
    let mut format = symphonia::default::get_probe()
        .format(&hint, source, &Default::default(), &Default::default())?
        .format;
    let track = format
        .default_track()
        .ok_or(Error::Unsupported("no audio track"))?;
    let track_id = track.id;
    let mut decoder =
        symphonia::default::get_codecs().make(&track.codec_params, &Default::default())?;
    let mut creator = None;
    let mut frames = Vec::new();
    loop {
        let packet = match format.next_packet() {
            Ok(packet) => packet,
            Err(Error::IoError(e)) if e.kind() == ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(e),
        };
        if packet.track_id() != track_id {
            continue;
        }
        let decoded = match decoder.decode(&packet) {
            Ok(decoded) => decoded,
            Err(Error::DecodeError(_)) => continue, // a corrupt frame, skip it like players do
            Err(e) => return Err(e),
        };
        let spec = *decoded.spec();
        let channels = spec.channels.count().max(1);
        let mut samples = SampleBuffer::<i16>::new(decoded.capacity() as u64, spec);
        samples.copy_interleaved_ref(decoded);
        frames.clear();
        frames.extend(
            samples
                .samples()
                .chunks_exact(channels)
                .map(|f| [f[0], f[channels.min(2) - 1]]),
        );
        creator
            .get_or_insert_with(|| rbl_analysis::wave_creator::WaveCreator::new(spec.rate))
            .push(&frames);
    }
    let creator = creator.ok_or(Error::Unsupported("no audio decoded"))?;
    Ok(creator.finish().pwv6)
}

#[tauri::command]
fn set_track_rating(request: RatingRequest) -> Result<u8, String> {
    let path = Path::new(&request.path);
    if request.stars > 5 {
        return Err("Rating must be 0 to 5 stars.".to_string());
    }
    // shortcut: MP3 only, via the ID3v2 API that keeps every other frame (cues, Serato data); add per-format writers if other formats need ratings.
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("mp3"))
    {
        return Err("Star ratings can only be saved to MP3 files.".to_string());
    }
    write_mp3_rating(path, request.stars).map_err(|e| format!("Could not save rating: {e}"))?;
    Ok(request.stars)
}

fn write_mp3_rating(path: &Path, stars: u8) -> lofty::error::Result<()> {
    let mut file = MpegFile::read_from(&mut fs::File::open(path)?, ParseOptions::new())?;
    let mut tag = file.remove_id3v2().unwrap_or_default();
    tag.retain(|frame| frame.id_str() != "POPM");
    if stars > 0 {
        tag.insert(Frame::Popularimeter(PopularimeterFrame::new(
            POPM_EMAIL.to_string(),
            POPM_BY_STARS[stars as usize],
            0,
        )));
    }
    file.set_id3v2(tag);
    file.save_to_path(path, WriteOptions::default())
}

fn is_valid_year(value: &str) -> bool {
    value.len() == 4 && value.chars().all(|ch| ch.is_ascii_digit())
}

fn escape_lucene(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for ch in value.chars() {
        if "+-&|!(){}[]^\"~*?:\\/".contains(ch) {
            escaped.push('\\');
        }
        escaped.push(ch);
    }
    escaped
}

fn unique_candidate(target_path: &Path) -> PathBuf {
    if !target_path.exists() {
        return target_path.to_path_buf();
    }

    let parent = target_path
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_default();
    let stem = target_path
        .file_stem()
        .map(|v| v.to_string_lossy().to_string())
        .unwrap_or_else(|| "track".to_string());
    let ext = target_path
        .extension()
        .map(|v| v.to_string_lossy().to_string())
        .unwrap_or_default();

    let mut idx = 1;
    loop {
        let candidate = if ext.is_empty() {
            parent.join(format!("{} ({})", stem, idx))
        } else {
            parent.join(format!("{} ({}).{}", stem, idx, ext))
        };

        if !candidate.exists() {
            return candidate;
        }
        idx += 1;
    }
}

fn is_supported_media(path: &Path) -> bool {
    path.extension()
        .map(|ext| {
            let lower = ext.to_string_lossy().to_lowercase();
            MEDIA_EXTENSIONS.contains(&lower.as_str())
        })
        .unwrap_or(false)
}

fn escape_xml(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn systemtime_to_epoch(ts: SystemTime) -> Option<i64> {
    ts.duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs() as i64)
}

#[allow(clippy::expect_used)] // nothing to recover to when the app cannot start
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            detect_library_root,
            check_library_root,
            create_incoming_dir,
            scan_library,
            create_genre,
            plan_move,
            lookup_release_year,
            execute_move,
            undo_move,
            delete_track,
            export_rekordbox_xml,
            export_rekordbox_db,
            find_duplicates,
            find_unrated,
            library_mp3s,
            set_track_rating,
            track_waveform,
            backup::backup_library,
            vinyl::vinyl_tools,
            vinyl::vinyl_has_token,
            vinyl::vinyl_set_token,
            vinyl::vinyl_clear_token,
            vinyl::vinyl_search,
            vinyl::vinyl_create_draft,
            vinyl::vinyl_list_drafts,
            vinyl::vinyl_save_draft,
            vinyl::vinyl_delete_draft,
            vinyl::vinyl_audio_inputs,
            vinyl::vinyl_record_start,
            vinyl::vinyl_record_stop,
            vinyl::vinyl_cut,
            vinyl::vinyl_finish,
            vinyl::vinyl_records,
            vinyl::vinyl_delete_record,
            vinyl::vinyl_stickers,
            vinyl::vinyl_mark_printed
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
#[allow(clippy::too_many_lines)]
mod tests {
    use super::*;

    #[test]
    fn rekordbox_xml_includes_embedded_track_metadata() {
        let tracks = vec![TrackInfo {
            path: "/Music/Artist - Track.mp3".to_string(),
            file_name: "Artist - Track.mp3".to_string(),
            extension: "mp3".to_string(),
            size_bytes: 0,
            created_epoch: 0,
            modified_epoch: 0,
            duration_seconds: None,
            bitrate_kbps: None,
            title: Some("Track".to_string()),
            artist: Some("Artist".to_string()),
            album: Some("Album".to_string()),
            genre: Some("House".to_string()),
            year: Some("2026".to_string()),
            bpm: Some("128".to_string()),
            musical_key: Some("8A".to_string()),
            rating: 0,
            tags: Vec::new(),
        }];

        let xml = build_rekordbox_xml(
            &tracks,
            &[("House".to_string(), "2026".to_string(), vec![1])],
        );

        assert!(xml.contains("Name=\"Track\""));
        assert!(xml.contains("Artist=\"Artist\""));
        assert!(xml.contains("Album=\"Album\""));
        assert!(xml.contains("Genre=\"House\""));
        assert!(xml.contains("Year=\"2026\""));
        assert!(xml.contains("AverageBpm=\"128\""));
        assert!(xml.contains("Tonality=\"8A\""));
    }

    #[test]
    fn rekordbox_xml_orders_year_playlists_ascending() {
        let xml = build_rekordbox_xml(
            &[],
            &[
                ("House".to_string(), "2024".to_string(), vec![2]),
                ("House".to_string(), "1999".to_string(), vec![1]),
            ],
        );

        assert!(xml.find("Name=\"1999\"").unwrap() < xml.find("Name=\"2024\"").unwrap());
    }

    #[test]
    fn three_band_overview_has_1200_columns() {
        let path =
            std::env::temp_dir().join(format!("cratekeeper-wave-{}.wav", std::process::id()));
        // One second of a 440 Hz tone, 16-bit stereo, so every band has something to show.
        let frames: Vec<i16> = (0..44_100)
            .flat_map(|i| {
                let v =
                    ((i as f64 * 440.0 * std::f64::consts::TAU / 44_100.0).sin() * 12_000.0) as i16;
                [v, v]
            })
            .collect();
        let data_len = (frames.len() * 2) as u32;
        let mut wav = Vec::new();
        wav.extend(b"RIFF");
        wav.extend((36 + data_len).to_le_bytes());
        wav.extend(b"WAVEfmt ");
        wav.extend(16u32.to_le_bytes());
        wav.extend(1u16.to_le_bytes());
        wav.extend(2u16.to_le_bytes());
        wav.extend(44_100u32.to_le_bytes());
        wav.extend((44_100u32 * 4).to_le_bytes());
        wav.extend(4u16.to_le_bytes());
        wav.extend(16u16.to_le_bytes());
        wav.extend(b"data");
        wav.extend(data_len.to_le_bytes());
        frames.iter().for_each(|s| wav.extend(s.to_le_bytes()));
        fs::write(&path, wav).unwrap();

        let bands = three_band_overview(&path).unwrap();
        fs::remove_file(&path).unwrap();
        assert_eq!(bands.len(), 1200 * 3);
        assert!(bands.iter().any(|&b| b > 0));
    }

    #[test]
    fn app_bundles_are_not_genres() {
        let root = std::env::temp_dir().join(format!("cratekeeper-test-{}", std::process::id()));
        fs::create_dir_all(root.join("Genre Sorter.app")).unwrap();
        fs::create_dir_all(root.join("Cratekeeper.app")).unwrap();
        fs::create_dir_all(root.join("Techno")).unwrap();

        assert_eq!(discover_genres(&root).unwrap(), vec!["Techno"]);

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn rekordbox_db_export_files_tracks_and_reruns_cleanly() {
        let dir = std::env::temp_dir().join(format!("cratekeeper-db-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("db")).unwrap();
        let location = rbl_db::fixture::build(&dir.join("db"), Default::default()).unwrap();

        // Minimal valid 16-bit mono PCM WAV with one second of silence.
        let write_wav = |year: &str| {
            let track = dir.join("House").join(year).join("track.wav");
            fs::create_dir_all(track.parent().unwrap()).unwrap();
            let data_len: u32 = 44_100 * 2;
            let mut wav = Vec::new();
            wav.extend(b"RIFF");
            wav.extend((36 + data_len).to_le_bytes());
            wav.extend(b"WAVEfmt ");
            wav.extend(16u32.to_le_bytes());
            wav.extend(1u16.to_le_bytes());
            wav.extend(1u16.to_le_bytes());
            wav.extend(44_100u32.to_le_bytes());
            wav.extend((44_100u32 * 2).to_le_bytes());
            wav.extend(2u16.to_le_bytes());
            wav.extend(16u16.to_le_bytes());
            wav.extend(b"data");
            wav.extend(data_len.to_le_bytes());
            wav.resize(wav.len() + data_len as usize, 0);
            fs::write(&track, wav).unwrap();
        };
        write_wav("2024");

        let genres = ["House".to_string()];
        let groups = || genre_year_tracks(Library::Electronic, &dir, &genres).unwrap();
        let backup = dir.join("backup");

        let first = write_rekordbox_db(
            location.clone(),
            Library::Electronic,
            &dir,
            &genres,
            groups(),
        )
        .unwrap();
        assert_eq!(first.refused, Vec::<String>::new());
        assert_eq!(
            (
                first.added_count,
                first.existing_count,
                first.playlist_count
            ),
            (1, 0, 1)
        );

        let second = write_rekordbox_db(
            location.clone(),
            Library::Electronic,
            &dir,
            &genres,
            groups(),
        )
        .unwrap();
        assert_eq!((second.added_count, second.existing_count), (0, 1));

        let writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
        let folder = writer
            .child_named(rbl_db::write::ROOT, "House")
            .unwrap()
            .unwrap();
        let playlist = writer.child_named(&folder, "2024").unwrap().unwrap();
        let members: i64 = writer
            .library()
            .connection()
            .query_row(
                "SELECT COUNT(*) FROM djmdSongPlaylist WHERE PlaylistID = ?1 AND rb_local_deleted = 0",
                [&playlist],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(members, 1, "rerun must not add the track twice");
        drop(writer);

        // An older year exported on a later run must still come first.
        write_wav("2019");
        write_rekordbox_db(
            location.clone(),
            Library::Electronic,
            &dir,
            &genres,
            groups(),
        )
        .unwrap();
        let mut writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
        let years: Vec<String> = writer
            .library()
            .connection()
            .prepare("SELECT Name FROM djmdPlaylist WHERE ParentID = ?1 AND rb_local_deleted = 0 ORDER BY Seq")
            .unwrap()
            .query_map([&folder], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(years, ["2019", "2024"]);

        // A Year folder gone from disk deletes its playlist; hand-made playlists stay.
        writer.create_playlist("Favorites", &folder).unwrap();
        drop(writer);
        fs::remove_dir_all(dir.join("House").join("2019")).unwrap();
        let third = write_rekordbox_db(
            location.clone(),
            Library::Electronic,
            &dir,
            &genres,
            groups(),
        )
        .unwrap();
        assert_eq!((third.deleted_count, third.removed_count), (1, 1));
        let writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
        assert!(writer.child_named(&folder, "2019").unwrap().is_none());
        assert!(writer.child_named(&folder, "2024").unwrap().is_some());
        assert!(writer.child_named(&folder, "Favorites").unwrap().is_some());
        assert!(
            writer
                .child_named(&folder, FAVS_PLAYLIST)
                .unwrap()
                .is_none(),
            "no favs yet"
        );

        // A 5-star track lands in Alltime Favs, at the top; dropping below 5 takes it out.
        let track = dir.join("House").join("2024").join("track.wav");
        let mut writer = writer;
        let id = writer.track_id_at(&track).unwrap().unwrap();
        writer.set_rating(&id, 5).unwrap();
        drop(writer);
        let fourth = write_rekordbox_db(
            location.clone(),
            Library::Electronic,
            &dir,
            &genres,
            groups(),
        )
        .unwrap();
        assert_eq!(fourth.favorite_count, 1);
        let mut writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
        let names = |writer: &rbl_db::write::Writer| -> Vec<String> {
            writer
                .library()
                .connection()
                .prepare("SELECT Name FROM djmdPlaylist WHERE ParentID = ?1 AND rb_local_deleted = 0 ORDER BY Seq")
                .unwrap()
                .query_map([&folder], |r| r.get(0))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap()
        };
        assert_eq!(names(&writer), [FAVS_PLAYLIST, "2024", "Favorites"]);
        let favs = writer.child_named(&folder, FAVS_PLAYLIST).unwrap().unwrap();
        let fav_members = |writer: &rbl_db::write::Writer| -> i64 {
            writer
                .library()
                .connection()
                .query_row(
                    "SELECT COUNT(*) FROM djmdSongPlaylist WHERE PlaylistID = ?1 AND rb_local_deleted = 0",
                    [&favs],
                    |r| r.get(0),
                )
                .unwrap()
        };
        assert_eq!(fav_members(&writer), 1);

        // Rerunning with the track still at 5 stars reuses the playlist and drops stray copies.
        writer.create_playlist(FAVS_PLAYLIST, &folder).unwrap();
        drop(writer);
        write_rekordbox_db(
            location.clone(),
            Library::Electronic,
            &dir,
            &genres,
            groups(),
        )
        .unwrap();
        let mut writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
        assert_eq!(names(&writer), [FAVS_PLAYLIST, "2024", "Favorites"]);
        assert_eq!(fav_members(&writer), 1);

        writer.set_rating(&id, 3).unwrap();
        drop(writer);
        write_rekordbox_db(
            location.clone(),
            Library::Electronic,
            &dir,
            &genres,
            groups(),
        )
        .unwrap();
        let writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
        assert_eq!(fav_members(&writer), 0);
        drop(writer);

        // A file moved to another Year keeps its row (cues, history) instead of becoming a second track.
        fs::create_dir_all(dir.join("House").join("2023")).unwrap();
        let moved = dir.join("House").join("2023").join("track.wav");
        fs::rename(&track, &moved).unwrap();
        let fifth = write_rekordbox_db(
            location.clone(),
            Library::Electronic,
            &dir,
            &genres,
            groups(),
        )
        .unwrap();
        assert_eq!(
            (
                fifth.relocated_count,
                fifth.removed_count,
                fifth.added_count
            ),
            (1, 0, 0)
        );
        let writer = rbl_db::write::Writer::open(location, &backup).unwrap();
        assert_eq!(writer.track_id_at(&moved).unwrap(), Some(id));

        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn duplicates_are_same_file_names_across_genre_year_folders() {
        let root = std::env::temp_dir().join(format!("cratekeeper-dupes-{}", std::process::id()));
        for (dir, name) in [
            ("House/2024", "a.mp3"),
            ("Techno/2023", "A.mp3"),
            ("House/2024", "b.mp3"),
        ] {
            fs::create_dir_all(root.join(dir)).unwrap();
            fs::write(root.join(dir).join(name), b"").unwrap();
        }
        let groups = find_duplicates(SortedRequest {
            library: Library::Electronic,
            root: root.to_string_lossy().to_string(),
        })
        .unwrap();
        let found: Vec<Vec<(String, String)>> = groups
            .iter()
            .map(|g| {
                g.iter()
                    .map(|c| (c.genre.clone(), c.year.clone()))
                    .collect()
            })
            .collect();
        assert_eq!(
            found,
            [[
                ("House".to_string(), "2024".to_string()),
                ("Techno".to_string(), "2023".to_string())
            ]]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn unrated_lists_only_sorted_mp3s_without_stars() {
        let root = std::env::temp_dir().join(format!("cratekeeper-unrated-{}", std::process::id()));
        let mut frame = vec![0xFF, 0xFB, 0x90, 0x64];
        frame.resize(417, 0);
        for file in [
            "House/2024/rated.mp3",
            "House/2024/unrated.MP3",
            "House/2024/other.wav",
            "00 New/new.mp3",
        ] {
            let path = root.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, frame.repeat(20)).unwrap();
        }
        write_mp3_rating(&root.join("House/2024/rated.mp3"), 3).unwrap();

        let found = find_unrated(SortedRequest {
            library: Library::Electronic,
            root: root.to_string_lossy().to_string(),
        })
        .unwrap();
        let names: Vec<_> = found
            .iter()
            .map(|c| {
                (
                    c.genre.as_str(),
                    c.year.as_str(),
                    c.track.file_name.as_str(),
                )
            })
            .collect();
        assert_eq!(names, [("House", "2024", "unrated.MP3")]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn library_lists_every_mp3_by_folder_without_the_trash() {
        let root = std::env::temp_dir().join(format!("cratekeeper-library-{}", std::process::id()));
        for file in [
            "House/2024/b.MP3",
            "House/2024/a.mp3",
            "House/2024/c.wav",
            "00 New/new.mp3",
            "_BACKUP_ORGANIZE/_TRASH/gone.mp3",
        ] {
            let path = root.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, b"").unwrap();
        }
        let found = library_mp3s(ScanRequest {
            root: root.to_string_lossy().to_string(),
        });
        let names: Vec<_> = found
            .iter()
            .map(|t| (t.location.as_str(), t.track.file_name.as_str()))
            .collect();
        assert_eq!(
            names,
            [
                ("00 New", "new.mp3"),
                ("House/2024", "a.mp3"),
                ("House/2024", "b.MP3")
            ]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn configured_root_is_used_as_is_never_replaced() {
        let root = std::env::temp_dir().join(format!("cratekeeper-root-{}", std::process::id()));
        fs::create_dir_all(root.join("00 New")).unwrap();

        let status = |path: &Path| {
            let path = path.to_string_lossy().to_string();
            let found = detect_library_root(Library::Commercial, Some(path.clone())).unwrap();
            assert_eq!(
                (found.root, found.incoming_dir_name.as_str()),
                (path, "00 New")
            );
            found.status
        };
        assert_eq!(status(&root), RootStatus::Ready);
        assert_eq!(status(&root.join("00 New")), RootStatus::NoIncoming);
        assert_eq!(status(&root.join("nope")), RootStatus::Missing);
        let default = detect_library_root(Library::Commercial, None).unwrap().root;
        assert!(default.ends_with("/Music/Library/Commercial"), "{default}");

        fs::remove_dir_all(root).unwrap();
    }

    fn temp_library(name: &str, files: &[&str]) -> PathBuf {
        let root = std::env::temp_dir().join(format!("cratekeeper-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for file in files {
            write_mp3(&root.join(file), 0);
        }
        root
    }

    fn write_mp3(path: &Path, stars: u8) {
        let mut frame = vec![0xFF, 0xFB, 0x90, 0x64];
        frame.resize(417, 0);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, frame.repeat(200)).unwrap();
        write_mp3_rating(path, stars).unwrap();
    }

    fn text(path: &Path) -> String {
        path.to_string_lossy().to_string()
    }

    #[test]
    fn commercial_walk_has_one_group_per_genre_with_subfolders() {
        let root = temp_library(
            "flat",
            &[
                "Pop/a.mp3",
                "Pop/2020/deep/b.MP3",
                "Schlager/c.mp3",
                "00 New/new.mp3",
            ],
        );
        fs::create_dir_all(root.join("Trance/empty")).unwrap();
        fs::write(root.join("Pop/cover.jpg"), b"").unwrap();
        let genres = ["Pop", "Schlager", "Trance"].map(String::from);
        let groups = genre_year_tracks(Library::Commercial, &root, &genres).unwrap();
        assert_eq!(
            groups,
            [
                (
                    "Pop".into(),
                    String::new(),
                    vec![root.join("Pop/2020/deep/b.MP3"), root.join("Pop/a.mp3")]
                ),
                (
                    "Schlager".into(),
                    String::new(),
                    vec![root.join("Schlager/c.mp3")]
                ),
            ]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn commercial_moves_into_the_genre_and_electronic_needs_a_year() {
        let root = temp_library("plan", &["00 New/x.mp3", "Schlager/x.mp3"]);
        let plan = |library, genre: &str, year: &str| {
            plan_move(MovePlanRequest {
                library,
                root: text(&root),
                source_path: text(&root.join("00 New/x.mp3")),
                target_genre: genre.into(),
                year: year.into(),
            })
        };
        for year in ["", "2020"] {
            let free = plan(Library::Commercial, "Pop", year).unwrap();
            assert_eq!(
                (free.target_path, free.conflict),
                (text(&root.join("Pop/x.mp3")), false)
            );
        }
        let taken = plan(Library::Commercial, "Schlager", "").unwrap();
        assert!(taken.conflict);
        assert_eq!(
            taken.rename_candidate,
            text(&root.join("Schlager/x (1).mp3"))
        );
        assert!(plan(Library::Electronic, "Pop", "").is_err());
        assert_eq!(
            plan(Library::Electronic, "Pop", "2020")
                .unwrap()
                .target_path,
            text(&root.join("Pop/2020/x.mp3"))
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn commercial_duplicates_span_genres_and_unrated_lists_flat_tracks() {
        let root = temp_library(
            "flat-checks",
            &[
                "Pop/x.mp3",
                "Schlager/x.mp3",
                "Pop/a/same.mp3",
                "Pop/b/same.mp3",
            ],
        );
        write_mp3(&root.join("Pop/rated.mp3"), 4);
        let request = || SortedRequest {
            library: Library::Commercial,
            root: text(&root),
        };
        let places = |copies: &[DuplicateCopy]| -> Vec<(String, String, String)> {
            copies
                .iter()
                .map(|c| (c.genre.clone(), c.year.clone(), c.track.file_name.clone()))
                .collect()
        };
        let place = |genre: &str, name: &str| (genre.to_string(), String::new(), name.to_string());

        let duplicates = find_duplicates(request()).unwrap();
        assert_eq!(
            duplicates.len(),
            1,
            "two files of one genre are not duplicates"
        );
        assert_eq!(
            places(&duplicates[0]),
            [place("Pop", "x.mp3"), place("Schlager", "x.mp3")]
        );
        assert_eq!(
            places(&find_unrated(request()).unwrap()),
            [
                place("Pop", "same.mp3"),
                place("Pop", "same.mp3"),
                place("Pop", "x.mp3"),
                place("Schlager", "x.mp3")
            ]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn incoming_folder_is_created_only_where_it_is_missing() {
        let root = temp_library("incoming", &["Pop/a.mp3"]);
        assert!(create_incoming_dir(text(&root.join("nope"))).is_err());
        assert!(!root.join("nope").exists());
        create_incoming_dir(text(&root)).unwrap();
        assert!(root.join("00 New").is_dir());
        assert!(create_incoming_dir(text(&root)).is_err());
        fs::rename(root.join("00 New"), root.join("00_NEW_IN")).unwrap();
        assert!(create_incoming_dir(text(&root)).is_err());
        assert!(!root.join("00 New").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn overlapping_library_roots_are_refused() {
        let base = temp_library("overlap", &["one/Pop/a.mp3", "one-more/Pop/a.mp3"]);
        std::os::unix::fs::symlink(base.join("one"), base.join("link")).unwrap();
        let check = |root: &str| {
            check_library_root(
                Library::Commercial,
                text(&base.join(root)),
                Some(text(&base.join("one"))),
            )
        };
        for overlapping in ["one", "one/Pop", "", "link", "link/Pop"] {
            assert!(check(overlapping).is_err(), "{overlapping}");
        }
        check("one-more").unwrap();
        // The other root is on a disk that is not connected, reached through a symlink.
        let missing = Some(text(&base.join("link/gone")));
        assert!(check_library_root(Library::Commercial, text(&base.join("one")), missing).is_err());
        // No root set for the other library: its default counts, if that folder exists.
        let default = detect_library_root(Library::Commercial, None).unwrap();
        let refused = check_library_root(Library::Electronic, default.root, None).is_err();
        assert_eq!(refused, default.status != RootStatus::Missing);
        fs::remove_dir_all(base).unwrap();
    }

    /// Every playlist below the top-level folder with its tracks as (name, [(path, rating)]), in order.
    fn playlists_in(
        location: &rbl_db::LibraryLocation,
        backup: &Path,
        folder: &str,
    ) -> Vec<(String, Vec<(String, i64)>)> {
        let writer = rbl_db::write::Writer::open(location.clone(), backup).unwrap();
        let Some(folder) = writer.child_named(rbl_db::write::ROOT, folder).unwrap() else {
            return Vec::new();
        };
        let connection = writer.library().connection();
        let playlists: Vec<(String, String)> = connection
            .prepare("SELECT ID, Name FROM djmdPlaylist WHERE ParentID = ?1 AND rb_local_deleted = 0 ORDER BY Seq")
            .unwrap()
            .query_map([&folder], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        playlists
            .into_iter()
            .map(|(id, name)| {
                let tracks = connection
                    .prepare(
                        "SELECT c.FolderPath, COALESCE(c.Rating, 0) FROM djmdSongPlaylist s JOIN djmdContent c ON c.ID = s.ContentID
                         WHERE s.PlaylistID = ?1 AND s.rb_local_deleted = 0 AND c.rb_local_deleted = 0 ORDER BY s.TrackNo",
                    )
                    .unwrap()
                    .query_map([&id], |r| Ok((r.get(0)?, r.get(1)?)))
                    .unwrap()
                    .collect::<Result<_, _>>()
                    .unwrap();
                (name, tracks)
            })
            .collect()
    }

    fn export(location: &rbl_db::LibraryLocation, library: Library, root: &Path) -> ExportDbResult {
        let (genres, groups) = export_groups(library, root).unwrap();
        let result = write_rekordbox_db(location.clone(), library, root, &genres, groups).unwrap();
        assert_eq!(result.refused, Vec::<String>::new());
        result
    }

    #[test]
    fn commercial_export_files_genres_under_one_folder() {
        let dir = temp_library(
            "commercial-db",
            &["lib/Pop/a.mp3", "lib/Trance/t.mp3", "lib/Dance/d.mp3"],
        );
        let (root, backup) = (dir.join("lib"), dir.join("backup"));
        write_mp3(&root.join("Pop/fav.mp3"), 5);
        write_mp3(&root.join("Schlager/fav2.mp3"), 5);
        fs::create_dir_all(dir.join("db")).unwrap();
        let location = rbl_db::fixture::build(&dir.join("db"), Default::default()).unwrap();
        let track = |path: &str, stars: i64| (text(&root.join(path)), stars);
        let list = |name: &str, tracks: Vec<(String, i64)>| (name.to_string(), tracks);

        assert_eq!(
            export(&location, Library::Commercial, &root).playlist_count,
            4
        );
        assert_eq!(
            playlists_in(&location, &backup, "Commercial"),
            [
                list(
                    FAVS_PLAYLIST,
                    vec![track("Pop/fav.mp3", 5), track("Schlager/fav2.mp3", 5)]
                ),
                list("Dance", vec![track("Dance/d.mp3", 0)]),
                list("Pop", vec![track("Pop/a.mp3", 0), track("Pop/fav.mp3", 5)]),
                list("Schlager", vec![track("Schlager/fav2.mp3", 5)]),
                list("Trance", vec![track("Trance/t.mp3", 0)]),
            ]
        );

        // A hand-made playlist, a genre emptied, one deleted in Finder, and a track sorted into another genre.
        let mut writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
        let folder = writer
            .child_named(rbl_db::write::ROOT, "Commercial")
            .unwrap()
            .unwrap();
        let id = writer
            .track_id_at(&root.join("Pop/fav.mp3"))
            .unwrap()
            .unwrap();
        let by_hand = writer.create_playlist("Opening set", &folder).unwrap();
        writer
            .set_tracks(&by_hand, std::slice::from_ref(&id))
            .unwrap();
        drop(writer);
        fs::remove_file(root.join("Trance/t.mp3")).unwrap();
        fs::remove_dir_all(root.join("Dance")).unwrap();
        fs::rename(root.join("Pop/fav.mp3"), root.join("Schlager/fav.mp3")).unwrap();

        let second = export(&location, Library::Commercial, &root);
        assert_eq!(
            (
                second.relocated_count,
                second.added_count,
                second.deleted_count
            ),
            (1, 0, 1)
        );
        assert_eq!(
            playlists_in(&location, &backup, "Commercial"),
            [
                list(
                    FAVS_PLAYLIST,
                    vec![track("Schlager/fav.mp3", 5), track("Schlager/fav2.mp3", 5)]
                ),
                list("Dance", vec![]),
                list("Opening set", vec![track("Schlager/fav.mp3", 5)]),
                list("Pop", vec![track("Pop/a.mp3", 0)]),
                list(
                    "Schlager",
                    vec![track("Schlager/fav.mp3", 5), track("Schlager/fav2.mp3", 5)]
                ),
            ]
        );
        let writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
        assert_eq!(
            writer.track_id_at(&root.join("Schlager/fav.mp3")).unwrap(),
            Some(id),
            "keeps its row and cues"
        );
        drop(writer);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn exports_leave_the_other_library_alone() {
        for commercial_first in [false, true] {
            let dir = temp_library(
                &format!("both-{commercial_first}"),
                &["e/House/2024/a.mp3", "c/House/b.mp3"],
            );
            write_mp3(&dir.join("e/House/2024/fav-e.mp3"), 5);
            write_mp3(&dir.join("c/House/fav-c.mp3"), 5);
            fs::create_dir_all(dir.join("db")).unwrap();
            let location = rbl_db::fixture::build(&dir.join("db"), Default::default()).unwrap();
            let electronic = (Library::Electronic, dir.join("e"), "House");
            let commercial = (Library::Commercial, dir.join("c"), "Commercial");
            let (first, second) = if commercial_first {
                (commercial, electronic)
            } else {
                (electronic, commercial)
            };
            let names = |folder: &str| -> Vec<(String, usize)> {
                playlists_in(&location, &dir.join("backup"), folder)
                    .into_iter()
                    .map(|(name, tracks)| (name, tracks.len()))
                    .collect()
            };
            let list = |name: &str, tracks: usize| (name.to_string(), tracks);

            export(&location, first.0, &first.1);
            let before = playlists_in(&location, &dir.join("backup"), first.2);
            // The second run also has something to clean up.
            for _ in 0..2 {
                export(&location, second.0, &second.1);
                assert_eq!(
                    playlists_in(&location, &dir.join("backup"), first.2),
                    before
                );
                fs::remove_file(walk_first(&second.1)).unwrap();
            }
            assert_eq!(names(first.2).len(), 2);
            let again = export(&location, first.0, &first.1);
            assert_eq!(
                (
                    again.added_count,
                    again.removed_count,
                    again.relocated_count,
                    again.deleted_count
                ),
                (0, 0, 0, 0)
            );
            assert_eq!(
                playlists_in(&location, &dir.join("backup"), first.2),
                before
            );

            let year_or_genre = if commercial_first { "House" } else { "2024" };
            assert_eq!(
                names(first.2),
                [list(FAVS_PLAYLIST, 1), list(year_or_genre, 2)]
            );
            fs::remove_dir_all(dir).unwrap();
        }
    }

    fn walk_first(root: &Path) -> PathBuf {
        let mut files: Vec<_> = vinyl::library_files(root).collect();
        files.sort();
        files.remove(0)
    }

    #[test]
    fn unreadable_folders_stop_the_export_and_lose_nothing() {
        use std::os::unix::fs::PermissionsExt;
        let dir = temp_library(
            "unreadable",
            &[
                "c/Pop/sub/a.mp3",
                "e/House/2024/sub/b.mp3",
                "c/00 New/new.mp3",
            ],
        );
        fs::create_dir_all(dir.join("db")).unwrap();
        let location = rbl_db::fixture::build(&dir.join("db"), Default::default()).unwrap();
        for (library, root, folder, locked) in [
            (Library::Commercial, "c", "Commercial", "Pop"),
            (Library::Commercial, "c", "Commercial", "Pop/sub"),
            (Library::Electronic, "e", "House", "House/2024"),
        ] {
            let root = dir.join(root);
            export(&location, library, &root);
            let before = playlists_in(&location, &dir.join("backup"), folder);
            let set_mode = |mode| {
                fs::set_permissions(root.join(locked), fs::Permissions::from_mode(mode)).unwrap()
            };
            set_mode(0o000);
            let refused = export_groups(library, &root).is_err();
            set_mode(0o755);
            assert!(refused, "{locked}");
            let again = export(&location, library, &root);
            assert_eq!(
                (again.added_count, again.removed_count, again.deleted_count),
                (0, 0, 0)
            );
            assert_eq!(playlists_in(&location, &dir.join("backup"), folder), before);
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn names_taken_in_rekordbox_stop_the_export_before_it_writes() {
        use rbl_db::write::{Writer, ROOT};
        let dir = temp_library("taken", &["lib/Dance/d.mp3", "lib/Pop/a.mp3"]);
        let root = dir.join("lib");
        for case in [
            "genre is a folder",
            "favourites is a folder",
            "Commercial is a playlist",
        ] {
            let db = dir.join(case);
            fs::create_dir_all(&db).unwrap();
            let location = rbl_db::fixture::build(&db, Default::default()).unwrap();
            let mut writer = Writer::open(location.clone(), dir.join("backup")).unwrap();
            if case.starts_with("Commercial") {
                writer.create_playlist("Commercial", ROOT).unwrap();
            } else {
                let folder = writer.create_folder("Commercial", ROOT).unwrap();
                writer
                    .create_folder(
                        if case.starts_with("genre") {
                            "Pop"
                        } else {
                            FAVS_PLAYLIST
                        },
                        &folder,
                    )
                    .unwrap();
            }
            drop(writer);
            let (genres, groups) = export_groups(Library::Commercial, &root).unwrap();
            let error = write_rekordbox_db(
                location.clone(),
                Library::Commercial,
                &root,
                &genres,
                groups,
            )
            .err()
            .unwrap();
            assert!(error.contains("Rename it in rekordbox"), "{case}: {error}");
            let writer = Writer::open(location, dir.join("backup")).unwrap();
            assert_eq!(
                writer.track_id_at(&root.join("Dance/d.mp3")).unwrap(),
                None,
                "{case}"
            );
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn renamed_genres_keep_their_rekordbox_rows() {
        let dir = temp_library(
            "renamed",
            &["lib/Pop/A/i.mp3", "lib/Pop/B/i.mp3", "lib/trance/t.mp3"],
        );
        let (root, backup) = (dir.join("lib"), dir.join("backup"));
        fs::create_dir_all(dir.join("db")).unwrap();
        let location = rbl_db::fixture::build(&dir.join("db"), Default::default()).unwrap();
        let ids = |paths: [&str; 3]| {
            let writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
            paths.map(|path| writer.track_id_at(&root.join(path)).unwrap().expect(path))
        };
        export(&location, Library::Commercial, &root);
        let before = ids(["Pop/A/i.mp3", "Pop/B/i.mp3", "trance/t.mp3"]);
        fs::rename(root.join("Pop"), root.join("Hits")).unwrap();
        fs::rename(root.join("trance"), root.join("Trance")).unwrap();
        let result = export(&location, Library::Commercial, &root);
        assert_eq!(
            (
                result.relocated_count,
                result.added_count,
                result.removed_count
            ),
            (3, 0, 0)
        );
        assert_eq!(
            ids(["Hits/A/i.mp3", "Hits/B/i.mp3", "Trance/t.mp3"]),
            before
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reserved_folder_names_are_not_genres() {
        let root = temp_library("reserved", &["00 new/new.mp3", "Pop/a.mp3"]);
        assert_eq!(discover_genres(&root).unwrap(), ["Pop"]);
        write_mp3(&root.join(FAVS_PLAYLIST).join("x.mp3"), 0);
        assert!(export_groups(Library::Commercial, &root).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn xml_export_maps_commercial_and_refuses_the_reserved_genre() {
        let root = temp_library("xml", &["Pop/a.mp3", "Schlager/b.mp3"]);
        let output = root.join("rekordbox.xml");
        let run = |library| {
            export_rekordbox_xml(ExportXmlRequest {
                library,
                root: text(&root),
                output_path: text(&output),
            })
        };
        let result = run(Library::Commercial).unwrap();
        assert_eq!(
            (
                result.folder_count,
                result.playlist_count,
                result.track_count
            ),
            (1, 2, 2)
        );
        let xml = fs::read_to_string(&output).unwrap();
        assert!(xml.contains(r#"<NODE Type="0" Name="Commercial" Count="2">"#));
        assert!(xml.contains(r#"<NODE Type="1" Name="Pop" KeyType="0" Entries="1">"#));

        // Any letter case, and both exports go through export_groups before they write.
        write_mp3(&root.join("commercial/2024/c.mp3"), 0);
        fs::remove_file(&output).unwrap();
        assert!(run(Library::Electronic)
            .err()
            .unwrap()
            .contains("Rename the genre folder"));
        assert!(!output.exists());
        let refused = export_rekordbox_db(SortedRequest {
            library: Library::Electronic,
            root: text(&root),
        })
        .err()
        .unwrap();
        assert!(refused.contains("Rename the genre folder"));
        assert!(!root.join("_BACKUP_ORGANIZE").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn star_ratings_read_from_popm_and_text() {
        for (stars, byte) in POPM_BY_STARS.iter().enumerate() {
            let popm = PopularimeterFrame::new(POPM_EMAIL.to_string(), *byte, 0);
            let value = ItemValue::Binary(popm.as_bytes().unwrap());
            assert_eq!(stars_from_tag(&value), Some(stars as u8));
        }
        assert_eq!(stars_from_tag(&ItemValue::Text("4".into())), Some(4));
        assert_eq!(stars_from_tag(&ItemValue::Text("60".into())), Some(3));
        assert_eq!(stars_from_tag(&ItemValue::Text("100".into())), Some(5));
        assert_eq!(stars_from_tag(&ItemValue::Text("x".into())), None);
    }

    #[test]
    fn mp3_rating_round_trips_and_keeps_other_tags() {
        let dir = std::env::temp_dir().join(format!("cratekeeper-mp3-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("track.mp3");
        // MPEG-1 Layer III, 128 kbps, 44.1 kHz: 417-byte frames of silence.
        let mut frame = vec![0xFF, 0xFB, 0x90, 0x64];
        frame.resize(417, 0);
        fs::write(&path, frame.repeat(20)).unwrap();

        let mut file =
            MpegFile::read_from(&mut fs::File::open(&path).unwrap(), ParseOptions::new()).unwrap();
        let mut tag = lofty::id3::v2::Id3v2Tag::default();
        tag.set_title("Keep me".to_string());
        file.set_id3v2(tag);
        file.save_to_path(&path, WriteOptions::default()).unwrap();

        set_track_rating(RatingRequest {
            path: path.to_string_lossy().to_string(),
            stars: 4,
        })
        .unwrap();
        assert_eq!(file_stars(&path), 4);
        assert_eq!(
            track_info_from_path(&path).title.as_deref(),
            Some("Keep me")
        );

        set_track_rating(RatingRequest {
            path: path.to_string_lossy().to_string(),
            stars: 0,
        })
        .unwrap();
        assert_eq!(file_stars(&path), 0);

        let wav = dir.join("track.wav");
        assert!(set_track_rating(RatingRequest {
            path: wav.to_string_lossy().to_string(),
            stars: 3
        })
        .is_err());

        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rated_mp3_carries_its_stars_into_rekordbox_on_import() {
        let dir = std::env::temp_dir().join(format!("cratekeeper-fav-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("db")).unwrap();
        let location = rbl_db::fixture::build(&dir.join("db"), Default::default()).unwrap();

        let path = dir.join("Techno").join("2020").join("fav.mp3");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut frame = vec![0xFF, 0xFB, 0x90, 0x64];
        frame.resize(417, 0);
        fs::write(&path, frame.repeat(200)).unwrap();
        write_mp3_rating(&path, 5).unwrap();

        let genres = ["Techno".to_string()];
        let groups = genre_year_tracks(Library::Electronic, &dir, &genres).unwrap();
        let result =
            write_rekordbox_db(location.clone(), Library::Electronic, &dir, &genres, groups)
                .unwrap();
        assert_eq!(result.refused, Vec::<String>::new());
        assert_eq!((result.added_count, result.favorite_count), (1, 1));

        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn release_year_must_be_four_digits() {
        assert!(is_valid_year("1999"));
        assert!(!is_valid_year("2024-01-01"));
    }

    #[test]
    fn lookup_falls_back_from_mix_title() {
        assert_eq!(
            "My Friends",
            "My Friends (Radio Edit)".split('(').next().unwrap().trim()
        );
    }
}
