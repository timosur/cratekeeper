//! Whether a playlist track is out on vinyl, and what Discogs' sellers ask for it.

use crate::intake::bandcamp::Price;
use crate::vinyl::discogs::{discogs_json, discogs_send, release_tracks, text};
use reqwest::blocking::Response;
use serde::Serialize;
use serde_json::Value;

/// How many releases are checked per track, to stay within Discogs' rate limit.
const CANDIDATES: usize = 3;

#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct Track {
    title: String,
    artist: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct Offer {
    /// The release's title.
    title: String,
    tracks: Vec<Track>,
    for_sale: u64,
}

fn read_candidates(found: &Value) -> Vec<u64> {
    let results = found["results"].as_array().into_iter().flatten();
    results
        .filter_map(|result| result["id"].as_u64())
        .take(CANDIDATES)
        .collect()
}

/// The answer's JSON, or nothing when Discogs no longer has what was asked for.
fn found(response: Response) -> Result<Option<Value>, String> {
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    discogs_json(response).map(Some)
}

fn read_offer(release: &Value) -> Offer {
    let tracks = release_tracks(release)
        .map(|(t, artist)| Track {
            title: text(&t["title"]),
            artist,
        })
        .collect();
    Offer {
        title: text(&release["title"]),
        tracks,
        for_sale: release["num_for_sale"].as_u64().unwrap_or(0),
    }
}

fn read_price(stats: &Value) -> Option<Price> {
    let lowest = &stats["lowest_price"];
    Price::new(lowest["value"].as_f64()?, lowest["currency"].as_str()?)
}

/// Sends a request to Discogs; the tests send theirs elsewhere, without the Keychain.
type Send<'a> = &'a dyn Fn(&str, &[(&str, String)]) -> Result<Response, String>;

fn search(send: Send, artist: String, title: String) -> Result<Vec<u64>, String> {
    let query = [
        ("artist", artist),
        ("track", title),
        ("format", "Vinyl".to_string()),
        ("type", "release".to_string()),
        ("per_page", CANDIDATES.to_string()),
    ];
    let found = discogs_json(send("/database/search", &query)?)?;
    Ok(read_candidates(&found))
}

fn lowest_price(send: Send, id: u64) -> Result<Option<Price>, String> {
    let query = [("curr_abbr", "EUR".to_string())];
    let stats = found(send(&format!("/marketplace/stats/{id}"), &query)?)?;
    Ok(stats.as_ref().and_then(read_price))
}

/// Releases that may have the track. Discogs matches loosely, so their tracklists have to be read.
#[tauri::command(async)]
pub(crate) fn vinyl_candidates(artist: String, title: String) -> Result<Vec<u64>, String> {
    search(&discogs_send, artist, title)
}

#[tauri::command(async)]
pub(crate) fn vinyl_offer(id: u64) -> Result<Option<Offer>, String> {
    let release = found(discogs_send(&format!("/releases/{id}"), &[])?)?;
    Ok(release.as_ref().map(read_offer))
}

/// The lowest price in euros, from any country; nothing when no copy is for sale.
#[tauri::command(async)]
pub(crate) fn vinyl_price(id: u64) -> Result<Option<Price>, String> {
    lowest_price(&discogs_send, id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vinyl::discogs::discogs_send_to;
    use serde_json::json;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::sync::mpsc;
    use std::thread;

    /// A server for one request: its address, and the request line it got.
    fn server(status: &'static str, body: &'static str) -> (String, mpsc::Receiver<String>) {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", server.local_addr().unwrap());
        let (sent, got) = mpsc::channel();
        thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            let mut request = String::new();
            BufReader::new(&stream).read_line(&mut request).unwrap();
            let _ = sent.send(request.trim_end().to_string());
            let length = body.len();
            let answer = format!(
                "HTTP/1.1 {status}\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n{body}"
            );
            stream.write_all(answer.as_bytes()).unwrap();
        });
        (base, got)
    }

    /// What a request with a token gets from a server that answers `status`.
    fn answered(status: &'static str, body: &'static str) -> Result<Option<Value>, String> {
        let (base, _got) = server(status, body);
        found(discogs_send_to(&base, "secret-token", "/releases/1", &[])?)
    }

    #[test]
    fn vinyl_releases_with_the_track_are_searched_and_the_price_is_asked_in_euros() {
        let (base, got) = server("200 OK", r#"{"results":[{"id":7}]}"#);
        let send = |path: &str, query: &[(&str, String)]| {
            discogs_send_to(&base, "secret-token", path, query)
        };
        assert_eq!(search(&send, "Oxia".into(), "Domino".into()), Ok(vec![7]));
        assert_eq!(
            got.recv().unwrap(),
            "GET /database/search?artist=Oxia&track=Domino&format=Vinyl&type=release&per_page=3 HTTP/1.1"
        );

        let (base, got) = server("200 OK", r#"{"lowest_price":null}"#);
        let send = |path: &str, query: &[(&str, String)]| {
            discogs_send_to(&base, "secret-token", path, query)
        };
        assert_eq!(lowest_price(&send, 7), Ok(None));
        assert_eq!(
            got.recv().unwrap(),
            "GET /marketplace/stats/7?curr_abbr=EUR HTTP/1.1"
        );
    }

    #[test]
    fn at_most_three_releases_are_taken_from_the_search() {
        let found = json!({ "pagination": { "items": 7 }, "results": [
            { "id": 29971453, "title": "Oxia - Domino Remixes", "master_id": 1473825 },
            { "title": "no id" }, { "id": 2 }, { "id": 3 }, { "id": 4 }
        ] });
        assert_eq!(read_candidates(&found), vec![29971453, 2, 3]);
        assert!(read_candidates(&json!({ "results": [] })).is_empty());
    }

    #[test]
    fn tracks_have_their_own_artists_or_the_releases() {
        let release = json!({
            "title": "ISAM", "artists": [{ "name": "Amon Tobin (9)" }], "num_for_sale": 12,
            "lowest_price": 22.0,
            "tracklist": [
                { "position": "", "type_": "heading", "title": "Side B" },
                { "position": "B2", "type_": "track", "title": "Lost & Found" },
                { "position": "B3", "type_": "track", "title": "Other", "artists": [{ "name": "Lux (2)" }] }
            ]
        });
        let track = |title: &str, artist: &str| Track {
            title: title.into(),
            artist: artist.into(),
        };
        assert_eq!(
            read_offer(&release),
            Offer {
                title: "ISAM".into(),
                tracks: vec![track("Lost & Found", "Amon Tobin"), track("Other", "Lux")],
                for_sale: 12,
            }
        );
    }

    #[test]
    fn the_price_is_read_in_its_currency() {
        let stats = json!({ "num_for_sale": 12, "lowest_price": { "value": 22.0, "currency": "EUR" }, "blocked_from_sale": false });
        assert_eq!(read_price(&stats), Price::new(22.0, "EUR"));
    }

    #[test]
    fn a_release_with_none_for_sale_has_no_price() {
        let stats = json!({ "num_for_sale": 0, "lowest_price": null, "blocked_from_sale": false });
        assert_eq!(read_price(&stats), None);
    }

    #[test]
    fn a_release_discogs_no_longer_has_is_nothing() {
        let gone = answered("404 Not Found", r#"{"message":"Release not found."}"#);
        assert_eq!(gone, Ok(None));
    }

    #[test]
    fn a_refused_request_is_an_error_without_the_token() {
        for (status, reason) in [
            ("403 Forbidden", "403"),
            ("401 Unauthorized", "rejected the token"),
        ] {
            let error = answered(status, "{}").unwrap_err();
            assert!(error.contains(reason), "{error}");
            assert!(!error.contains("secret-token"), "{error}");
        }
    }
}
