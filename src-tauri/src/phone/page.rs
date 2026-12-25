//! The phone page itself: the files of the built frontend that it links to, and nothing else.

use super::Shared;
use axum::extract::State;
use axum::http::{header, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use std::sync::Arc;
use tauri::async_runtime::spawn_blocking;

/// A bundled file and its content type.
pub(super) type Asset = (Vec<u8>, String);

/// The bundled frontend files, by path.
pub(super) type Assets = Box<dyn Fn(&str) -> Option<Asset> + Send + Sync>;

/// Scripts only from the app itself, and nobody may put the page in a frame. wavesurfer puts a
/// `<style>` into its shadow root, and Discogs covers come from their own host.
const POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; \
    img-src 'self' data: https://i.discogs.com; media-src 'self'; connect-src 'self'; base-uri 'none'; \
    form-action 'none'; frame-ancestors 'none'";

/// `/` and the assets that `phone.html` names. A request is only looked up once the page itself
/// names it, so it can't reach other files, on disk neither.
fn find(shared: &Shared, path: &str) -> Option<Response> {
    let (page, _) = (shared.assets)("phone.html")?;
    if path == "/" {
        let headers = [
            (header::CONTENT_TYPE, "text/html; charset=utf-8"),
            (header::CACHE_CONTROL, "no-cache"),
            (header::CONTENT_SECURITY_POLICY, POLICY),
        ];
        return Some((headers, page).into_response());
    }
    let linked = path.starts_with("/assets/")
        && String::from_utf8_lossy(&page).contains(&format!("\"{path}\""));
    let (content, mime) = linked.then(|| (shared.assets)(path))??;
    Some(([(header::CONTENT_TYPE, mime)], content).into_response())
}

pub(super) async fn page(State(shared): State<Arc<Shared>>, method: Method, uri: Uri) -> Response {
    if method != Method::GET && method != Method::HEAD {
        return StatusCode::NOT_FOUND.into_response();
    }
    match spawn_blocking(move || find(&shared, uri.path())).await {
        Ok(Some(found)) => found,
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{client, configure, phone, port};
    use std::io::{Read, Write};
    use std::net::TcpStream;

    fn answer(port: u16, path: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let request = format!("GET {path} HTTP/1.1\r\nHost: m\r\nConnection: close\r\n\r\n");
        stream.write_all(request.as_bytes()).unwrap();
        let mut answer = String::new();
        stream.read_to_string(&mut answer).unwrap();
        answer
    }

    #[test]
    fn the_page_and_the_files_it_links_to_are_served_without_pairing() {
        let (phone, _) = phone("page");
        configure(&phone, true, "/a").unwrap();
        let base = format!("http://127.0.0.1:{}", port(&phone));
        let get = |path: &str| client().get(format!("{base}{path}")).send().unwrap();

        let page = get("/");
        assert_eq!(page.status().as_u16(), 200);
        assert_eq!(page.headers()["content-type"], "text/html; charset=utf-8");
        assert_eq!(page.headers()["cache-control"], "no-cache");
        assert_eq!(page.headers()["x-content-type-options"], "nosniff");
        let policy = page.headers()["content-security-policy"].to_str().unwrap();
        assert_eq!(
            policy,
            "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; \
             img-src 'self' data: https://i.discogs.com; media-src 'self'; connect-src 'self'; \
             base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        );
        assert!(page.text().unwrap().contains("phone page"));

        let script = get("/assets/phone-1.js");
        assert_eq!(script.status().as_u16(), 200);
        assert_eq!(script.headers()["content-type"], "text/javascript");
        assert_eq!(script.headers()["x-content-type-options"], "nosniff");
        assert_eq!(script.text().unwrap(), "phone script");
    }

    #[test]
    fn only_bundled_files_the_page_links_to_are_served() {
        let (phone, _) = phone("page-only");
        configure(&phone, true, "/a").unwrap();
        let port = port(&phone);
        for path in [
            "/index.html",
            "/phone.html",
            "/assets/main-1.js",
            "/assets/phone-1.js/",
            "/assets/../index.html",
            "/assets/%2e%2e/index.html",
            "/%2e%2e/%2e%2e/etc/passwd",
            "/assets/..%2f..%2fCargo.toml",
            "//etc/passwd",
            "/etc/passwd",
        ] {
            let answer = answer(port, path);
            assert!(answer.starts_with("HTTP/1.1 404"), "{path}: {answer}");
            assert!(!answer.contains("main window"), "{path}");
        }
    }
}
