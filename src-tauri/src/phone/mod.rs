//! Phone access: a web server for a phone on the home network or VPN.

mod api;
mod calls;
mod changes;
mod page;
mod pairing;
mod paths;
mod results;
mod shell;
mod undo;
mod upload;
mod vinyl;

use crate::library::Library;
use axum::extract::{DefaultBodyLimit, FromRequest, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{from_fn_with_state, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use changes::PhoneChange;
use hyper::server::conn::http1;
use hyper::service::{service_fn, Service};
use hyper_util::rt::{TokioIo, TokioTimer};
use hyper_util::service::TowerToHyperService;
use pairing::{Pairing, Refused};
use results::Calls;
use serde::{Deserialize, Serialize};
use std::io::{self, ErrorKind};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, RwLock};
use std::time::{Duration, Instant};
use tauri::async_runtime::{spawn, spawn_blocking, JoinHandle};
use tauri::{Emitter, Manager};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{watch, Semaphore};
use tokio::time::{sleep, timeout};
use undo::History;

/// Fixed, because the page on the phone's home screen is tied to its address.
const PORT: u16 = 4710;

const COOKIE: &str = "cratekeeper";

/// The library folders the user set; `None` is detected as in the window.
#[derive(Default, Clone)]
struct Roots {
    electronic: Option<String>,
    commercial: Option<String>,
}

impl Roots {
    fn get(&self, library: Library) -> Option<String> {
        match library {
            Library::Electronic => self.electronic.clone(),
            Library::Commercial => self.commercial.clone(),
        }
    }
}

/// What requests and commands both use.
struct Shared {
    pairing: Mutex<Pairing>,
    roots: RwLock<Roots>,
    /// What phones asked for, with the answers.
    calls: Calls,
    /// What phones can undo, one per library.
    history: [Mutex<History>; 2],
    /// Where files from phones are received, each in a folder of its own.
    uploads: PathBuf,
    /// The places for files on their way.
    uploading: Semaphore,
    /// Seconds after which a recording a phone started ends by itself.
    recording_limit: u32,
    assets: page::Assets,
    /// There is a new code, from the window or the shell; the one shown before is no longer valid.
    code_shown: Box<dyn Fn(&str) + Send + Sync>,
    /// The shown code is gone: `true` if a phone paired with it, `false` if it was guessed or too old.
    code_ended: Box<dyn Fn(bool) + Send + Sync>,
    /// A phone changed a library's files.
    changed: Box<dyn Fn(PhoneChange) + Send + Sync>,
}

impl Shared {
    // Pairing never leaves itself half changed, so a lock left by a panic is still good.
    fn pairing(&self) -> MutexGuard<'_, Pairing> {
        self.pairing.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn new_code(&self) -> Result<String, String> {
        let code = self.pairing().new_code(Instant::now())?;
        (self.code_shown)(&code);
        Ok(code)
    }

    fn roots(&self) -> Roots {
        self.roots
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

/// What a device that is not paired can take up.
#[derive(Clone, Copy)]
struct Limits {
    /// Open at once; the next one waits.
    connections: usize,
    /// For the head of a request, also the next one on a kept-alive connection.
    head: Duration,
    /// For the body of `/api/pair`.
    body: Duration,
    /// How long a call is waited for before the phone is told to ask again.
    answer: Duration,
    /// Bytes of a file a phone sends.
    upload: u64,
    /// Without any of them arriving, the file is given up.
    idle: Duration,
}

const LIMITS: Limits = Limits {
    connections: 32,
    head: Duration::from_secs(30),
    body: Duration::from_secs(10),
    answer: Duration::from_secs(2),
    upload: 1_000_000_000,
    idle: Duration::from_secs(30),
};

struct Server {
    port: u16,
    /// Dropping it stops the server: every connection finishes what is running and closes.
    stop: watch::Sender<()>,
    /// Ends once the listening socket is closed.
    accepting: JoinHandle<()>,
    /// Hands out codes to the shell; `None` if its socket couldn't be opened.
    shell: Option<JoinHandle<()>>,
}

impl Server {
    /// Returns once nothing listens. Requests already running still finish.
    async fn stop(self) {
        drop(self.stop);
        for task in std::iter::once(self.accepting).chain(self.shell) {
            if let Err(error) = task.await {
                log::error!("phone server: {error}");
            }
        }
    }
}

/// Takes connections from allowed addresses, `limits.connections` at once; the others are closed unread.
// shortcut: a device that never reads its answers keeps its place; give the writes a limit if that happens.
async fn accept(
    listener: TcpListener,
    allow: fn(IpAddr) -> bool,
    limits: Limits,
    router: Router,
    mut stop: watch::Receiver<()>,
) {
    let slots = Arc::new(Semaphore::new(limits.connections));
    loop {
        let next = async {
            // Before accepting, so a connection above the cap costs no file descriptor.
            let slot = slots.clone().acquire_owned().await;
            (slot, listener.accept().await)
        };
        let (slot, accepted) = tokio::select! {
            _ = stop.changed() => return,
            next = next => next,
        };
        match accepted {
            Ok((stream, peer)) if allow(peer.ip()) => {
                let connection = serve(stream, router.clone(), limits.head, stop.clone());
                spawn(async move {
                    connection.await;
                    drop(slot);
                });
            }
            Ok(_) => {}
            Err(error) => {
                if let Some(wait) = retry_after(&error) {
                    log::error!("phone server: {error}");
                    tokio::select! {
                        _ = stop.changed() => return,
                        () = sleep(wait) => {}
                    }
                }
            }
        }
    }
}

/// How long to wait after a failed `accept`. An error of one connection says nothing about the
/// next; anything else, such as too many open files, would only spin if tried at once.
fn retry_after(error: &io::Error) -> Option<Duration> {
    let one_connection = matches!(
        error.kind(),
        ErrorKind::ConnectionAborted | ErrorKind::ConnectionReset | ErrorKind::ConnectionRefused
    );
    (!one_connection).then_some(Duration::from_secs(1))
}

/// One connection, until the phone or the server closes it.
async fn serve(
    stream: TcpStream,
    router: Router,
    head_limit: Duration,
    mut stop: watch::Receiver<()>,
) {
    let router = TowerToHyperService::new(router);
    let off = stop.clone();
    let service = service_fn(move |request| {
        // A request that comes in after phone access was turned off gets no answer.
        let answer = off.has_changed().is_ok().then(|| router.call(request));
        async move {
            match answer {
                Some(answer) => answer.await.map_err(io::Error::other),
                None => Err(io::Error::other("Phone access is off.")),
            }
        }
    });
    let connection = http1::Builder::new()
        .timer(TokioTimer::new())
        .header_read_timeout(head_limit)
        .serve_connection(TokioIo::new(stream), service);
    let mut connection = std::pin::pin!(connection);
    // An error is the phone's side ending the connection, or a limit: nothing to do about either.
    tokio::select! {
        _ = connection.as_mut() => {}
        _ = stop.changed() => {
            connection.as_mut().graceful_shutdown();
            let _ = connection.await;
        }
    }
}

/// Private, link-local or loopback, so an accidental port forward exposes nothing.
fn is_local(address: IpAddr) -> bool {
    match address.to_canonical() {
        IpAddr::V4(v4) => v4.is_private() || v4.is_link_local() || v4.is_loopback(),
        IpAddr::V6(v6) => {
            let first = v6.segments()[0];
            v6.is_loopback() || first & 0xfe00 == 0xfc00 || first & 0xffc0 == 0xfe80
        }
    }
}

/// The Mac's address for the phone.
fn own_address() -> Option<IpAddr> {
    let interfaces = Command::new("/sbin/ifconfig").args(["-u", "-a"]).output();
    let listed = interfaces.map_or(String::new(), |found| {
        String::from_utf8_lossy(&found.stdout).into_owned()
    });
    reachable_address(default_route_address(), &listed)
}

/// Connecting a UDP socket sends nothing.
fn default_route_address() -> Option<IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:9").ok()?;
    Some(socket.local_addr().ok()?.ip())
}

/// The default route's address if it is one of Wi-Fi or cable (`en…`), else the first of those: a VPN
/// on the Mac can take the default route, and the phone can't reach the tunnel's address.
fn reachable_address(default: Option<IpAddr>, ifconfig: &str) -> Option<IpAddr> {
    let mut on_network = false;
    let mut found = Vec::new();
    for line in ifconfig.lines() {
        if !line.starts_with(char::is_whitespace) {
            on_network = line.starts_with("en");
        } else if let Some(rest) = line.trim_start().strip_prefix("inet ") {
            let address = rest.split_whitespace().next().and_then(|a| a.parse().ok());
            // A link-local address means that the network gave none.
            found.extend(address.filter(|a: &Ipv4Addr| on_network && !a.is_link_local()));
        }
    }
    let mut found = found.into_iter().map(IpAddr::V4);
    match default {
        Some(default) if found.clone().any(|address| address == default) => Some(default),
        _ => found.next().or(default),
    }
}

/// The token in the request's cookie, if it is a paired phone's.
fn paired_token<'a>(shared: &Shared, headers: &'a HeaderMap) -> Option<&'a str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(name, token)| *name == COOKIE && shared.pairing().is_paired(token))
        .map(|(_, token)| token)
}

/// In front of every request. Under `/api/`, only pairing is open without a paired phone's cookie.
async fn gate(State(shared): State<Arc<Shared>>, request: Request, next: Next) -> Response {
    let path = request.uri().path();
    if path.starts_with("/api/")
        && path != "/api/pair"
        && paired_token(&shared, request.headers()).is_none()
    {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let mut response = next.run(request).await;
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response
}

fn cookie(token: &str) -> String {
    // 400 days is the longest a browser keeps one. No `Secure`: the connection is plain HTTP.
    format!("{COOKIE}={token}; Max-Age=34560000; Path=/; HttpOnly; SameSite=Strict")
}

#[derive(Deserialize)]
struct PairRequest {
    code: String,
}

/// The one body taken from a device that is not paired, so it has limits in size and time.
async fn pair(
    State((shared, body_limit)): State<(Arc<Shared>, Duration)>,
    request: Request,
) -> Response {
    let request = match timeout(body_limit, Json::<PairRequest>::from_request(request, &())).await {
        Ok(Ok(Json(request))) => request,
        Ok(Err(rejection)) => return rejection.into_response(),
        Err(_) => return StatusCode::REQUEST_TIMEOUT.into_response(),
    };
    let redeemed = spawn_blocking(move || {
        let (result, ended) = {
            let mut pairing = shared.pairing();
            let had_code = pairing.has_code();
            let result = pairing.redeem(request.code.trim(), Instant::now());
            (result, had_code && !pairing.has_code())
        };
        if ended {
            (shared.code_ended)(result.is_ok());
        }
        result
    })
    .await;
    match redeemed {
        Ok(Ok(token)) => (
            StatusCode::NO_CONTENT,
            [(header::SET_COOKIE, cookie(&token))],
        )
            .into_response(),
        Ok(Err(Refused::Wrong)) => (StatusCode::FORBIDDEN, "Wrong code.").into_response(),
        Ok(Err(Refused::NoCode)) => (
            StatusCode::GONE,
            "This code is no longer valid. Click Pair a phone on the Mac for a new one.",
        )
            .into_response(),
        Ok(Err(Refused::Save(message))) => {
            (StatusCode::INTERNAL_SERVER_ERROR, message).into_response()
        }
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

fn router(shared: Arc<Shared>, limits: Limits) -> Router {
    let pairing = post(pair)
        .layer(DefaultBodyLimit::max(1024))
        .with_state((shared.clone(), limits.body));
    let call = post(calls::call).with_state((shared.clone(), limits.answer));
    let upload = post(upload::upload).with_state((shared.clone(), limits));
    Router::new()
        .route("/api/pair", pairing)
        .route("/api/call", call)
        .route("/api/call/{id}", get(calls::result))
        .route("/api/audio", get(api::audio))
        .route("/api/{library}/upload", upload)
        .fallback(page::page)
        // Add routes above: the gate only covers what is there before it.
        .layer(from_fn_with_state(shared.clone(), gate))
        .with_state(shared)
}

#[derive(Serialize)]
pub(crate) struct PhoneState {
    on: bool,
    /// What to open on the phone; `None` while off or without a network.
    url: Option<String>,
    /// Paired phones.
    phones: usize,
}

/// Wires phone access to the app: its web files, its data folder and the events the window hears.
pub(crate) fn setup(app: &tauri::App) -> tauri::Result<()> {
    let (codes, pairing, changes) = (
        app.handle().clone(),
        app.handle().clone(),
        app.handle().clone(),
    );
    let assets = app.asset_resolver();
    // Files a phone was sending when the app quit.
    upload::sweep(&std::env::temp_dir());
    app.manage(Phone::new(
        &app.path().app_data_dir()?,
        PORT,
        move |path| {
            assets
                .get(path.into())
                .map(|asset| (asset.bytes, asset.mime_type))
        },
        move |code| {
            // Without the error's details: they could hold the code.
            if codes.emit("phone-code", code).is_err() {
                log::error!("phone-code event failed");
            }
        },
        move |paired| {
            if let Err(error) = pairing.emit("phone-pairing", paired) {
                log::error!("phone-pairing event: {error}");
            }
        },
        move |change| {
            // Drafts have their own event: the track lists are not affected.
            let sent = match change.drafts {
                true => changes.emit("phone-drafts", change.library),
                false => changes.emit("phone-change", change),
            };
            if let Err(error) = sent {
                log::error!("phone-change event: {error}");
            }
        },
    ));
    Ok(())
}

/// Phone access for the whole app, managed by Tauri.
pub(crate) struct Phone {
    /// Held while starting and stopping, so concurrent calls leave one server.
    server: tauri::async_runtime::Mutex<Option<Server>>,
    shared: Arc<Shared>,
    /// Where the shell gets a code.
    socket: PathBuf,
    port: u16,
    allow: fn(IpAddr) -> bool,
    limits: Limits,
}

impl Phone {
    pub(crate) fn new(
        data_dir: &Path,
        port: u16,
        assets: impl Fn(&str) -> Option<page::Asset> + Send + Sync + 'static,
        code_shown: impl Fn(&str) + Send + Sync + 'static,
        code_ended: impl Fn(bool) + Send + Sync + 'static,
        changed: impl Fn(PhoneChange) + Send + Sync + 'static,
    ) -> Phone {
        Phone {
            server: Default::default(),
            shared: Arc::new(Shared {
                pairing: Mutex::new(Pairing::load(data_dir)),
                roots: Default::default(),
                calls: Default::default(),
                history: Default::default(),
                uploads: std::env::temp_dir(),
                uploading: Semaphore::new(2),
                recording_limit: 60 * 60,
                assets: Box::new(assets),
                code_shown: Box::new(code_shown),
                code_ended: Box::new(code_ended),
                changed: Box::new(changed),
            }),
            socket: data_dir.join("phone.sock"),
            port,
            allow: is_local,
            limits: LIMITS,
        }
    }

    fn state_of(&self, server: Option<&Server>) -> PhoneState {
        PhoneState {
            on: server.is_some(),
            url: server.and_then(|server| {
                own_address().map(|ip| format!("http://{}", SocketAddr::new(ip, server.port)))
            }),
            phones: self.shared.pairing().count(),
        }
    }

    async fn state(&self) -> PhoneState {
        self.state_of(self.server.lock().await.as_ref())
    }

    #[cfg(test)]
    async fn port(&self) -> Option<u16> {
        self.server.lock().await.as_ref().map(|server| server.port)
    }

    /// Safe to repeat: a running server keeps its connections and only takes the new folders.
    async fn configure(&self, enabled: bool, roots: Roots) -> Result<PhoneState, String> {
        let mut server = self.server.lock().await;
        *self
            .shared
            .roots
            .write()
            .unwrap_or_else(PoisonError::into_inner) = roots;
        if !enabled {
            if let Some(running) = server.take() {
                running.stop().await;
                self.shared.pairing().drop_code();
            }
        } else if server.is_none() {
            *server = Some(self.start().await?);
        }
        Ok(self.state_of(server.as_ref()))
    }

    async fn start(&self) -> Result<Server, String> {
        let (shared, socket) = (self.shared.clone(), self.socket.clone());
        let (wanted, allow, limits) = (self.port, self.allow, self.limits);
        // On the runtime, which the listener has to be created on.
        spawn(async move { listen(shared, socket, wanted, allow, limits) })
            .await
            .map_err(|e| failed(&e))?
    }

    async fn new_code(&self) -> Result<String, String> {
        // Held until the code exists, so turning off can't leave one behind.
        let server = self.server.lock().await;
        if server.is_none() {
            return Err("Turn phone access on first.".into());
        }
        self.shared.new_code()
    }

    async fn unpair_all(&self) -> Result<PhoneState, String> {
        let shared = self.shared.clone();
        spawn_blocking(move || shared.pairing().unpair_all())
            .await
            .map_err(|e| e.to_string())??;
        self.shared.calls.forget();
        Ok(self.state().await)
    }
}

fn failed(error: &dyn std::fmt::Display) -> String {
    format!("Phone access couldn't be turned on: {error}")
}

/// Binds the port and serves it. Must run on the async runtime.
fn listen(
    shared: Arc<Shared>,
    socket: PathBuf,
    wanted: u16,
    allow: fn(IpAddr) -> bool,
    limits: Limits,
) -> Result<Server, String> {
    let listener = std::net::TcpListener::bind(("0.0.0.0", wanted)).map_err(|e| {
        if e.kind() == ErrorKind::AddrInUse {
            format!(
                "Port {wanted} is used by another program. Quit it and turn phone access on again."
            )
        } else {
            failed(&e)
        }
    })?;
    listener.set_nonblocking(true).map_err(|e| failed(&e))?;
    let listener = TcpListener::from_std(listener).map_err(|e| failed(&e))?;
    let port = listener.local_addr().map_err(|e| failed(&e))?.port();
    let (stop, stopped) = watch::channel(());
    // The window can still show a code, so the phone works without it.
    let shell = match shell::open(&socket) {
        Ok(codes) => Some(spawn(shell::hand_out(
            codes,
            socket,
            shared.clone(),
            stopped.clone(),
        ))),
        Err(error) => {
            log::error!("socket for pairing codes: {error}");
            None
        }
    };
    let router = router(shared, limits);
    Ok(Server {
        port,
        stop,
        accepting: spawn(accept(listener, allow, limits, router, stopped)),
        shell,
    })
}

#[tauri::command]
pub(crate) async fn phone_configure(
    phone: tauri::State<'_, Phone>,
    enabled: bool,
    electronic_root: Option<String>,
    commercial_root: Option<String>,
) -> Result<PhoneState, String> {
    let roots = Roots {
        electronic: electronic_root,
        commercial: commercial_root,
    };
    phone.configure(enabled, roots).await
}

#[tauri::command]
pub(crate) async fn phone_state(phone: tauri::State<'_, Phone>) -> Result<PhoneState, String> {
    Ok(phone.state().await)
}

#[tauri::command]
pub(crate) async fn phone_pair_code(phone: tauri::State<'_, Phone>) -> Result<String, String> {
    phone.new_code().await
}

#[tauri::command]
pub(crate) async fn phone_unpair_all(phone: tauri::State<'_, Phone>) -> Result<PhoneState, String> {
    phone.unpair_all().await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::temp_root;
    use std::io::{Read, Write};
    use std::net::{SocketAddr, TcpStream};
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// In place of the app's asset resolver, which answers an unknown path with `index.html`.
    fn bundle(path: &str) -> Option<page::Asset> {
        let page = r#"phone page <script src="/assets/phone-1.js"></script>"#;
        let (content, mime) = match path {
            "phone.html" => (page, "text/html"),
            "/assets/phone-1.js" => ("phone script", "text/javascript"),
            _ => ("main window", "text/html"),
        };
        Some((content.into(), mime.to_string()))
    }

    /// Port 0 lets the system pick a free one.
    pub(super) fn phone(name: &str) -> (Phone, Arc<AtomicUsize>) {
        let (phone, paired, _) = phone_in(&temp_root(name));
        (phone, paired)
    }

    /// Also counts the phones that paired and lists the codes the window was told.
    pub(super) fn phone_in(dir: &Path) -> (Phone, Arc<AtomicUsize>, Arc<Mutex<Vec<String>>>) {
        let paired = Arc::new(AtomicUsize::new(0));
        let shown = Arc::new(Mutex::new(Vec::new()));
        let (count, codes) = (paired.clone(), shown.clone());
        let phone = Phone::new(
            dir,
            0,
            bundle,
            move |code| codes.lock().unwrap().push(code.to_string()),
            move |was_paired| {
                count.fetch_add(usize::from(was_paired), Ordering::SeqCst);
            },
            |_| {},
        );
        (phone, paired, shown)
    }

    pub(super) fn configure(
        phone: &Phone,
        enabled: bool,
        electronic: &str,
    ) -> Result<PhoneState, String> {
        let roots = Roots {
            electronic: Some(electronic.to_string()),
            commercial: None,
        };
        tauri::async_runtime::block_on(phone.configure(enabled, roots))
    }

    pub(super) fn port(phone: &Phone) -> u16 {
        tauri::async_runtime::block_on(phone.port()).unwrap()
    }

    pub(super) fn new_code(phone: &Phone) -> Result<String, String> {
        tauri::async_runtime::block_on(phone.new_code())
    }

    fn address(port: u16) -> SocketAddr {
        SocketAddr::from(([127, 0, 0, 1], port))
    }

    pub(super) fn client() -> reqwest::blocking::Client {
        reqwest::blocking::Client::builder()
            .no_proxy()
            // Generous: copying a file syncs it to disk, which can take seconds under load.
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .unwrap()
    }

    pub(super) fn pair(
        client: &reqwest::blocking::Client,
        port: u16,
        code: &str,
    ) -> reqwest::blocking::Response {
        client
            .post(format!("http://127.0.0.1:{port}/api/pair"))
            .json(&serde_json::json!({ "code": code }))
            .send()
            .unwrap()
    }

    fn get(client: &reqwest::blocking::Client, port: u16, path: &str, cookie: &str) -> u16 {
        client
            .get(format!("http://127.0.0.1:{port}{path}"))
            .header("cookie", cookie)
            .send()
            .unwrap()
            .status()
            .as_u16()
    }

    #[test]
    fn the_shown_address_is_not_that_of_a_vpn_tunnel() {
        let list = "lo0: flags=8049<UP,LOOPBACK> mtu 16384\n\tinet 127.0.0.1 netmask 0xff000000\n\
            en5: flags=8863<UP> mtu 1500\n\tinet 169.254.3.4 netmask 0xffff0000\n\
            en0: flags=8863<UP> mtu 1500\n\tinet6 fe80::1%en0 prefixlen 64\n\tinet 192.168.1.16 netmask 0xffffff00\n\
            en7: flags=8863<UP> mtu 1500\n\tinet 192.168.1.17 netmask 0xffffff00\n\
            bridge100: flags=8a63<UP> mtu 1500\n\tinet 192.168.139.3 netmask 0xfffffe00\n\
            utun14: flags=8051<UP> mtu 1420\n\tinet 10.2.0.2 --> 10.2.0.2 netmask 0xffffffff\n";
        let shown = |default: &str, list| {
            reachable_address(default.parse().ok(), list).map(|address| address.to_string())
        };
        assert_eq!(shown("10.2.0.2", list).unwrap(), "192.168.1.16");
        assert_eq!(shown("192.168.1.17", list).unwrap(), "192.168.1.17");
        assert_eq!(shown("none", list).unwrap(), "192.168.1.16");
        // Nothing better is known.
        assert_eq!(shown("10.2.0.2", "").unwrap(), "10.2.0.2");
        assert_eq!(shown("none", ""), None);
    }

    #[test]
    fn listens_only_while_turned_on() {
        let (phone, _) = phone("on-off");
        assert!(!configure(&phone, false, "/a").unwrap().on);
        assert_eq!(tauri::async_runtime::block_on(phone.port()), None);

        let state = configure(&phone, true, "/a").unwrap();
        let port = port(&phone);
        assert!(state.on);
        assert!(state
            .url
            .is_none_or(|url| url.ends_with(&format!(":{port}"))));
        assert!(TcpStream::connect(address(port)).is_ok());

        // Another test's server can get the freed port at once, so one of a few has to be refused.
        let refused = (0..5).any(|_| {
            assert!(configure(&phone, true, "/a").unwrap().on);
            let port = self::port(&phone);
            assert!(!configure(&phone, false, "/a").unwrap().on);
            TcpStream::connect(address(port))
                .is_err_and(|error| error.kind() == ErrorKind::ConnectionRefused)
        });
        assert!(refused, "still listens after it was turned off");
    }

    #[test]
    fn a_repeated_call_takes_the_new_folders_and_keeps_connections_and_phones() {
        let (phone, paired) = phone("repeat");
        configure(&phone, true, "/a").unwrap();
        let port = port(&phone);
        let client = client();
        let code = new_code(&phone).unwrap();
        let response = pair(&client, port, &code);
        assert_eq!(response.status().as_u16(), 204);
        let cookie = response.headers()["set-cookie"]
            .to_str()
            .unwrap()
            .to_string();
        assert_eq!(paired.load(Ordering::SeqCst), 1);
        let mut open = TcpStream::connect(address(port)).unwrap();

        let state = configure(&phone, true, "/b").unwrap();

        assert_eq!(state.phones, 1);
        assert_eq!(self::port(&phone), port);
        assert_eq!(phone.shared.roots().electronic.as_deref(), Some("/b"));
        open.write_all(b"GET /api/no/route HTTP/1.1\r\nHost: m\r\nConnection: close\r\n\r\n")
            .unwrap();
        let mut answer = String::new();
        open.read_to_string(&mut answer).unwrap();
        assert!(answer.starts_with("HTTP/1.1 401"), "{answer}");
        // Past the cookie check; there is nothing at this path.
        assert_eq!(get(&client, port, "/api/no/route", &cookie), 404);
    }

    #[test]
    fn concurrent_calls_leave_one_server() {
        let (phone, _) = phone("concurrent");
        std::thread::scope(|scope| {
            for _ in 0..8 {
                scope.spawn(|| configure(&phone, true, "/a").unwrap());
            }
        });
        let port = port(&phone);
        configure(&phone, false, "/a").unwrap();
        assert!(TcpStream::connect(address(port)).is_err());
    }

    #[test]
    fn a_taken_port_keeps_phone_access_off() {
        let other = std::net::TcpListener::bind("0.0.0.0:0").unwrap();
        let port = other.local_addr().unwrap().port();
        let phone = Phone::new(
            &temp_root("port-taken"),
            port,
            bundle,
            |_| {},
            |_| {},
            |_| {},
        );
        let Err(message) = configure(&phone, true, "/a") else {
            panic!("started on a taken port");
        };
        assert_eq!(
            message,
            format!(
                "Port {port} is used by another program. Quit it and turn phone access on again."
            )
        );
        assert!(!tauri::async_runtime::block_on(phone.state()).on);
    }

    #[test]
    fn a_request_after_turning_off_gets_no_answer() {
        let (phone, _) = phone("turned-off");
        configure(&phone, true, "/a").unwrap();
        let port = port(&phone);
        let client = client();
        assert_eq!(get(&client, port, "/api/no/route", ""), 401);
        // Connected before, asks after: the server has not seen a request on it yet.
        let mut open = TcpStream::connect(address(port)).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(100));

        configure(&phone, false, "/a").unwrap();

        // The kept-alive connection is gone and no new one is taken.
        assert!(client
            .get(format!("http://127.0.0.1:{port}/api/no/route"))
            .send()
            .is_err());
        let _ = open.write_all(b"GET /api/no/route HTTP/1.1\r\nHost: m\r\n\r\n");
        // Refused by macOS once the other side has closed; the read then returns at once.
        let _ = open.set_read_timeout(Some(std::time::Duration::from_millis(300)));
        let mut answer = [0; 1];
        assert!(!matches!(open.read(&mut answer), Ok(1..)));
    }

    /// Whether the server closes this connection by itself, within a few seconds.
    fn closed_by_server(stream: &mut TcpStream) -> bool {
        // Refused by macOS once the other side has closed; the read then returns at once.
        let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
        let mut rest = Vec::new();
        stream.read_to_end(&mut rest).is_ok()
    }

    fn ask(stream: &mut TcpStream) {
        stream
            .write_all(b"GET /api/no/route HTTP/1.1\r\nHost: m\r\n\r\n")
            .unwrap();
    }

    fn answered(stream: &mut TcpStream, within: Duration) -> bool {
        stream.set_read_timeout(Some(within)).unwrap();
        let mut answer = [0; 1024];
        matches!(stream.read(&mut answer), Ok(1..))
    }

    fn limited(name: &str, connections: usize, head: Duration) -> Phone {
        let (mut phone, _) = phone(name);
        phone.limits = Limits {
            connections,
            head,
            body: Duration::from_millis(300),
            ..LIMITS
        };
        configure(&phone, true, "/a").unwrap();
        phone
    }

    #[test]
    fn a_silent_connection_is_closed_new_or_kept_alive() {
        let phone = limited("silent", 32, Duration::from_millis(300));
        let mut new = TcpStream::connect(address(port(&phone))).unwrap();
        let mut kept = TcpStream::connect(address(port(&phone))).unwrap();
        ask(&mut kept);
        assert!(answered(&mut kept, Duration::from_secs(3)));
        assert!(closed_by_server(&mut new));
        assert!(closed_by_server(&mut kept));
    }

    #[test]
    fn a_pairing_request_without_its_body_is_given_up() {
        let phone = limited("slow-body", 32, Duration::from_secs(30));
        let mut open = TcpStream::connect(address(port(&phone))).unwrap();
        open.write_all(b"POST /api/pair HTTP/1.1\r\nHost: m\r\nContent-Type: application/json\r\nContent-Length: 20\r\n\r\n{")
            .unwrap();
        assert!(closed_by_server(&mut open));
    }

    #[test]
    fn a_large_pairing_request_is_refused() {
        let phone = limited("large-body", 32, Duration::from_secs(30));
        let response = pair(&client(), port(&phone), &"1".repeat(2000));
        assert_eq!(response.status().as_u16(), 413);
    }

    #[test]
    fn a_connection_above_the_cap_is_served_once_another_closes() {
        let phone = limited("cap", 2, Duration::from_secs(30));
        let port = port(&phone);
        let mut open: Vec<_> = (0..2)
            .map(|_| TcpStream::connect(address(port)).unwrap())
            .collect();
        for stream in &mut open {
            ask(stream);
            assert!(answered(stream, Duration::from_secs(3)));
        }
        let mut third = TcpStream::connect(address(port)).unwrap();
        ask(&mut third);
        assert!(!answered(&mut third, Duration::from_millis(300)));
        drop(open.pop());
        assert!(answered(&mut third, Duration::from_secs(3)));
    }

    #[test]
    fn turning_off_with_all_connections_taken_frees_the_port_and_closes_them() {
        let phone = limited("full", 2, Duration::from_secs(30));
        let port = port(&phone);
        let mut served = TcpStream::connect(address(port)).unwrap();
        ask(&mut served);
        assert!(answered(&mut served, Duration::from_secs(3)));
        let mut silent = TcpStream::connect(address(port)).unwrap();
        std::thread::sleep(Duration::from_millis(100));

        assert!(!configure(&phone, false, "/a").unwrap().on);

        std::net::TcpListener::bind(("0.0.0.0", port)).unwrap();
        assert!(closed_by_server(&mut served));
        // Asked only now: no answer, and the connection goes away.
        ask(&mut silent);
        let _ = silent.set_read_timeout(Some(Duration::from_secs(3)));
        let mut answer = Vec::new();
        let _ = silent.read_to_end(&mut answer);
        assert!(answer.is_empty());
        assert!(closed_by_server(&mut silent));
        assert!(configure(&phone, true, "/a").unwrap().on);
    }

    #[test]
    fn only_an_error_of_the_server_waits_before_the_next_connection() {
        for (kind, wait) in [
            (ErrorKind::ConnectionAborted, false),
            (ErrorKind::ConnectionReset, false),
            (ErrorKind::ConnectionRefused, false),
            (ErrorKind::Other, true),
        ] {
            assert_eq!(retry_after(&kind.into()).is_some(), wait, "{kind:?}");
        }
        // EMFILE: too many open files.
        assert!(retry_after(&io::Error::from_raw_os_error(24)).is_some());
    }

    #[test]
    fn only_private_link_local_and_loopback_addresses_are_let_in() {
        for (address, allowed) in [
            ("127.0.0.1", true),
            ("10.0.0.7", true),
            ("172.16.0.1", true),
            ("172.31.255.254", true),
            ("192.168.1.20", true),
            ("169.254.3.4", true),
            ("::1", true),
            ("fd12::1", true),
            ("fe80::1", true),
            ("::ffff:192.168.1.20", true),
            ("8.8.8.8", false),
            ("172.32.0.1", false),
            ("100.64.0.1", false),
            ("192.169.0.1", false),
            ("0.0.0.0", false),
            ("2001:4860:4860::8888", false),
            ("fec0::1", false),
            ("::ffff:8.8.8.8", false),
        ] {
            assert_eq!(is_local(address.parse().unwrap()), allowed, "{address}");
        }
    }

    #[test]
    fn a_refused_address_gets_no_answer_even_when_paired() {
        let (mut phone, _) = phone("refused");
        phone.allow = |_| false;
        configure(&phone, true, "/a").unwrap();
        assert!(client()
            .get(format!("http://127.0.0.1:{}/api/no/route", port(&phone)))
            .send()
            .is_err());
    }

    #[test]
    fn pairing_answers_with_a_protected_cookie_or_why_not() {
        let (phone, _) = phone("answers");
        configure(&phone, true, "/a").unwrap();
        let port = port(&phone);
        let client = client();
        let code = new_code(&phone).unwrap();
        let wrong = if code == "000000" { "000001" } else { "000000" };

        let refused = pair(&client, port, wrong);
        assert_eq!(refused.status().as_u16(), 403);
        assert!(refused.headers().get("set-cookie").is_none());
        assert_eq!(refused.text().unwrap(), "Wrong code.");

        let response = pair(&client, port, &code);
        let cookie = response.headers()["set-cookie"]
            .to_str()
            .unwrap()
            .to_string();
        for flag in ["HttpOnly", "SameSite=Strict", "Max-Age=34560000", "Path=/"] {
            assert!(
                cookie.split("; ").any(|part| part == flag),
                "{flag}: {cookie}"
            );
        }

        let used = pair(&client, port, &code);
        assert_eq!(used.status().as_u16(), 410);
        assert_eq!(
            used.text().unwrap(),
            "This code is no longer valid. Click Pair a phone on the Mac for a new one."
        );

        assert_eq!(get(&client, port, "/api/no/route", &cookie), 404);
        assert_eq!(
            get(&client, port, "/api/no/route", "cratekeeper=wrong"),
            401
        );
        tauri::async_runtime::block_on(phone.unpair_all()).unwrap();
        assert_eq!(get(&client, port, "/api/no/route", &cookie), 401);
    }

    #[test]
    fn a_code_is_only_shown_while_on_and_ends_when_turned_off() {
        let (phone, _) = phone("code-off");
        assert!(new_code(&phone).is_err());
        configure(&phone, true, "/a").unwrap();
        let code = new_code(&phone).unwrap();
        configure(&phone, false, "/a").unwrap();
        configure(&phone, true, "/a").unwrap();
        assert_eq!(pair(&client(), port(&phone), &code).status().as_u16(), 410);
    }
}
