//! A public Spotify playlist, read without a login from the page Spotify offers for embedding.

use crate::vinyl::discogs::http;
use serde::Serialize;
use serde_json::Value;

const NOT_A_LINK: &str = "That is not a Spotify playlist link.";
const NOT_SHOWN: &str = "Spotify doesn't show this playlist. Check that it is public.";
const UNREADABLE: &str = "Could not read the playlist. Spotify may have changed its page; check for a Cratekeeper update.";
/// The embed page never lists more entries than this.
const LIMIT: usize = 100;

#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct PlaylistTrack {
    /// As Spotify writes them: joined by a comma and a no-break space.
    artists: String,
    title: String,
    duration_seconds: f64,
}

#[derive(Serialize, Debug)]
pub(crate) struct Playlist {
    name: String,
    tracks: Vec<PlaylistTrack>,
    /// Spotify gave as many entries as it ever does, so there may be more.
    capped: bool,
    /// The playlist's length, asked for only when capped.
    total: Option<u32>,
}

/// The ID in a playlist link. The request is built from it alone, so pasted text never chooses the host.
fn playlist_id(link: &str) -> Option<&str> {
    let link = link.trim();
    let id = match link.strip_prefix("spotify:playlist:") {
        Some(id) => id,
        None => {
            let address = link
                .strip_prefix("https://")
                .or_else(|| link.strip_prefix("http://"))
                .unwrap_or(link);
            let path = address.strip_prefix("open.spotify.com/")?;
            let path = path.split(['?', '#']).next()?.trim_end_matches('/');
            let path = match path.split_once('/') {
                Some((locale, rest)) if locale.starts_with("intl-") => rest,
                _ => path,
            };
            path.strip_prefix("playlist/")?
        }
    };
    (id.len() == 22 && id.bytes().all(|b| b.is_ascii_alphanumeric())).then_some(id)
}

/// Name, tracks and number of entries, from the JSON inside the embed page.
fn read_embed(html: &str) -> Result<(String, Vec<PlaylistTrack>, usize), String> {
    let data: Value = html
        .split_once(r#"<script id="__NEXT_DATA__""#)
        .and_then(|(_, rest)| rest.split_once('>'))
        .and_then(|(_, rest)| rest.split_once("</script>"))
        .and_then(|(json, _)| serde_json::from_str(json).ok())
        .ok_or(UNREADABLE)?;
    let props = &data["props"]["pageProps"];
    // An unknown or private playlist still answers 200; the status is in the data.
    if props["status"]
        .as_u64()
        .is_some_and(|s| (400..500).contains(&s))
    {
        return Err(NOT_SHOWN.to_string());
    }
    let entity = &props["state"]["data"]["entity"];
    let (Some(name), Some(entries)) = (entity["name"].as_str(), entity["trackList"].as_array())
    else {
        return Err(UNREADABLE.to_string());
    };
    let mut tracks = Vec::new();
    for entry in entries {
        match entry["entityType"].as_str() {
            Some("track") => tracks.push(read_track(entry).ok_or(UNREADABLE)?),
            Some(_) => {}
            None => return Err(UNREADABLE.to_string()),
        }
    }
    Ok((name.to_string(), tracks, entries.len()))
}

fn read_track(entry: &Value) -> Option<PlaylistTrack> {
    Some(PlaylistTrack {
        artists: entry["subtitle"].as_str()?.to_string(),
        title: entry["title"].as_str()?.to_string(),
        duration_seconds: entry["duration"].as_f64()? / 1000.0,
    })
}

/// The playlist's length, from its page on the web player.
fn read_length(html: &str) -> Option<u32> {
    let (_, rest) = html.split_once(r#"name="music:song_count" content=""#)?;
    rest.split_once('"')?.0.parse().ok()
}

fn load(link: &str, get: impl Fn(&str) -> Result<String, String>) -> Result<Playlist, String> {
    let id = playlist_id(link).ok_or(NOT_A_LINK)?;
    let page = get(&format!("https://open.spotify.com/embed/playlist/{id}"))?;
    let (name, tracks, entries) = read_embed(&page)?;
    let capped = entries >= LIMIT;
    // The length only words a note, so failing to get it is not an error.
    let total = capped
        .then(|| get(&format!("https://open.spotify.com/playlist/{id}")).ok())
        .flatten()
        .and_then(|page| read_length(&page));
    Ok(Playlist {
        name,
        tracks,
        capped,
        total,
    })
}

#[tauri::command(async)]
pub(crate) fn load_playlist(link: String) -> Result<Playlist, String> {
    let client = http()?;
    load(&link, |url| {
        let response = client
            .get(url)
            .send()
            .map_err(|e| format!("Could not reach Spotify: {e}"))?;
        if response.status() == reqwest::StatusCode::NOT_FOUND {
            return Err(NOT_SHOWN.to_string());
        }
        response
            .error_for_status()
            .and_then(|r| r.text())
            .map_err(|e| format!("Could not reach Spotify: {e}"))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::cell::RefCell;

    const ID: &str = "37i9dQZF1DX6J5NfMJS675";

    fn page(page_props: Value) -> String {
        let data = json!({ "props": { "pageProps": page_props }, "page": "/playlist/[id]" });
        format!(
            r#"<html><head></head><body><div id="__next"></div><script id="__NEXT_DATA__" type="application/json">{data}</script></body></html>"#
        )
    }

    fn entry(kind: &str, title: &str, artists: &str) -> Value {
        json!({ "uri": format!("spotify:{kind}:x"), "title": title, "subtitle": artists, "duration": 141_600, "isPlayable": true, "entityType": kind })
    }

    fn embed(entries: Vec<Value>) -> String {
        page(
            json!({ "state": { "data": { "entity": { "type": "playlist", "name": "Rock Classics", "trackList": entries } } } }),
        )
    }

    fn hundred() -> String {
        embed(
            (0..100)
                .map(|i| entry("track", &format!("T{i}"), "A"))
                .collect(),
        )
    }

    const LENGTH_PAGE: &str = r#"<head><meta name="music:song_count" content="200"/></head>"#;

    /// Loads with canned pages and returns what was requested.
    fn load_with(
        link: &str,
        embed: Result<String, String>,
        full: Result<String, String>,
    ) -> (Result<Playlist, String>, Vec<String>) {
        let requested = RefCell::new(Vec::new());
        let loaded = load(link, |url| {
            requested.borrow_mut().push(url.to_string());
            if url.contains("/embed/") {
                embed.clone()
            } else {
                full.clone()
            }
        });
        (loaded, requested.into_inner())
    }

    fn load_embed(html: String) -> Result<Playlist, String> {
        load_with(
            &format!("spotify:playlist:{ID}"),
            Ok(html),
            Err("unused".into()),
        )
        .0
    }

    #[test]
    fn every_form_of_a_playlist_link_requests_the_same_embed_page() {
        for link in [
            format!("https://open.spotify.com/playlist/{ID}?si=abc"),
            format!("  https://open.spotify.com/intl-de/playlist/{ID}\n"),
            format!("http://open.spotify.com/playlist/{ID}/"),
            format!("open.spotify.com/playlist/{ID}#x"),
            format!("spotify:playlist:{ID}"),
        ] {
            let (loaded, requested) = load_with(&link, Ok(embed(vec![])), Err("unused".into()));
            assert!(loaded.is_ok(), "{link}");
            assert_eq!(
                requested,
                [format!("https://open.spotify.com/embed/playlist/{ID}")],
                "{link}"
            );
        }
    }

    #[test]
    fn other_links_and_text_are_refused_without_a_request() {
        for link in [
            format!("https://open.spotify.com/album/{ID}"),
            format!("spotify:album:{ID}"),
            format!("https://example.com/playlist/{ID}"),
            format!("https://open.spotify.com.example.com/playlist/{ID}"),
            format!("https://example.com/?u=https://open.spotify.com/playlist/{ID}"),
            "https://open.spotify.com/playlist/short".to_string(),
            format!("https://open.spotify.com/playlist/{ID}x"),
            "spotify:playlist:../../../../etc/passwd1".to_string(),
            "Domino".to_string(),
            String::new(),
        ] {
            let (loaded, requested) = load_with(&link, Ok(embed(vec![])), Err("unused".into()));
            assert_eq!(loaded.unwrap_err(), NOT_A_LINK, "{link}");
            assert!(requested.is_empty(), "{link}");
        }
    }

    #[test]
    fn the_name_and_tracks_are_read_in_playlist_order_without_podcast_episodes() {
        let playlist = load_embed(embed(vec![
            entry("track", "The Chain", "Fleetwood Mac"),
            entry("episode", "Talk", "A Show"),
            entry("track", "Domino", "Oxia,\u{a0}Space 92"),
        ]))
        .unwrap();
        assert_eq!(playlist.name, "Rock Classics");
        let track = |title: &str, artists: &str| PlaylistTrack {
            artists: artists.into(),
            title: title.into(),
            duration_seconds: 141.6,
        };
        assert_eq!(
            playlist.tracks,
            [
                track("The Chain", "Fleetwood Mac"),
                track("Domino", "Oxia,\u{a0}Space 92")
            ]
        );
        assert!(!playlist.capped);
    }

    #[test]
    fn a_playlist_spotify_does_not_show_is_said_so() {
        let not_found = page(json!({ "status": 404, "title": "Page not found" }));
        assert_eq!(load_embed(not_found).unwrap_err(), NOT_SHOWN);
    }

    #[test]
    fn a_page_without_readable_tracks_is_an_error() {
        for html in [
            "<html>new design</html>".to_string(),
            r#"<script id="__NEXT_DATA__" type="application/json">{"broken</script>"#.to_string(),
            page(json!({ "state": {} })),
            embed(vec![
                json!({ "title": "no kind", "subtitle": "A", "duration": 1 }),
            ]),
            embed(vec![
                json!({ "entityType": "track", "subtitle": "A", "duration": 1 }),
            ]),
        ] {
            assert_eq!(load_embed(html.clone()).unwrap_err(), UNREADABLE, "{html}");
        }
    }

    #[test]
    fn a_failed_request_keeps_its_reason() {
        let (loaded, _) = load_with(
            &format!("spotify:playlist:{ID}"),
            Err("Could not reach Spotify: offline".into()),
            Err("unused".into()),
        );
        assert_eq!(loaded.unwrap_err(), "Could not reach Spotify: offline");
    }

    #[test]
    fn the_length_of_a_capped_playlist_comes_from_its_page() {
        let (loaded, requested) = load_with(
            &format!("spotify:playlist:{ID}"),
            Ok(hundred()),
            Ok(LENGTH_PAGE.into()),
        );
        let playlist = loaded.unwrap();
        assert_eq!(
            (playlist.tracks.len(), playlist.capped, playlist.total),
            (100, true, Some(200))
        );
        assert_eq!(
            requested[1],
            format!("https://open.spotify.com/playlist/{ID}")
        );
    }

    #[test]
    fn a_capped_playlist_of_unknown_length_still_loads() {
        for full in [Err("offline".to_string()), Ok("<head></head>".to_string())] {
            let (loaded, _) = load_with(&format!("spotify:playlist:{ID}"), Ok(hundred()), full);
            let playlist = loaded.unwrap();
            assert_eq!((playlist.capped, playlist.total), (true, None));
        }
    }

    #[test]
    fn episodes_count_towards_the_cap() {
        let mut entries: Vec<Value> = (0..99)
            .map(|i| entry("track", &format!("T{i}"), "A"))
            .collect();
        entries.push(entry("episode", "Talk", "A Show"));
        let (loaded, requested) = load_with(
            &format!("spotify:playlist:{ID}"),
            Ok(embed(entries)),
            Ok(LENGTH_PAGE.into()),
        );
        let playlist = loaded.unwrap();
        assert_eq!((playlist.tracks.len(), playlist.capped), (99, true));
        assert_eq!(requested.len(), 2);
    }
}
