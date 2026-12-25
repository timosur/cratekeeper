//! Release years from MusicBrainz.

use crate::library::is_valid_year;
use crate::vinyl::strip_vinyl_prefix;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::thread;

#[derive(Deserialize)]
pub(crate) struct ReleaseLookupRequest {
    artist: String,
    title: String,
}

#[derive(Serialize)]
pub(crate) struct ReleaseMatch {
    title: String,
    artist: String,
    year: String,
    score: String,
}

// async: runs off the main thread, so the window stays live and progress events arrive during retries.
#[tauri::command(async)]
pub(crate) fn lookup_release_year(
    app: tauri::AppHandle,
    request: ReleaseLookupRequest,
) -> Result<Vec<ReleaseMatch>, String> {
    use tauri::Emitter;
    release_matches(request, &|message: String| {
        let _ = app.emit("release-lookup-progress", message);
    })
}

/// The lookup itself; `progress` hears what takes a while.
pub(crate) fn release_matches(
    request: ReleaseLookupRequest,
    progress: &dyn Fn(String),
) -> Result<Vec<ReleaseMatch>, String> {
    let artist = request.artist.trim();
    let title = strip_vinyl_prefix(request.title.trim());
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
    let mut response = musicbrainz_search(&client, query, progress)?;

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
            progress,
        )?;
    }

    Ok(matches_in(&response))
}

/// The recordings of a search answer that have a release date.
fn matches_in(response: &Value) -> Vec<ReleaseMatch> {
    response["recordings"]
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
        .collect()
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

#[cfg(test)]
mod tests {
    use super::matches_in;
    use serde_json::json;

    #[test]
    fn matches_carry_the_first_release_year_and_undated_ones_are_left_out() {
        let found = matches_in(&json!({ "recordings": [
            { "title": "Raven", "first-release-date": "2019-03-01", "score": 100,
              "artist-credit": [{ "name": "Definition" }] },
            { "title": "Undated" },
            { "title": "Bare", "first-release-date": "1998" },
        ]}));
        let shown: Vec<_> = found
            .iter()
            .map(|m| (m.title.as_str(), m.artist.as_str(), m.year.as_str()))
            .collect();
        assert_eq!(
            shown,
            [("Raven", "Definition", "2019"), ("Bare", "", "1998")]
        );
    }

    #[test]
    fn lookup_falls_back_from_mix_title() {
        assert_eq!(
            "My Friends",
            "My Friends (Radio Edit)".split('(').next().unwrap().trim()
        );
    }
}
