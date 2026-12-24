//! and finished releases as tagged `[VINYL <id>-<position>] …` MP3s in the incoming folder.

use lofty::config::WriteOptions;
use lofty::file::TaggedFileExt;
use lofty::picture::{Picture, PictureType};
use lofty::prelude::{Accessor, ItemKey, TagExt};
use lofty::tag::{Tag, TagType};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeSet, HashSet};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::Emitter;
use walkdir::WalkDir;

const DRAFTS_DIR: [&str; 2] = ["_VINYL", "drafts"];
const DRAFT_FILE: &str = "draft.json";
const KEYCHAIN_SERVICE: &str = "cratekeeper";
const KEYCHAIN_USER: &str = "discogs";
const USER_AGENT: &str = concat!(
    "Cratekeeper/",
    env!("CARGO_PKG_VERSION"),
    " +https://github.com/timosur/cratekeeper"
);
pub const TOKEN_REJECTED: &str = "Discogs rejected the token.";

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(default)]
pub struct DraftTrack {
    pub position: String,
    pub artist: String,
    pub title: String,
    /// File name of the cut snippet inside the draft folder.
    pub snippet: Option<String>,
    /// Carried over from vinyl-manager; written into the MP3 at Finish.
    pub rating: Option<u8>,
    pub bpm: Option<u32>,
    pub key: Option<String>,
}

/// Also the format the one-off vinyl-manager migration writes, so every field is optional.
#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(default)]
pub struct Draft {
    pub id: String,
    pub discogs_id: Option<u64>,
    pub discogs_url: String,
    pub artist: String,
    pub title: String,
    pub label: String,
    pub catno: String,
    pub year: String,
    pub format: String,
    pub styles: String,
    pub notes: String,
    pub cover_url: String,
    pub videos: Vec<Video>,
    pub tracks: Vec<DraftTrack>,
}

// ---------- Record IDs, prefix, drafts ----------

/// `000123` from a file name starting with `[VINYL 000123-`.
fn vinyl_id_of(name: &str) -> Option<u32> {
    let rest = name.strip_prefix("[VINYL ")?;
    let digits = rest.get(..6)?;
    (digits.bytes().all(|b| b.is_ascii_digit()) && rest[6..].starts_with('-'))
        .then(|| digits.parse().ok())?
}

/// Title without a leading `[VINYL …]` prefix.
pub fn strip_vinyl_prefix(title: &str) -> &str {
    match title
        .strip_prefix("[VINYL ")
        .and_then(|rest| rest.find(']').map(|end| &rest[end + 1..]))
    {
        Some(rest) => rest.trim_start(),
        None => title,
    }
}

fn valid_id(id: &str) -> Result<(), String> {
    // The ID becomes a folder name: never let it climb out of the drafts folder.
    if id.len() == 6 && id.bytes().all(|b| b.is_ascii_digit()) {
        Ok(())
    } else {
        Err(format!("Invalid record ID \"{id}\"."))
    }
}

fn drafts_dir(root: &Path) -> PathBuf {
    DRAFTS_DIR
        .iter()
        .fold(root.to_path_buf(), |path, part| path.join(part))
}

fn draft_dir(root: &Path, id: &str) -> Result<PathBuf, String> {
    valid_id(id)?;
    Ok(drafts_dir(root).join(id))
}

fn draft_ids(root: &Path) -> Vec<String> {
    let mut ids: Vec<String> = fs::read_dir(drafts_dir(root))
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .map(|entry| entry.file_name().to_string_lossy().to_string())
        .filter(|name| valid_id(name).is_ok())
        .collect();
    ids.sort();
    ids
}

/// One sequence over all `roots`, so an ID on a sleeve names one record whichever library it is in.
fn next_id(roots: &[PathBuf]) -> String {
    // Trash included on purpose: a deleted record's ID may already be on a sleeve sticker.
    let in_library = roots
        .iter()
        .flat_map(WalkDir::new)
        .filter_map(Result::ok)
        .filter_map(|entry| vinyl_id_of(&entry.file_name().to_string_lossy()));
    let in_drafts = roots
        .iter()
        .flat_map(|root| draft_ids(root))
        .filter_map(|id| id.parse().ok());
    format!("{:06}", in_library.chain(in_drafts).max().unwrap_or(0) + 1)
}

fn load_draft(root: &Path, id: &str) -> Result<Draft, String> {
    let path = draft_dir(root, id)?.join(DRAFT_FILE);
    let text = fs::read_to_string(&path).map_err(|e| format!("Could not read draft {id}: {e}"))?;
    let mut draft: Draft =
        serde_json::from_str(&text).map_err(|e| format!("Draft {id} is damaged: {e}"))?;
    draft.id = id.to_string();
    Ok(draft)
}

fn save_draft(root: &Path, draft: &Draft) -> Result<(), String> {
    let dir = draft_dir(root, &draft.id)?;
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create draft folder: {e}"))?;
    let json = serde_json::to_string_pretty(draft).map_err(|e| e.to_string())?;
    fs::write(dir.join(DRAFT_FILE), json)
        .map_err(|e| format!("Could not save draft {}: {e}", draft.id))?;
    // Snippets no track points to any more (track removed or re-cut) are dropped.
    let kept: HashSet<&str> = draft
        .tracks
        .iter()
        .filter_map(|t| t.snippet.as_deref())
        .collect();
    for entry in fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
    {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with("snippet-") && !kept.contains(name.as_str()) {
            let _ = fs::remove_file(entry.path());
        }
    }
    Ok(())
}

fn millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// Only files directly inside the draft folder may be read or cut.
fn file_in_draft(root: &Path, id: &str, path: &str) -> Result<PathBuf, String> {
    let dir = draft_dir(root, id)?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let file = Path::new(path)
        .canonicalize()
        .map_err(|e| format!("Audio file not found: {e}"))?;
    if file.parent() == Some(dir.as_path()) {
        Ok(file)
    } else {
        Err("Audio file is not part of this draft.".to_string())
    }
}

#[tauri::command]
pub fn vinyl_list_drafts(root: String) -> Result<Vec<Draft>, String> {
    let root = PathBuf::from(root);
    draft_ids(&root)
        .iter()
        .map(|id| load_draft(&root, id))
        .collect()
}

#[tauri::command]
pub fn vinyl_save_draft(root: String, draft: Draft) -> Result<Draft, String> {
    let root = PathBuf::from(root);
    // Snippet names come from the backend; refuse anything else so a draft cannot point outside its folder.
    for track in &draft.tracks {
        if let Some(name) = &track.snippet {
            if !name.starts_with("snippet-")
                || name.contains('/')
                || !draft_dir(&root, &draft.id)?.join(name).is_file()
            {
                return Err(format!(
                    "Unknown snippet \"{name}\" for {}.",
                    track.position
                ));
            }
        }
    }
    save_draft(&root, &draft)?;
    Ok(draft)
}

#[tauri::command]
pub fn vinyl_delete_draft(root: String, id: String) -> Result<(), String> {
    let dir = draft_dir(Path::new(&root), &id)?;
    fs::remove_dir_all(&dir).map_err(|e| format!("Could not delete draft {id}: {e}"))
}

// ---------- Tools ----------

fn find_tool_in(name: &str, dirs: impl IntoIterator<Item = PathBuf>) -> Option<PathBuf> {
    dirs.into_iter()
        .map(|dir| dir.join(name))
        .find(|path| path.is_file())
}

/// A GUI app does not get the shell's PATH, so Homebrew's folders are searched as well.
fn find_tool(name: &str) -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    dirs.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    find_tool_in(name, dirs)
}

fn tool(name: &str) -> Result<PathBuf, String> {
    find_tool(name)
        .ok_or_else(|| format!("{name} is not installed. Install it with: brew install {name}"))
}

#[derive(Serialize)]
pub struct ToolStatus {
    ffmpeg: bool,
}

#[tauri::command]
pub fn vinyl_tools() -> ToolStatus {
    ToolStatus {
        ffmpeg: find_tool("ffmpeg").is_some(),
    }
}

fn last_error_line(stderr: &[u8]) -> String {
    let text = String::from_utf8_lossy(stderr);
    text.lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("unknown error")
        .trim()
        .to_string()
}

// ---------- Discogs token ----------

fn token_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_USER)
        .map_err(|e| format!("Keychain not available: {e}"))
}

fn token() -> Result<String, String> {
    token_entry()?
        .get_password()
        .map_err(|_| "No Discogs token saved.".to_string())
}

#[tauri::command]
pub fn vinyl_has_token() -> bool {
    token().is_ok()
}

#[tauri::command]
pub fn vinyl_set_token(token: String) -> Result<(), String> {
    let token = token.trim();
    if token.is_empty() {
        return Err("Enter a Discogs token.".to_string());
    }
    token_entry()?
        .set_password(token)
        .map_err(|e| format!("Could not save the token in the Keychain: {e}"))
}

#[tauri::command]
pub fn vinyl_clear_token() -> Result<(), String> {
    match token_entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Could not remove the token: {e}")),
    }
}

// ---------- Discogs ----------

fn http() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent(USER_AGENT)
        .build()
        .map_err(|e| e.to_string())
}

fn discogs_get(path: &str, query: &[(&str, String)]) -> Result<Value, String> {
    let token = token()?;
    let client = http()?;
    // Discogs answers 429 when its rate limit is hit and the odd 5xx; both clear within seconds.
    const ATTEMPTS: u32 = 4;
    for attempt in 1..=ATTEMPTS {
        let sent = client
            .get(format!("https://api.discogs.com{path}"))
            .query(query)
            .header("Authorization", format!("Discogs token={token}"))
            .send();
        let transient = match &sent {
            Ok(r) => {
                r.status().is_server_error() || r.status() == reqwest::StatusCode::TOO_MANY_REQUESTS
            }
            Err(e) => e.is_timeout() || e.is_connect(),
        };
        if transient && attempt < ATTEMPTS {
            thread::sleep(Duration::from_secs(1 << attempt));
            continue;
        }
        let response = sent.map_err(|e| format!("Discogs request failed: {e}"))?;
        if response.status() == reqwest::StatusCode::UNAUTHORIZED {
            return Err(format!("{TOKEN_REJECTED} Enter a new one."));
        }
        return response
            .error_for_status()
            .map_err(|e| format!("Discogs request failed: {e}"))?
            .json()
            .map_err(|e| format!("Could not read the Discogs response: {e}"));
    }
    unreachable!()
}

fn text(value: &Value) -> String {
    match value {
        Value::String(s) => s.trim().to_string(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}

fn texts(value: &Value, separator: &str) -> String {
    let parts: Vec<String> = value
        .as_array()
        .into_iter()
        .flatten()
        .map(text)
        .filter(|s| !s.is_empty())
        .collect();
    parts.join(separator)
}

/// Discogs tells same-named artists and labels apart as "Name (2)".
fn clean_name(name: &str) -> String {
    let name = name.trim();
    if let Some(open) = name.rfind(" (") {
        let inner = &name[open + 2..name.len().saturating_sub(1)];
        if name.ends_with(')') && !inner.is_empty() && inner.bytes().all(|b| b.is_ascii_digit()) {
            return name[..open].to_string();
        }
    }
    name.to_string()
}

fn join_artists(artists: &Value) -> String {
    let mut out = String::new();
    for artist in artists.as_array().into_iter().flatten() {
        let name = artist["anv"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .or(artist["name"].as_str())
            .unwrap_or_default();
        out.push_str(&clean_name(name));
        match artist["join"].as_str().map(str::trim).unwrap_or_default() {
            "" => {}
            "," => out.push_str(", "),
            join => out.push_str(&format!(" {join} ")),
        }
    }
    out.trim().to_string()
}

fn draft_from_release(id: String, release: &Value) -> Draft {
    let artist = join_artists(&release["artists"]);
    let label = &release["labels"][0];
    let tracks = release["tracklist"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|t| t["type_"].as_str().unwrap_or("track") == "track")
        .map(|t| {
            let own = join_artists(&t["artists"]);
            DraftTrack {
                position: text(&t["position"]),
                artist: if own.is_empty() { artist.clone() } else { own },
                title: text(&t["title"]),
                ..Default::default()
            }
        })
        .collect();
    let videos = release["videos"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|v| Video {
            url: text(&v["uri"]),
            title: text(&v["title"]),
            channel: "Discogs".to_string(),
            duration_seconds: v["duration"].as_u64(),
        })
        .filter(|v| !v.url.is_empty())
        .collect();
    let format = release["formats"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|f| {
            [text(&f["name"]), texts(&f["descriptions"], ", ")]
                .iter()
                .filter(|s| !s.is_empty())
                .cloned()
                .collect::<Vec<_>>()
                .join(", ")
        })
        .collect::<Vec<_>>()
        .join(" + ");
    let images = release["images"].as_array().cloned().unwrap_or_default();
    let cover = images
        .iter()
        .find(|i| i["type"] == "primary")
        .or(images.first())
        .map(|i| text(&i["uri"]))
        .unwrap_or_default();
    Draft {
        id,
        discogs_id: release["id"].as_u64(),
        discogs_url: text(&release["uri"]),
        artist,
        title: text(&release["title"]),
        label: clean_name(&text(&label["name"])),
        catno: text(&label["catno"]),
        year: release["year"]
            .as_u64()
            .filter(|y| *y > 0)
            .map(|y| y.to_string())
            .unwrap_or_default(),
        format,
        styles: texts(&release["styles"], ", "),
        notes: String::new(),
        cover_url: cover,
        videos,
        tracks,
    }
}

#[derive(Serialize)]
pub struct DiscogsResult {
    id: u64,
    title: String,
    label: String,
    catno: String,
    year: String,
    format: String,
    thumb: String,
}

#[tauri::command(async)]
pub fn vinyl_search(query: String) -> Result<Vec<DiscogsResult>, String> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let found = discogs_get(
        "/database/search",
        &[
            ("q", query.to_string()),
            ("type", "release".to_string()),
            ("per_page", "15".to_string()),
        ],
    )?;
    Ok(found["results"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| {
            Some(DiscogsResult {
                id: r["id"].as_u64()?,
                title: text(&r["title"]),
                label: r["label"]
                    .as_array()
                    .and_then(|l| l.first())
                    .map(|l| clean_name(&text(l)))
                    .unwrap_or_default(),
                catno: text(&r["catno"]),
                year: text(&r["year"]),
                format: texts(&r["format"], ", "),
                thumb: text(&r["thumb"]),
            })
        })
        .collect())
}

fn same(a: &str, b: &str) -> bool {
    a.trim().eq_ignore_ascii_case(b.trim())
}

/// Record ID of a vinyl with this label and catalog number, in drafts or the library.
fn existing_release(root: &Path, label: &str, catno: &str) -> Option<String> {
    if catno.trim().is_empty() || same(catno, "none") {
        return None;
    }
    for id in draft_ids(root) {
        if let Ok(draft) = load_draft(root, &id) {
            if same(&draft.catno, catno) && same(&draft.label, label) {
                return Some(id);
            }
        }
    }
    let mut seen = HashSet::new();
    for (id, path) in library_vinyl_files(root) {
        // One track per record is enough to know its label and catalog number.
        if !seen.insert(id) {
            continue;
        }
        let Ok(file) = lofty::read_from_path(&path) else {
            continue;
        };
        let Some(tag) = file.primary_tag().or(file.first_tag()) else {
            continue;
        };
        let tag_label = tag.get_string(&ItemKey::Label).unwrap_or_default();
        let tag_catno = tag.get_string(&ItemKey::CatalogNumber).unwrap_or_default();
        if same(tag_catno, catno) && same(tag_label, label) {
            return Some(format!("{id:06}"));
        }
    }
    None
}

/// Every file in the library. Trashed tracks (`_BACKUP_ORGANIZE/_TRASH`)
/// and other top-level `_`/`.` folders are not part of the library.
pub fn library_files(root: &Path) -> impl Iterator<Item = PathBuf> {
    let in_library = |entry: &walkdir::DirEntry| {
        entry.depth() != 1 || !entry.file_name().to_string_lossy().starts_with(['_', '.'])
    };
    WalkDir::new(root)
        .into_iter()
        .filter_entry(in_library)
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_file())
        .map(|entry| entry.into_path())
}

/// Every vinyl file in the library with its record ID.
fn library_vinyl_files(root: &Path) -> Vec<(u32, PathBuf)> {
    library_files(root)
        .filter_map(|path| Some((vinyl_id_of(&path.file_name()?.to_string_lossy())?, path)))
        .collect()
}

#[derive(Serialize, Debug)]
pub struct VinylTrack {
    position: String,
    artist: String,
    title: String,
    path: String,
    /// "00 New" or "Genre/Year", wherever the file sits.
    location: String,
    /// The Genre folder; empty while the track is in the incoming folder.
    genre: String,
    stars: u8,
    /// Camelot where the tag can be read as a key.
    key: String,
    bpm: String,
}

#[derive(Serialize, Debug)]
pub struct VinylRecord {
    id: String,
    release: String,
    label: String,
    catno: String,
    year: String,
    tracks: Vec<VinylTrack>,
}

/// `A1` from `[VINYL 000123-A1] …`.
fn position_of(name: &str) -> String {
    name.get(14..)
        .and_then(|rest| rest.split_once(']'))
        .map(|(pos, _)| pos.to_string())
        .unwrap_or_default()
}

/// `Ebm` as `2A`, the notation on the stickers. Anything that is not a key stays as it is.
fn camelot(key: &str) -> String {
    use rbl_core::musickey::{parse, Mode};
    // Open Key (`1m` = Am = 8A, `1d` = C = 8B), which some taggers write, sits seven steps round the same wheel.
    if let Some((number, letter)) = key
        .strip_suffix('m')
        .map(|n| (n, 'A'))
        .or_else(|| key.strip_suffix('d').map(|n| (n, 'B')))
    {
        if let Some(n) = number.parse::<u8>().ok().filter(|n| (1..=12).contains(n)) {
            return format!("{}{letter}", (n + 6) % 12 + 1);
        }
    }
    let plain = key.replace('♯', "#").replace('♭', "b");
    // parse panics on a key that ends in a non-ASCII character.
    match Some(plain.as_str())
        .filter(|k| k.is_ascii())
        .and_then(parse)
    {
        Some(k) => rbl_analysis::MusicalKey {
            name: k.name(),
            tonic: k.pitch,
            minor: k.mode == Mode::Minor,
        }
        .camelot(),
        None => key.to_string(),
    }
}

/// `122.00` as `122`.
fn whole_bpm(bpm: &str) -> String {
    match bpm.parse::<f64>() {
        Ok(value) if value > 0.0 => format!("{value:.0}"),
        Ok(_) => String::new(),
        Err(_) => bpm.to_string(),
    }
}

/// Sorts A2 before A10: side letters first, then the number.
fn side_order(position: &str) -> (String, u32, String) {
    let digits = position
        .find(|c: char| c.is_ascii_digit())
        .unwrap_or(position.len());
    let (side, rest) = position.split_at(digits);
    let end = rest
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(rest.len());
    (
        side.to_string(),
        rest[..end].parse().unwrap_or(0),
        rest[end..].to_string(),
    )
}

fn collect_records(root: &Path) -> Vec<VinylRecord> {
    let mut records: std::collections::BTreeMap<u32, VinylRecord> = Default::default();
    for (id, path) in library_vinyl_files(root) {
        let name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string();
        let file = lofty::read_from_path(&path).ok();
        let tag = file
            .as_ref()
            .and_then(|f| f.primary_tag().or(f.first_tag()));
        let get = |key: ItemKey| {
            tag.and_then(|t| t.get_string(&key))
                .unwrap_or_default()
                .trim()
                .to_string()
        };
        let record = records.entry(id).or_insert_with(|| VinylRecord {
            id: format!("{id:06}"),
            release: String::new(),
            label: String::new(),
            catno: String::new(),
            year: String::new(),
            tracks: Vec::new(),
        });
        // Any track can fill in release data another track is missing.
        for (field, key) in [
            (&mut record.release, ItemKey::AlbumTitle),
            (&mut record.label, ItemKey::Label),
            (&mut record.catno, ItemKey::CatalogNumber),
            (&mut record.year, ItemKey::RecordingDate),
        ] {
            if field.is_empty() {
                *field = get(key);
            }
        }
        record.year.truncate(4);
        let location = path
            .parent()
            .and_then(|dir| dir.strip_prefix(root).ok())
            .map(|dir| dir.to_string_lossy().to_string())
            .unwrap_or_default();
        let folder = location.split('/').next().unwrap_or_default();
        let genre = if super::INCOMING_CANDIDATES.contains(&folder) {
            String::new()
        } else {
            folder.to_string()
        };
        // lofty maps ID3 TBPM to IntegerBpm, not Bpm.
        let bpm = Some(get(ItemKey::IntegerBpm))
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| get(ItemKey::Bpm));
        record.tracks.push(VinylTrack {
            position: position_of(&name),
            artist: get(ItemKey::TrackArtist),
            title: strip_vinyl_prefix(&get(ItemKey::TrackTitle)).to_string(),
            path: path.to_string_lossy().to_string(),
            location,
            genre,
            stars: super::file_stars(&path),
            key: camelot(&get(ItemKey::InitialKey)),
            bpm: whole_bpm(&bpm),
        });
    }
    let mut records: Vec<VinylRecord> = records.into_values().collect();
    for record in &mut records {
        record
            .tracks
            .sort_by_key(|track| side_order(&track.position));
    }
    records
}

#[tauri::command(async)]
pub fn vinyl_records(root: String) -> Vec<VinylRecord> {
    collect_records(Path::new(&root))
}

/// Fills empty keys and BPMs from rekordbox's analysis of the same file. Read-only, so it works while rekordbox runs.
fn fill_from_rekordbox(
    records: &mut [VinylRecord],
    location: rbl_db::LibraryLocation,
) -> Result<(), String> {
    let library =
        rbl_db::Library::open(location, rbl_db::OpenMode::ReadOnly).map_err(|e| e.to_string())?;
    let analysed: std::collections::HashMap<String, (i64, String)> = library
        .connection()
        .prepare(
            "SELECT c.FolderPath, COALESCE(c.BPM, 0), COALESCE(k.ScaleName, '')
             FROM djmdContent c LEFT JOIN djmdKey k ON k.ID = c.KeyID
             WHERE c.rb_local_deleted = 0 AND c.FolderPath LIKE '%[VINYL %'",
        )
        .and_then(|mut stmt| {
            stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, (r.get(1)?, r.get(2)?))))?
                .collect::<Result<_, _>>()
        })
        .map_err(|e| e.to_string())?;
    // Keyed by the file itself: rekordbox may spell the path differently (drive prefix, composed umlauts).
    let file_id = |path: &str| fs::metadata(path).ok().map(|m| (m.dev(), m.ino()));
    let analysed: std::collections::HashMap<_, _> = analysed
        .into_iter()
        .filter_map(|(path, found)| Some((file_id(&library.real_folder_path(&path))?, found)))
        .collect();
    for track in records.iter_mut().flat_map(|record| &mut record.tracks) {
        let Some((bpm_x100, key)) = file_id(&track.path).and_then(|id| analysed.get(&id)) else {
            continue;
        };
        if track.bpm.is_empty() {
            track.bpm = whole_bpm(&(*bpm_x100 as f64 / 100.0).to_string());
        }
        if track.key.is_empty() {
            track.key = camelot(key);
        }
    }
    Ok(())
}

fn printed_file(root: &Path) -> PathBuf {
    root.join(DRAFTS_DIR[0]).join("printed.json")
}

/// IDs of the records whose sticker has been printed.
fn load_printed(root: &Path) -> Result<BTreeSet<String>, String> {
    let path = printed_file(root);
    match fs::read_to_string(&path) {
        Ok(text) => {
            serde_json::from_str(&text).map_err(|e| format!("{} is damaged: {e}", path.display()))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeSet::new()),
        Err(e) => Err(format!("Could not read {}: {e}", path.display())),
    }
}

#[derive(Serialize)]
pub struct StickerData {
    records: Vec<VinylRecord>,
    printed: BTreeSet<String>,
    /// Set when keys or BPMs are missing from the tags and rekordbox could not be asked.
    rekordbox_error: Option<String>,
}

#[tauri::command(async)]
pub fn vinyl_stickers(root: String) -> Result<StickerData, String> {
    let root = Path::new(&root);
    let printed = load_printed(root)?;
    let mut records = collect_records(root);
    let incomplete = records
        .iter()
        .flat_map(|record| &record.tracks)
        .any(|t| t.key.is_empty() || t.bpm.is_empty());
    let rekordbox_error = if incomplete {
        rbl_db::detect()
            .map_err(|e| e.to_string())
            .and_then(|location| fill_from_rekordbox(&mut records, location))
            .err()
    } else {
        None
    };
    Ok(StickerData {
        records,
        printed,
        rekordbox_error,
    })
}

/// Remembers that these records' stickers were printed. Returns all printed IDs.
#[tauri::command]
pub fn vinyl_mark_printed(root: String, ids: Vec<String>) -> Result<BTreeSet<String>, String> {
    let root = Path::new(&root);
    let mut printed = load_printed(root)?;
    for id in ids {
        valid_id(&id)?;
        printed.insert(id);
    }
    let path = printed_file(root);
    fs::create_dir_all(root.join(DRAFTS_DIR[0]))
        .map_err(|e| format!("Could not create the _VINYL folder: {e}"))?;
    let json = serde_json::to_string_pretty(&printed).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| format!("Could not save {}: {e}", path.display()))?;
    Ok(printed)
}

/// Moves every track of a record to `_BACKUP_ORGANIZE/_TRASH`, like Delete in Sort. Returns how many were moved.
#[tauri::command(async)]
pub fn vinyl_delete_record(root: String, id: String) -> Result<usize, String> {
    valid_id(&id)?;
    let root = PathBuf::from(root);
    let id_number: u32 = id
        .parse()
        .map_err(|_| format!("Invalid record ID \"{id}\"."))?;
    // Paths come from the library walk, never from the caller, so only this record's files can move.
    let files: Vec<PathBuf> = library_vinyl_files(&root)
        .into_iter()
        .filter(|(found, _)| *found == id_number)
        .map(|(_, path)| path)
        .collect();
    if files.is_empty() {
        return Err(format!("No tracks of record {id} found in the library."));
    }
    let trash = root.join("_BACKUP_ORGANIZE").join("_TRASH");
    fs::create_dir_all(&trash).map_err(|e| format!("Could not create the trash folder: {e}"))?;
    for (done, path) in files.iter().enumerate() {
        let target = super::unique_candidate(&trash.join(path.file_name().unwrap_or_default()));
        fs::rename(path, &target).map_err(|e| {
            format!(
                "Moved {done} of {} tracks, then failed on {}: {e}",
                files.len(),
                path.display()
            )
        })?;
    }
    Ok(files.len())
}

#[derive(Serialize)]
pub struct CreatedDraft {
    draft: Option<Draft>,
    existing_id: Option<String>,
}

/// This library's root and, when it is in use, the other's. A missing one is an error:
/// without its records a new one could get an ID that is already on a sleeve.
fn vinyl_roots(
    library: super::Library,
    root: String,
    other_root: Option<String>,
) -> Result<Vec<PathBuf>, String> {
    let mut roots = vec![PathBuf::from(root)];
    if let Some((other, found)) = super::other_library(library, other_root)? {
        if found.status == super::RootStatus::Missing {
            return Err(format!(
                "The {other:?} folder {} is missing, and its vinyls share the record IDs. Connect its disk or choose the folder again under Settings.",
                found.root
            ));
        }
        roots.push(PathBuf::from(found.root));
    }
    Ok(roots)
}

/// Held from picking an ID until its draft is saved, so two releases never get the same one.
static NEW_ID: Mutex<()> = Mutex::new(());

/// `other_root` is the other library's root if the user set one.
#[tauri::command(async)]
pub(crate) fn vinyl_create_draft(
    library: super::Library,
    root: String,
    other_root: Option<String>,
    discogs_id: u64,
    allow_duplicate: bool,
) -> Result<CreatedDraft, String> {
    let roots = vinyl_roots(library, root, other_root)?;
    let release = discogs_get(&format!("/releases/{discogs_id}"), &[])?;
    let mut draft = draft_from_release(String::new(), &release);
    if !allow_duplicate {
        if let Some(existing_id) = roots
            .iter()
            .find_map(|root| existing_release(root, &draft.label, &draft.catno))
        {
            return Ok(CreatedDraft {
                draft: None,
                existing_id: Some(existing_id),
            });
        }
    }
    let _guard = NEW_ID.lock().map_err(|e| e.to_string())?;
    draft.id = next_id(&roots);
    save_draft(&roots[0], &draft)?;
    Ok(CreatedDraft {
        draft: Some(draft),
        existing_id: None,
    })
}

// ---------- Snippet audio ----------

#[derive(Serialize, Debug, PartialEq)]
pub struct AudioInput {
    index: u32,
    name: String,
}

fn parse_audio_inputs(log: &str) -> Vec<AudioInput> {
    let mut inputs = Vec::new();
    let mut in_audio = false;
    for line in log.lines() {
        if line.contains("AVFoundation audio devices") {
            in_audio = true;
        } else if line.contains("AVFoundation video devices") {
            in_audio = false;
        } else if in_audio {
            // "[AVFoundation indev @ 0x…] [0] MacBook Pro Microphone"
            let Some((index, name)) = line
                .split("] [")
                .nth(1)
                .and_then(|rest| rest.split_once("] "))
            else {
                continue;
            };
            if let Ok(index) = index.parse() {
                inputs.push(AudioInput {
                    index,
                    name: name.trim().to_string(),
                });
            }
        }
    }
    inputs
}

#[tauri::command(async)]
pub fn vinyl_audio_inputs() -> Result<Vec<AudioInput>, String> {
    // Listing devices always "fails" because there is no input; the list is in the log.
    let output = Command::new(tool("ffmpeg")?)
        .args([
            "-hide_banner",
            "-f",
            "avfoundation",
            "-list_devices",
            "true",
            "-i",
            "",
        ])
        .output()
        .map_err(|e| format!("Could not run ffmpeg: {e}"))?;
    Ok(parse_audio_inputs(&String::from_utf8_lossy(&output.stderr)))
}

static RECORDING: Mutex<Option<(Child, PathBuf)>> = Mutex::new(None);

#[tauri::command]
pub fn vinyl_record_start(
    app: tauri::AppHandle,
    root: String,
    id: String,
    input: u32,
) -> Result<(), String> {
    let mut recording = RECORDING.lock().map_err(|e| e.to_string())?;
    if recording.is_some() {
        return Err("Already recording.".to_string());
    }
    let dir = draft_dir(Path::new(&root), &id)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("source-{}.wav", millis()));
    let mut child = Command::new(tool("ffmpeg")?)
        .args([
            "-hide_banner",
            "-nostats",
            "-f",
            "avfoundation",
            "-i",
            &format!(":{input}"),
        ])
        // Peak level of every few frames goes to the log, which feeds the level meter.
        .args([
            "-af",
            "astats=metadata=1:reset=4,ametadata=mode=print:key=lavfi.astats.Overall.Peak_level",
            "-y",
        ])
        .arg(&path)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start recording: {e}"))?;
    if let Some(stderr) = child.stderr.take() {
        thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if let Some(Ok(db)) = line
                    .split("Peak_level=")
                    .nth(1)
                    .map(|v| v.trim().parse::<f64>())
                {
                    let _ = app.emit(
                        "vinyl-record-level",
                        if db.is_finite() { db } else { -100.0 },
                    );
                }
            }
        });
    }
    *recording = Some((child, path));
    Ok(())
}

#[tauri::command(async)]
pub fn vinyl_record_stop() -> Result<String, String> {
    let (mut child, path) = RECORDING
        .lock()
        .map_err(|e| e.to_string())?
        .take()
        .ok_or("Not recording.")?;
    // "q" lets ffmpeg finish the WAV header; killing it would leave a broken file.
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(b"q");
    }
    let _ = child.wait();
    let recorded = fs::metadata(&path).map(|m| m.len() > 4096).unwrap_or(false);
    if recorded {
        Ok(path.to_string_lossy().to_string())
    } else {
        let _ = fs::remove_file(&path);
        Err("Nothing was recorded. Allow microphone access for Cratekeeper in System Settings → Privacy & Security → Microphone, and check the input.".to_string())
    }
}

/// Cuts start–end (no end: up to the end of the audio) of a file in the draft folder into the track's snippet and returns the updated draft.
#[tauri::command(async)]
pub fn vinyl_cut(
    root: String,
    id: String,
    track: usize,
    source: String,
    start: f64,
    end: Option<f64>,
) -> Result<Draft, String> {
    let bad_end = end.is_some_and(|end| !end.is_finite() || end <= start);
    if !start.is_finite() || start < 0.0 || bad_end {
        return Err("Select a part of the audio first.".to_string());
    }
    let root = PathBuf::from(root);
    let source = file_in_draft(&root, &id, &source)?;
    let dir = draft_dir(&root, &id)?;
    let stamp = millis();
    // Not named snippet-* until the draft points to it: saving an edit meanwhile would delete it.
    let target = dir.join(format!("cut-{stamp}.mp3"));
    let output = Command::new(tool("ffmpeg")?)
        .args(["-hide_banner", "-y", "-ss", &format!("{start:.3}")])
        .args(
            end.map(|end| ["-to".to_string(), format!("{end:.3}")])
                .into_iter()
                .flatten(),
        )
        .arg("-i")
        .arg(&source)
        .args(["-vn", "-codec:a", "libmp3lame", "-b:a", "320k"])
        .arg(&target)
        .output()
        .map_err(|e| format!("Could not run ffmpeg: {e}"))?;
    if !output.status.success() {
        let _ = fs::remove_file(&target);
        return Err(format!(
            "Saving the snippet failed: {}",
            last_error_line(&output.stderr)
        ));
    }
    // Loaded only now, so edits saved while ffmpeg ran are kept.
    let mut draft = load_draft(&root, &id)?;
    let name = format!("snippet-{stamp}.mp3");
    fs::rename(&target, dir.join(&name)).map_err(|e| format!("Could not save the snippet: {e}"))?;
    draft
        .tracks
        .get_mut(track)
        .ok_or("That track is no longer in the draft.")?
        .snippet = Some(name);
    save_draft(&root, &draft)?;
    Ok(draft)
}

// ---------- Finish ----------

fn vinyl_title(draft: &Draft, track: &DraftTrack) -> String {
    format!("[VINYL {}-{}] {}", draft.id, track.position, track.title)
}

fn vinyl_file_name(draft: &Draft, track: &DraftTrack) -> String {
    let name = format!(
        "[VINYL {}-{}] {} - {}.mp3",
        draft.id, track.position, track.artist, track.title
    );
    name.chars()
        .map(|c| {
            if matches!(c, '/' | ':' | '\0') {
                '-'
            } else {
                c
            }
        })
        .collect()
}

fn write_vinyl_tags(
    path: &Path,
    draft: &Draft,
    track: &DraftTrack,
    cover: Option<&[u8]>,
) -> Result<(), String> {
    let mut tag = Tag::new(TagType::Id3v2);
    tag.set_title(vinyl_title(draft, track));
    tag.set_artist(track.artist.clone());
    tag.set_album(draft.title.clone());
    let comment = [
        &draft.notes,
        &draft.discogs_url,
        &draft.format,
        &draft.styles,
    ]
    .iter()
    .filter(|s| !s.trim().is_empty())
    .map(|s| s.trim())
    .collect::<Vec<_>>()
    .join("\n");
    let bpm = track
        .bpm
        .filter(|b| *b > 0)
        .map(|b| b.to_string())
        .unwrap_or_default();
    let key = track.key.clone().unwrap_or_default();
    for (key, value) in [
        (ItemKey::RecordingDate, &draft.year),
        (ItemKey::Label, &draft.label),
        (ItemKey::CatalogNumber, &draft.catno),
        (ItemKey::Comment, &comment),
        (ItemKey::IntegerBpm, &bpm),
        (ItemKey::InitialKey, &key),
    ] {
        if !value.trim().is_empty() {
            tag.insert_text(key, value.trim().to_string());
        }
    }
    if let Some(bytes) = cover {
        if let Ok(mut picture) = Picture::from_reader(&mut &bytes[..]) {
            picture.set_pic_type(PictureType::CoverFront);
            tag.push_picture(picture);
        }
    }
    tag.save_to_path(path, WriteOptions::default())
        .map_err(|e| format!("Could not tag {}: {e}", path.display()))?;
    // The generic tag has no POPM; the rating goes through the same writer as stars in Sort.
    match track.rating.filter(|r| (1..=5).contains(r)) {
        Some(stars) => super::write_mp3_rating(path, stars)
            .map_err(|e| format!("Could not save rating for {}: {e}", path.display())),
        None => Ok(()),
    }
}

fn download_cover(url: &str) -> Option<Vec<u8>> {
    if url.is_empty() {
        return None;
    }
    let response = http().ok()?.get(url).send().ok()?.error_for_status().ok()?;
    response.bytes().ok().map(|b| b.to_vec())
}

/// Writes the finished release into the incoming folder; writes nothing when any target name is taken.
fn finish_draft(root: &Path, draft: &Draft, cover: Option<&[u8]>) -> Result<Vec<String>, String> {
    let dir = draft_dir(root, &draft.id)?;
    if draft.tracks.is_empty() {
        return Err("The draft has no tracks.".to_string());
    }
    let missing: Vec<&str> = draft
        .tracks
        .iter()
        .filter(|t| !t.snippet.as_ref().is_some_and(|s| dir.join(s).is_file()))
        .map(|t| t.position.as_str())
        .collect();
    if !missing.is_empty() {
        return Err(format!("Missing snippets: {}", missing.join(", ")));
    }
    let incoming = super::find_incoming_dir(root)?;
    let targets: Vec<PathBuf> = draft
        .tracks
        .iter()
        .map(|t| incoming.join(vinyl_file_name(draft, t)))
        .collect();
    let mut names = HashSet::new();
    for target in &targets {
        let name = target
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string();
        if target.exists() {
            return Err(format!(
                "\"{name}\" already exists in the incoming folder. Nothing was written."
            ));
        }
        if !names.insert(name.clone()) {
            return Err(format!(
                "Two tracks would both be named \"{name}\". Change a position or title."
            ));
        }
    }
    let mut written = Vec::new();
    for (track, target) in draft.tracks.iter().zip(&targets) {
        let snippet = dir.join(track.snippet.as_deref().unwrap_or_default());
        let result = fs::copy(&snippet, target)
            .map_err(|e| format!("Could not write {}: {e}", target.display()))
            .and_then(|_| write_vinyl_tags(target, draft, track, cover));
        if let Err(e) = result {
            // All or nothing: a half-written release would be hard to finish later.
            let _ = fs::remove_file(target);
            for path in &written {
                let _ = fs::remove_file(path);
            }
            return Err(e);
        }
        written.push(target.clone());
    }
    fs::remove_dir_all(&dir).map_err(|e| {
        format!(
            "Release written, but draft {} could not be removed: {e}",
            draft.id
        )
    })?;
    Ok(written
        .iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect())
}

#[tauri::command(async)]
pub fn vinyl_finish(root: String, id: String) -> Result<Vec<String>, String> {
    let root = PathBuf::from(root);
    let draft = load_draft(&root, &id)?;
    let cover = download_cover(&draft.cover_url);
    finish_draft(&root, &draft, cover.as_deref())
}

#[cfg(test)]
#[allow(clippy::too_many_lines)]
mod tests {
    use super::*;

    fn temp_root(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("cratekeeper-vinyl-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("00 New")).unwrap();
        root
    }

    #[test]
    fn vinyl_prefix_is_recognised_and_stripped() {
        assert_eq!(vinyl_id_of("[VINYL 000123-A1] X - Y.mp3"), Some(123));
        assert_eq!(vinyl_id_of("[VINYL 12345-A1] X.mp3"), None);
        assert_eq!(vinyl_id_of("Raven.mp3"), None);
        assert_eq!(strip_vinyl_prefix("[VINYL 000123-A1] Raven"), "Raven");
        assert_eq!(
            strip_vinyl_prefix("Raven (Original Mix)"),
            "Raven (Original Mix)"
        );
    }

    #[test]
    fn next_id_counts_library_files_and_drafts() {
        let root = temp_root("ids");
        assert_eq!(next_id(std::slice::from_ref(&root)), "000001");
        fs::create_dir_all(root.join("House/2019")).unwrap();
        fs::write(root.join("House/2019/[VINYL 000140-A1] A - B.mp3"), b"").unwrap();
        fs::write(root.join("00 New/[VINYL 000007-B2] A - B.mp3"), b"").unwrap();
        assert_eq!(next_id(std::slice::from_ref(&root)), "000141");
        save_draft(
            &root,
            &Draft {
                id: "000141".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(next_id(std::slice::from_ref(&root)), "000142");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn both_libraries_share_one_id_sequence() {
        use crate::Library::{Commercial, Electronic};
        let (electronic, commercial) = (temp_root("ids-electronic"), temp_root("ids-commercial"));
        let text = |path: &Path| path.to_string_lossy().to_string();
        fs::write(electronic.join("00 New/[VINYL 000140-A1] A - B.mp3"), b"").unwrap();
        save_draft(
            &commercial,
            &Draft {
                id: "000141".into(),
                ..Default::default()
            },
        )
        .unwrap();
        for (library, this, other) in [
            (Commercial, &commercial, &electronic),
            (Electronic, &electronic, &commercial),
        ] {
            let roots = vinyl_roots(library, text(this), Some(text(other))).unwrap();
            assert_eq!(&roots[0], this);
            assert_eq!(next_id(&roots), "000142");
        }
        // The other library's disk is not connected: no ID rather than one that may be taken.
        fs::remove_dir_all(&electronic).unwrap();
        assert!(
            vinyl_roots(Commercial, text(&commercial), Some(text(&electronic)))
                .unwrap_err()
                .contains("Electronic")
        );
        fs::remove_dir_all(commercial).unwrap();
    }

    #[test]
    fn draft_round_trips_and_ids_are_validated() {
        let root = temp_root("drafts");
        let draft = Draft {
            id: "000005".into(),
            title: "Lux EP".into(),
            tracks: vec![DraftTrack {
                position: "A1".into(),
                title: "Raven".into(),
                ..Default::default()
            }],
            ..Default::default()
        };
        save_draft(&root, &draft).unwrap();
        assert_eq!(
            vinyl_list_drafts(root.to_string_lossy().to_string()).unwrap(),
            vec![draft]
        );
        assert!(draft_dir(&root, "../../etc").is_err());
        vinyl_delete_draft(root.to_string_lossy().to_string(), "000005".into()).unwrap();
        assert!(draft_ids(&root).is_empty());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn finish_writes_tagged_mp3s_or_nothing() {
        let Some(ffmpeg) = find_tool("ffmpeg") else {
            return;
        }; // needs ffmpeg to make a real MP3
        let root = temp_root("finish");
        let mut draft = Draft {
            id: "000016".into(),
            title: "Lux EP".into(),
            label: "Definition:Music".into(),
            catno: "DEF016".into(),
            year: "2019".into(),
            discogs_url: "https://www.discogs.com/release/123".into(),
            tracks: vec![
                DraftTrack {
                    position: "A1".into(),
                    artist: "Definition".into(),
                    title: "Raven".into(),
                    ..Default::default()
                },
                DraftTrack {
                    position: "B1".into(),
                    artist: "Definition".into(),
                    title: "Odyssee".into(),
                    rating: Some(4),
                    bpm: Some(122),
                    key: Some("7A".into()),
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        save_draft(&root, &draft).unwrap();
        let dir = draft_dir(&root, "000016").unwrap();
        let source = dir.join("source-1.wav");
        let made = Command::new(&ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=3",
            ])
            .arg(&source)
            .status()
            .unwrap();
        assert!(made.success());
        assert!(finish_draft(&root, &draft, None)
            .unwrap_err()
            .starts_with("Missing snippets: A1, B1"));

        let src = source.to_string_lossy().to_string();
        let root_s = root.to_string_lossy().to_string();
        vinyl_cut(
            root_s.clone(),
            "000016".into(),
            0,
            src.clone(),
            0.5,
            Some(2.5),
        )
        .unwrap();
        draft = vinyl_cut(root_s.clone(), "000016".into(), 1, src, 0.0, None).unwrap();
        let a1 = dir.join(draft.tracks[0].snippet.as_ref().unwrap());
        let seconds = super::super::track_info_from_path(&a1)
            .duration_seconds
            .unwrap();
        assert!((1.9..=2.1).contains(&seconds), "cut is {seconds}s");
        // Without an end the whole 3 s source is kept.
        let whole = dir.join(draft.tracks[1].snippet.as_ref().unwrap());
        let seconds = super::super::track_info_from_path(&whole)
            .duration_seconds
            .unwrap();
        assert!((2.9..=3.1).contains(&seconds), "whole is {seconds}s");

        // A taken name writes nothing and keeps the draft.
        let taken = root.join("00 New/[VINYL 000016-B1] Definition - Odyssee.mp3");
        fs::write(&taken, b"x").unwrap();
        assert!(finish_draft(&root, &draft, None)
            .unwrap_err()
            .contains("already exists"));
        assert!(!root
            .join("00 New/[VINYL 000016-A1] Definition - Raven.mp3")
            .exists());
        fs::remove_file(&taken).unwrap();

        let written = finish_draft(&root, &draft, None).unwrap();
        assert_eq!(written.len(), 2);
        assert!(!dir.exists());
        let info = super::super::track_info_from_path(Path::new(&written[0]));
        assert_eq!(info.title.as_deref(), Some("[VINYL 000016-A1] Raven"));
        assert_eq!(info.artist.as_deref(), Some("Definition"));
        assert_eq!(info.album.as_deref(), Some("Lux EP"));
        assert_eq!(info.year.as_deref(), Some("2019"));
        assert_eq!(info.rating, 0);
        let b1 = super::super::track_info_from_path(Path::new(&written[1]));
        assert_eq!(
            (b1.rating, b1.bpm.as_deref(), b1.musical_key.as_deref()),
            (4, Some("122"), Some("7A"))
        );
        assert_eq!(
            existing_release(&root, "definition:music", "def016"),
            Some("000016".to_string())
        );

        // The Vinyls view groups both tracks under one record, read from the tags.
        let records = collect_records(&root);
        assert_eq!(records.len(), 1);
        let record = &records[0];
        assert_eq!(
            (
                record.id.as_str(),
                record.release.as_str(),
                record.catno.as_str(),
                record.year.as_str()
            ),
            ("000016", "Lux EP", "DEF016", "2019")
        );
        let tracks: Vec<_> = record
            .tracks
            .iter()
            .map(|t| (t.position.as_str(), t.title.as_str(), t.location.as_str()))
            .collect();
        assert_eq!(
            tracks,
            vec![("A1", "Raven", "00 New"), ("B1", "Odyssee", "00 New")]
        );

        // Deleting moves the files to the trash: no longer listed or "already added", but the ID stays taken.
        assert!(vinyl_delete_record(root_s.clone(), "000099".into()).is_err());
        assert_eq!(
            vinyl_delete_record(root_s.clone(), "000016".into()).unwrap(),
            2
        );
        assert!(root
            .join("_BACKUP_ORGANIZE/_TRASH/[VINYL 000016-A1] Definition - Raven.mp3")
            .is_file());
        assert!(collect_records(&root).is_empty());
        assert_eq!(existing_release(&root, "Definition:Music", "DEF016"), None);
        assert_eq!(next_id(std::slice::from_ref(&root)), "000017");
        fs::remove_dir_all(root).unwrap();
    }

    /// A silent MP3 with the tags Finish would write.
    fn write_track(path: &Path, id: &str, track: DraftTrack) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut frame = vec![0xFF, 0xFB, 0x90, 0x64];
        frame.resize(417, 0);
        fs::write(path, frame.repeat(200)).unwrap();
        let draft = Draft {
            id: id.into(),
            title: "Lux EP".into(),
            label: "Definition:Music".into(),
            ..Default::default()
        };
        write_vinyl_tags(path, &draft, &track, None).unwrap();
    }

    #[test]
    fn stickers_group_records_and_fall_back_to_rekordbox() {
        let root = temp_root("stickers");
        let track = |position: &str, title: &str| DraftTrack {
            position: position.into(),
            artist: "Definition".into(),
            title: title.into(),
            ..Default::default()
        };
        write_track(
            &root.join("Melodic Techno/2019/[VINYL 000017-A1] Definition - Raven.mp3"),
            "000017",
            DraftTrack {
                rating: Some(3),
                bpm: Some(122),
                key: Some("Ebm".into()),
                ..track("A1", "Raven")
            },
        );
        // "ü" decomposed on disk; rekordbox stores it composed.
        let a2 = root.join("Deep House/2019/[VINYL 000017-A2] Definition - Lu\u{308}x.mp3");
        write_track(&a2, "000017", track("A2", "Lux"));
        write_track(
            &root.join("00 New/[VINYL 000017-B1] Definition - Odyssee.mp3"),
            "000017",
            track("B1", "Odyssee"),
        );

        let mut records = collect_records(&root);
        assert_eq!(records.len(), 1);
        assert_eq!(
            (
                records[0].id.as_str(),
                records[0].label.as_str(),
                records[0].release.as_str()
            ),
            ("000017", "Definition:Music", "Lux EP")
        );
        let fields = |t: &VinylTrack| {
            [&t.position, &t.key, &t.bpm, &t.genre, &t.artist, &t.title].map(|v| v.to_string())
        };
        assert_eq!(records[0].tracks[0].stars, 3);
        assert_eq!(
            fields(&records[0].tracks[0]),
            ["A1", "2A", "122", "Melodic Techno", "Definition", "Raven"]
        );
        assert_eq!(
            fields(&records[0].tracks[1]),
            ["A2", "", "", "Deep House", "Definition", "Lux"]
        );
        assert_eq!(
            fields(&records[0].tracks[2]),
            ["B1", "", "", "", "Definition", "Odyssee"]
        );

        // rekordbox has analysed A1 (its tags win) and A2 (nothing in the tags), but not B1.
        fs::create_dir_all(root.join("_db")).unwrap();
        let location = rbl_db::fixture::build(&root.join("_db"), Default::default()).unwrap();
        for (index, path) in [
            records[0].tracks[0].path.clone(),
            a2.to_string_lossy().replace("u\u{308}", "\u{fc}"),
        ]
        .iter()
        .enumerate()
        {
            rbl_db::fixture::point_at_audio(&location, index, path, 5).unwrap();
            rbl_db::fixture::set_tempo(&location, index, 12_460).unwrap();
        }
        let library = rbl_db::Library::open(location.clone(), rbl_db::OpenMode::ReadWrite).unwrap();
        let sql = "INSERT INTO djmdKey (ID, ScaleName, created_at, updated_at) VALUES ('k1', 'Dm', '', '')";
        library.connection().execute(sql, []).unwrap();
        library
            .connection()
            .execute("UPDATE djmdContent SET KeyID = 'k1'", [])
            .unwrap();
        drop(library);
        let mut gone = location.clone();
        gone.master_db = root.join("_db/missing.db");
        assert!(fill_from_rekordbox(&mut records, gone).is_err());
        assert_eq!(fields(&records[0].tracks[1])[1..3], ["", ""]);
        fill_from_rekordbox(&mut records, location).unwrap();
        assert_eq!(fields(&records[0].tracks[0])[1..3], ["2A", "122"]);
        assert_eq!(fields(&records[0].tracks[1])[1..3], ["7A", "125"]);
        assert_eq!(fields(&records[0].tracks[2])[1..3], ["", ""]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn positions_sort_by_side_then_number() {
        let mut positions = ["B1", "A10", "A2", "10", "2", "A1", "AA1"];
        positions.sort_by_key(|p| side_order(p));
        assert_eq!(positions, ["2", "10", "A1", "A2", "A10", "AA1", "B1"]);
    }

    #[test]
    fn keys_become_camelot() {
        let found = [
            "Ebm",
            "8A",
            "C",
            "1m",
            "1d",
            "6m",
            "12d",
            "Am",
            "",
            "13m",
            "Off key",
            "F♯m",
            "B♭",
            "Tonalität é",
        ]
        .map(camelot);
        assert_eq!(
            found,
            [
                "2A",
                "8A",
                "8B",
                "8A",
                "8B",
                "1A",
                "7B",
                "8A",
                "",
                "13m",
                "Off key",
                "11A",
                "6B",
                "Tonalität é"
            ]
        );
    }

    #[test]
    fn printed_ids_round_trip() {
        let root = temp_root("printed");
        let root_s = root.to_string_lossy().to_string();
        assert!(load_printed(&root).unwrap().is_empty());
        vinyl_mark_printed(root_s.clone(), vec!["000017".into(), "000016".into()]).unwrap();
        vinyl_mark_printed(root_s.clone(), vec!["000017".into(), "000020".into()]).unwrap();
        assert_eq!(
            load_printed(&root).unwrap().into_iter().collect::<Vec<_>>(),
            ["000016", "000017", "000020"]
        );
        assert!(vinyl_mark_printed(root_s.clone(), vec!["../x".into()]).is_err());
        // A damaged file is reported, not overwritten.
        fs::write(printed_file(&root), "oops").unwrap();
        assert!(vinyl_mark_printed(root_s, vec!["000021".into()]).is_err());
        assert_eq!(fs::read_to_string(printed_file(&root)).unwrap(), "oops");
        fs::remove_dir_all(root).unwrap();
    }
}
