//! The Discogs token, search and releases.

use crate::vinyl::drafts::{Draft, DraftTrack};
use serde::Serialize;
use serde_json::Value;
use std::thread;
use std::time::Duration;

const KEYCHAIN_SERVICE: &str = "cratekeeper";

const KEYCHAIN_USER: &str = "discogs";

const USER_AGENT: &str = concat!(
    "Cratekeeper/",
    env!("CARGO_PKG_VERSION"),
    " +https://github.com/timosur/cratekeeper"
);

const TOKEN_REJECTED: &str = "Discogs rejected the token.";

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
pub(crate) fn vinyl_has_token() -> bool {
    token().is_ok()
}

#[tauri::command]
pub(crate) fn vinyl_set_token(token: String) -> Result<(), String> {
    let token = token.trim();
    if token.is_empty() {
        return Err("Enter a Discogs token.".to_string());
    }
    token_entry()?
        .set_password(token)
        .map_err(|e| format!("Could not save the token in the Keychain: {e}"))
}

#[tauri::command]
pub(crate) fn vinyl_clear_token() -> Result<(), String> {
    match token_entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Could not remove the token: {e}")),
    }
}

pub(crate) fn http_builder() -> reqwest::blocking::ClientBuilder {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent(USER_AGENT)
}

pub(crate) fn http() -> Result<reqwest::blocking::Client, String> {
    http_builder().build().map_err(|e| e.to_string())
}

/// Sends again on a rate limit, a 5xx or a timeout, which all clear within seconds.
pub(crate) fn send_retrying(
    request: impl Fn() -> reqwest::blocking::RequestBuilder,
) -> reqwest::Result<reqwest::blocking::Response> {
    const ATTEMPTS: u32 = 4;
    let mut attempt = 1;
    loop {
        let sent = request().send();
        let transient = match &sent {
            Ok(r) => {
                r.status().is_server_error() || r.status() == reqwest::StatusCode::TOO_MANY_REQUESTS
            }
            Err(e) => e.is_timeout() || e.is_connect(),
        };
        if !transient || attempt == ATTEMPTS {
            return sent;
        }
        thread::sleep(Duration::from_secs(1 << attempt));
        attempt += 1;
    }
}

/// The answer whatever its status, except a rejected token. The token goes in a header only, so no
/// error names it.
pub(crate) fn discogs_send_to(
    base: &str,
    token: &str,
    path: &str,
    query: &[(&str, String)],
) -> Result<reqwest::blocking::Response, String> {
    let client = http()?;
    let response = send_retrying(|| {
        client
            .get(format!("{base}{path}"))
            .query(query)
            .header("Authorization", format!("Discogs token={token}"))
    })
    .map_err(|e| format!("Discogs request failed: {e}"))?;
    if response.status() == reqwest::StatusCode::UNAUTHORIZED {
        return Err(format!("{TOKEN_REJECTED} Enter a new one."));
    }
    Ok(response)
}

pub(crate) fn discogs_send(
    path: &str,
    query: &[(&str, String)],
) -> Result<reqwest::blocking::Response, String> {
    discogs_send_to("https://api.discogs.com", &token()?, path, query)
}

pub(crate) fn discogs_json(response: reqwest::blocking::Response) -> Result<Value, String> {
    response
        .error_for_status()
        .map_err(|e| format!("Discogs request failed: {e}"))?
        .json()
        .map_err(|e| format!("Could not read the Discogs response: {e}"))
}

pub(crate) fn discogs_get(path: &str, query: &[(&str, String)]) -> Result<Value, String> {
    discogs_json(discogs_send(path, query)?)
}

pub(crate) fn text(value: &Value) -> String {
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

/// A release's tracks, each with its own artists, else the release's.
pub(crate) fn release_tracks(release: &Value) -> impl Iterator<Item = (&Value, String)> {
    let artist = join_artists(&release["artists"]);
    release["tracklist"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|t| t["type_"].as_str().unwrap_or("track") == "track")
        .map(move |t| {
            let own = join_artists(&t["artists"]);
            (t, if own.is_empty() { artist.clone() } else { own })
        })
}

pub(crate) fn draft_from_release(id: String, release: &Value) -> Draft {
    let artist = join_artists(&release["artists"]);
    let label = &release["labels"][0];
    let tracks = release_tracks(release)
        .map(|(t, artist)| DraftTrack {
            position: text(&t["position"]),
            artist,
            title: text(&t["title"]),
            ..Default::default()
        })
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
        created: 0,
        revision: 0,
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
        tracks,
    }
}

#[derive(Serialize)]
pub(crate) struct DiscogsResult {
    id: u64,
    title: String,
    label: String,
    catno: String,
    year: String,
    format: String,
    thumb: String,
}

#[tauri::command(async)]
pub(crate) fn vinyl_search(query: String) -> Result<Vec<DiscogsResult>, String> {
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

pub(crate) fn download_cover(url: &str) -> Option<Vec<u8>> {
    if url.is_empty() {
        return None;
    }
    let response = http().ok()?.get(url).send().ok()?.error_for_status().ok()?;
    response.bytes().ok().map(|b| b.to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_rate_limited_request_is_sent_again() {
        use std::io::{Read, Write};
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", server.local_addr().unwrap());
        thread::spawn(move || {
            for status in ["429 Too Many Requests", "200 OK"] {
                let (mut stream, _) = server.accept().unwrap();
                let _ = stream.read(&mut [0; 1024]);
                let answer =
                    format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                stream.write_all(answer.as_bytes()).unwrap();
            }
        });
        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .build()
            .unwrap();
        let response = send_retrying(|| client.get(&url)).unwrap();
        assert_eq!(response.status(), reqwest::StatusCode::OK);
    }

    #[test]
    fn discogs_release_becomes_a_draft() {
        let release = serde_json::json!({
            "id": 123, "uri": "https://www.discogs.com/release/123-Lux-EP", "title": "Lux EP", "year": 2019,
            "artists": [{"name": "Definition (3)", "anv": "", "join": "&"}, {"name": "Raven", "anv": "", "join": ""}],
            "labels": [{"name": "Definition:Music (2)", "catno": "DEF016"}],
            "formats": [{"name": "Vinyl", "descriptions": ["12\"", "EP"]}],
            "styles": ["Deep House", "Melodic Techno"],
            "images": [{"type": "secondary", "uri": "b.jpg"}, {"type": "primary", "uri": "a.jpg"}],
            "tracklist": [
                {"position": "", "type_": "heading", "title": "Side A"},
                {"position": "A1", "type_": "track", "title": "Raven"},
                {"position": "B1", "type_": "track", "title": "Odyssee", "artists": [{"name": "Lux", "join": ""}]}
            ]
        });
        let draft = draft_from_release("000016".into(), &release);
        assert_eq!(draft.artist, "Definition & Raven");
        assert_eq!(draft.label, "Definition:Music");
        assert_eq!(
            (draft.catno.as_str(), draft.year.as_str()),
            ("DEF016", "2019")
        );
        assert_eq!(draft.format, "Vinyl, 12\", EP");
        assert_eq!(draft.cover_url, "a.jpg");
        let tracks: Vec<_> = draft
            .tracks
            .iter()
            .map(|t| (t.position.as_str(), t.artist.as_str(), t.title.as_str()))
            .collect();
        assert_eq!(
            tracks,
            vec![
                ("A1", "Definition & Raven", "Raven"),
                ("B1", "Lux", "Odyssee")
            ]
        );
    }
}
