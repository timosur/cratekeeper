//! Track search on Bandcamp, through the endpoint its own search box uses.

use crate::vinyl::discogs::{http, send_retrying};
use serde::{Deserialize, Serialize};

const SEARCH: &str = "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic";
const UNREADABLE: &str = "Could not read Bandcamp's answer. It may have changed its search; check for a Cratekeeper update.";

#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct Hit {
    title: String,
    artist: String,
    /// The track's page, only when it is on Bandcamp itself.
    url: Option<String>,
}

#[derive(Deserialize)]
struct Answer {
    auto: Results,
}

#[derive(Deserialize)]
struct Results {
    results: Vec<Found>,
}

#[derive(Deserialize)]
struct Found {
    name: String,
    band_name: String,
    item_url_path: String,
}

fn read_hits(body: &str) -> Result<Vec<Hit>, String> {
    let answer: Answer = serde_json::from_str(body).map_err(|_| UNREADABLE)?;
    Ok(answer
        .auto
        .results
        .into_iter()
        .map(|found| Hit {
            url: direct_link(&found.item_url_path),
            title: found.name,
            artist: found.band_name,
        })
        .collect())
}

/// The opener's URL patterns can't tell hosts apart, so this decides what is opened.
fn direct_link(url: &str) -> Option<String> {
    let url = reqwest::Url::parse(url).ok()?;
    let host = url.host_str()?;
    let on_bandcamp = host == "bandcamp.com" || host.ends_with(".bandcamp.com");
    (url.scheme() == "https" && on_bandcamp).then(|| url.to_string())
}

#[tauri::command(async)]
pub(crate) fn bandcamp_search(query: String) -> Result<Vec<Hit>, String> {
    let client = http()?;
    let body = serde_json::json!({ "search_text": query, "search_filter": "t", "full_page": false, "fan_id": null });
    let response = send_retrying(|| client.post(SEARCH).json(&body))
        .map_err(|e| format!("Could not reach Bandcamp: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("Bandcamp answered {}.", response.status()));
    }
    let answer = response
        .text()
        .map_err(|e| format!("Could not reach Bandcamp: {e}"))?;
    read_hits(&answer)
}

#[cfg(test)]
mod tests {
    use super::*;

    // A real answer to "Amon Tobin Lost & Found", trimmed.
    const SAMPLE: &str = r#"{"auto":{"results":[
        {"type":"t","id":3963480115,"name":"Lost & Found","band_name":"Amon Tobin","album_name":"ISAM","item_url_root":"https://music.amontobin.com","item_url_path":"https://music.amontobin.com/track/lost-found"},
        {"type":"t","id":4145449775,"name":"Lost & Found (Frank Riggio Remix)","band_name":"Amon Tobin","item_url_path":"https://frankriggio.bandcamp.com/track/lost-found-frank-riggio-remix"}
    ],"time_ms":138},"tag":{},"genre":{}}"#;

    #[test]
    fn results_are_read_and_an_own_domain_is_not_linked() {
        let hit = |title: &str, url: Option<&str>| Hit {
            title: title.into(),
            artist: "Amon Tobin".into(),
            url: url.map(String::from),
        };
        assert_eq!(
            read_hits(SAMPLE).unwrap(),
            [
                hit("Lost & Found", None),
                hit(
                    "Lost & Found (Frank Riggio Remix)",
                    Some("https://frankriggio.bandcamp.com/track/lost-found-frank-riggio-remix")
                ),
            ]
        );
    }

    #[test]
    fn only_https_pages_on_bandcamp_are_linked() {
        for url in [
            "https://bandcamp.com/track/a",
            "https://x.bandcamp.com/track/a",
        ] {
            assert_eq!(direct_link(url).as_deref(), Some(url));
        }
        for url in [
            "http://x.bandcamp.com/track/a",
            "https://evil.com/.bandcamp.com/",
            "https://x.bandcamp.com@evil.com/track/a",
            "https://evilbandcamp.com/track/a",
            "https://x.bandcamp.com.evil.com/track/a",
            "file:///x.bandcamp.com",
            "track/a",
        ] {
            assert_eq!(direct_link(url), None, "{url}");
        }
    }

    #[test]
    fn an_unreadable_answer_is_an_error() {
        for body in [
            "<html>",
            "{}",
            r#"{"auto":{}}"#,
            r#"{"auto":{"results":[{"name":"x"}]}}"#,
        ] {
            assert_eq!(read_hits(body).unwrap_err(), UNREADABLE, "{body}");
        }
    }
}
