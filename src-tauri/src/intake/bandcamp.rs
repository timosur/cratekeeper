//! Track search on Bandcamp, through the endpoint its own search box uses, and a track page's price.

use crate::vinyl::discogs::{http, http_builder, send_retrying};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::Read;

const SEARCH: &str = "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic";
const UNREADABLE: &str = "Could not read Bandcamp's answer. It may have changed its search; check for a Cratekeeper update.";
const NOT_BANDCAMP: &str = "Not a page on Bandcamp.";
const NO_PRICE: &str = "No price on the Bandcamp page.";
/// A track page is about 190 KB.
const PAGE_LIMIT: u64 = 2_000_000;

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

#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct Price {
    amount: f64,
    currency: String,
}

impl Price {
    /// `Intl.NumberFormat` in the screen throws on anything but these.
    pub(crate) fn new(amount: f64, currency: &str) -> Option<Self> {
        let valid = amount >= 0.0
            && currency.len() == 3
            && currency.bytes().all(|b| b.is_ascii_uppercase());
        valid.then(|| Self {
            amount,
            currency: currency.into(),
        })
    }
}

/// The offer of the entry for `url` itself in the page's JSON-LD, not the album's.
fn read_price(page: &str, url: &str) -> Option<Price> {
    let (_, json) = page.split_once(r#"<script type="application/ld+json">"#)?;
    let (json, _) = json.split_once("</script>")?;
    let data: Value = serde_json::from_str(json).ok()?;
    let release = data["inAlbum"]["albumRelease"]
        .as_array()?
        .iter()
        .find(|release| release["@id"] == url)?;
    let amount = release["offers"]["price"].as_f64()?;
    let currency = release["offers"]["priceCurrency"].as_str()?;
    Price::new(amount, currency)
}

fn fetch_price(url: &str) -> Result<Price, String> {
    // A Bandcamp page can redirect to an artist's own domain, which was not checked.
    let client = http_builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let response =
        send_retrying(|| client.get(url)).map_err(|e| format!("Could not reach Bandcamp: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("Bandcamp answered {}.", response.status()));
    }
    let mut page = Vec::new();
    response
        .take(PAGE_LIMIT)
        .read_to_end(&mut page)
        .map_err(|e| format!("Could not reach Bandcamp: {e}"))?;
    read_price(&String::from_utf8_lossy(&page), url).ok_or_else(|| NO_PRICE.into())
}

#[tauri::command(async)]
pub(crate) fn bandcamp_price(url: String) -> Result<Price, String> {
    fetch_price(&direct_link(&url).ok_or(NOT_BANDCAMP)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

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

    /// A real track page, trimmed: the album's entry comes first and has no offer.
    fn page(url: &str, offers: &str) -> String {
        format!(
            r#"<html><head><script type="application/ld+json">
            {{"@type":"MusicRecording","@id":"{url}","name":"Baby","inAlbum":{{"@type":"MusicAlbum","albumRelease":[
                {{"@type":"MusicRelease","@id":"https://fourtet.bandcamp.com/album/baby-love-cry","offers":{{"priceCurrency":"GBP","price":7.0}}}},
                {{"@type":["MusicRelease","Product"],"@id":"{url}","name":"Baby"{offers}}}
            ]}}}}
            </script></head><body></body></html>"#
        )
    }

    const TRACK: &str = "https://fourtet.bandcamp.com/track/baby-3";

    fn offer(price: &str, currency: &str) -> String {
        format!(
            r#","offers":{{"@type":"Offer","priceCurrency":{currency},"price":{price},"availability":"OnlineOnly"}}"#
        )
    }

    fn price(amount: f64, currency: &str) -> Price {
        Price {
            amount,
            currency: currency.into(),
        }
    }

    #[test]
    fn the_price_and_currency_of_the_track_itself_are_read() {
        for (text, amount) in [("1.0", 1.0), ("0.0", 0.0), ("2.5", 2.5)] {
            let page = page(TRACK, &offer(text, r#""GBP""#));
            assert_eq!(read_price(&page, TRACK), Some(price(amount, "GBP")));
        }
    }

    #[test]
    fn a_page_without_a_usable_price_of_the_track_has_none() {
        // Only the album has an offer.
        assert_eq!(read_price(&page(TRACK, ""), TRACK), None);
        for offers in [
            offer("1.0", r#""gbp""#),
            offer("1.0", r#""POUND""#),
            offer("1.0", r#""""#),
            offer("1.0", "7"),
            offer("-1", r#""GBP""#),
            offer(r#""1.0""#, r#""GBP""#),
            offer("null", r#""GBP""#),
        ] {
            assert_eq!(read_price(&page(TRACK, &offers), TRACK), None, "{offers}");
        }
        for body in [
            "",
            "<html>Not found</html>",
            r#"<script type="application/ld+json">{"#,
            r#"<script type="application/ld+json">{}</script>"#,
        ] {
            assert_eq!(read_price(body, TRACK), None, "{body}");
        }
    }

    #[test]
    fn only_a_page_on_bandcamp_is_asked_for_its_price() {
        for url in [
            "http://x.bandcamp.com/track/a",
            "https://evil.com/track/a",
            "https://x.bandcamp.com@evil.com/track/a",
            "http://127.0.0.1:4710/",
            "file:///etc/passwd",
        ] {
            assert_eq!(
                bandcamp_price(url.into()),
                Err(NOT_BANDCAMP.into()),
                "{url}"
            );
        }
    }

    /// Answers each request with what `answer` makes of the server's address, and counts them.
    fn serve(
        answer: impl Fn(&str, usize) -> String + Send + 'static,
    ) -> (String, Arc<AtomicUsize>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/track/a", listener.local_addr().unwrap());
        let count = Arc::new(AtomicUsize::new(0));
        let (address, seen) = (url.clone(), count.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let _ = stream.read(&mut [0; 4096]);
                let number = seen.fetch_add(1, Ordering::SeqCst);
                let _ = stream.write_all(answer(&address, number).as_bytes());
            }
        });
        (url, count)
    }

    fn ok(body: &str) -> String {
        format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
    }

    #[test]
    fn the_page_is_fetched_and_read() {
        let (url, _) = serve(|url, _| ok(&page(url, &offer("1.0", r#""GBP""#))));
        assert_eq!(fetch_price(&url), Ok(price(1.0, "GBP")));
    }

    #[test]
    fn a_redirect_is_not_followed() {
        let (url, requests) = serve(|url, number| {
            if number == 0 {
                format!("HTTP/1.1 302 Found\r\nLocation: {url}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            } else {
                ok(&page(url, &offer("1.0", r#""GBP""#)))
            }
        });
        assert!(fetch_price(&url).is_err());
        assert_eq!(requests.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn no_more_than_two_megabytes_of_a_page_are_read() {
        let (url, _) = serve(|url, _| {
            let padding = " ".repeat(2_000_000);
            ok(&format!(
                "{padding}{}",
                page(url, &offer("1.0", r#""GBP""#))
            ))
        });
        assert_eq!(fetch_price(&url), Err(NO_PRICE.into()));
    }
}
