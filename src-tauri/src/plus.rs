//! GameVault+ desktop client.
//!
//! GameVault+ is a Phalcode subscription. The web UI talks to the GameVault
//! server's `/api/plus` routes and keeps its licence in an HttpOnly cookie the
//! server seals itself; Phalcode tokens never leave the server. A desktop
//! webview runs on its own origin (`tauri://localhost`), so it cannot send or
//! read a cookie belonging to the GameVault server, and the server rejects the
//! CSRF header from a foreign origin.
//!
//! This module therefore speaks the same `/api/plus` protocol from Rust, where
//! no browser origin or cookie policy applies, and hands the token-free state
//! to the UI. Phalcode sign-in still runs in a real browser window: the server
//! redirects the sign-in broker to `/api/plus/handoff`, which is the only place
//! the licence cookie is written. The window is cancelled at that redirect and
//! the request is replayed here, so the licence lands in this client's own jar
//! and survives restarts instead of ending up in a browser profile.
//!
//! The jar is intentionally Rust-only: the UI receives the same token-free
//! state object the web UI receives, never a session handle.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use reqwest::header::{CONTENT_TYPE, LOCATION, SET_COOKIE};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tokio::sync::oneshot;
use url::Url;

/// Prefix of the same-origin GameVault+ BFF on the GameVault server.
const API_PREFIX: &str = "/api/plus";
/// HttpOnly cookie that carries the cached licence (`plus.constants.ts` in the
/// backend). Only used to tell a completed sign-in apart from a cancelled one;
/// the jar itself is name-agnostic, so a renamed cookie still works.
const SESSION_COOKIE: &str = "gv_plus_session";
/// Label of the Phalcode sign-in window. Also keeps it out of the capability
/// list, so the remote broker page has no access to the app's commands.
const LOGIN_WINDOW: &str = "plus-login";
/// Label of the hidden window that follows the sign-out redirect.
const LOGOUT_WINDOW: &str = "plus-logout";
/// Mirrors the web popup: ten minutes to finish a sign-in.
const LOGIN_TIMEOUT: Duration = Duration::from_secs(10 * 60);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
/// Time the hidden sign-out window gets to follow the end-session redirect.
const LOGOUT_SETTLE: Duration = Duration::from_secs(8);

static LOGIN_RUNNING: AtomicBool = AtomicBool::new(false);

/// Cookies per server origin. Handshake cookies live here for the length of a
/// sign-in; the persistent jar is also written to disk (see [`persist`]).
type CookieJar = BTreeMap<String, String>;

fn jars() -> &'static Mutex<BTreeMap<String, CookieJar>> {
  static JARS: OnceLock<Mutex<BTreeMap<String, CookieJar>>> = OnceLock::new();
  JARS.get_or_init(|| Mutex::new(BTreeMap::new()))
}

fn jars_lock() -> std::sync::MutexGuard<'static, BTreeMap<String, CookieJar>> {
  jars().lock().unwrap_or_else(|error| error.into_inner())
}

/// On-disk form: the cookie jar of every server, keyed by origin, so switching
/// servers never carries a licence across.
#[derive(Default, Serialize, Deserialize)]
struct StoredSessions {
  #[serde(default)]
  sessions: BTreeMap<String, String>,
}

fn store_path(app: &AppHandle) -> Option<PathBuf> {
  app
    .path()
    .app_data_dir()
    .ok()
    .map(|dir| dir.join("gamevault-plus.json"))
}

fn read_store(app: &AppHandle) -> StoredSessions {
  store_path(app)
    .filter(|path| path.exists())
    .and_then(|path| std::fs::read_to_string(path).ok())
    .and_then(|data| serde_json::from_str::<StoredSessions>(&data).ok())
    .unwrap_or_default()
}

fn write_store(app: &AppHandle, store: &StoredSessions) {
  let Some(path) = store_path(app) else {
    return;
  };
  if let Some(parent) = path.parent() {
    let _ = std::fs::create_dir_all(parent);
  }
  let Ok(data) = serde_json::to_vec_pretty(store) else {
    return;
  };
  // Write through a temporary file so a crash cannot leave a half-written
  // store behind, and keep the file owner-only like the other local secrets.
  let temporary = path.with_extension("json.tmp");
  if std::fs::write(&temporary, data).is_err() {
    return;
  }
  #[cfg(unix)]
  {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(&temporary, std::fs::Permissions::from_mode(0o600));
  }
  let _ = std::fs::rename(&temporary, &path);
}

/// Parses a stored `name=value; name2=value2` header back into a jar.
fn parse_cookie_header(header: &str) -> CookieJar {
  let mut jar = CookieJar::new();
  for pair in header.split(';') {
    if let Some((name, value)) = pair.trim().split_once('=') {
      if !name.is_empty() && !value.is_empty() {
        jar.insert(name.to_string(), value.to_string());
      }
    }
  }
  jar
}

/// Seeds the in-memory jar from disk the first time an origin is used.
///
/// Inserting the origin and loading its persisted cookies happen under one
/// lock. Two plus requests can be in flight at the same time (React StrictMode
/// runs the initial GameVault+ load twice), and a caller that saw the origin
/// registered before the persisted session was loaded would send a request
/// without its cookie, receive a signed-out state and close the Discord
/// presence gate.
fn ensure_loaded(app: &AppHandle, origin: &str) {
  let mut jars = jars_lock();
  if jars.contains_key(origin) {
    return;
  }
  let stored = read_store(app).sessions;
  let jar = stored
    .get(origin)
    .map(|header| parse_cookie_header(header))
    .unwrap_or_default();
  jars.insert(origin.to_string(), jar);
}

fn session_cookie(origin: &str) -> Option<String> {
  jars_lock()
    .get(origin)
    .and_then(|jar| jar.get(SESSION_COOKIE).cloned())
}

fn cookie_header(origin: &str) -> String {
  jars_lock()
    .get(origin)
    .map(|jar| {
      jar
        .iter()
        .map(|(name, value)| format!("{name}={value}"))
        .collect::<Vec<_>>()
        .join("; ")
    })
    .unwrap_or_default()
}

/// Splits a `Set-Cookie` header into its name and value. `None` for malformed
/// headers, which a hostile or proxied response could produce.
fn parse_set_cookie(header: &str) -> Option<(&str, &str)> {
  let pair = header.split(';').next()?.trim();
  let (name, value) = pair.split_once('=')?;
  let name = name.trim();
  if name.is_empty() {
    return None;
  }
  Some((name, value.trim()))
}

/// True when the response removes the cookie instead of setting it.
fn is_cookie_removal(header: &str) -> bool {
  header
    .to_ascii_lowercase()
    .split(';')
    .skip(1)
    .map(str::trim)
    .any(|attribute| {
      attribute == "max-age=0"
        || attribute.starts_with("expires=thu, 01 jan 1970")
        || attribute.starts_with("expires=wed, 31 dec 1969")
    })
}

fn apply_set_cookies(app: &AppHandle, origin: &str, headers: Vec<String>) {
  if headers.is_empty() {
    return;
  }
  {
    let mut jars = jars_lock();
    let jar = jars.entry(origin.to_string()).or_default();
    for header in headers {
      let Some((name, value)) = parse_set_cookie(&header) else {
        continue;
      };
      if value.is_empty() || is_cookie_removal(&header) {
        jar.remove(name);
      } else {
        jar.insert(name.to_string(), value.to_string());
      }
    }
  }
  persist(app, origin);
}

/// Writes the cookie jar of one origin to disk (and forgets it after a
/// sign-out, which arrives as a clearing `Set-Cookie`).
fn persist(app: &AppHandle, origin: &str) {
  let header = cookie_header(origin);
  let mut store = read_store(app);
  if header.is_empty() {
    store.sessions.remove(origin);
  } else {
    store.sessions.insert(origin.to_string(), header);
  }
  write_store(app, &store);
}

/// Validates a server base URL coming from the UI.
fn parse_server(server_url: &str) -> Result<Url, String> {
  let trimmed = server_url.trim();
  if trimmed.is_empty() {
    return Err("No GameVault server is selected".to_string());
  }
  let url = Url::parse(trimmed).map_err(|error| format!("Invalid server URL: {error}"))?;
  if !matches!(url.scheme(), "http" | "https") {
    return Err("The GameVault server URL must use http or https".to_string());
  }
  if url.host_str().is_none() {
    return Err("The GameVault server URL has no host".to_string());
  }
  if url.query().is_some() || url.fragment().is_some() {
    return Err("The GameVault server URL must not contain a query or fragment".to_string());
  }
  Ok(url)
}

fn base_url(server: &Url) -> String {
  server.as_str().trim_end_matches('/').to_string()
}

/// Origin without a path, as the server expects it in `?origin=`.
fn server_origin(server: &Url) -> String {
  server.origin().ascii_serialization()
}

struct HttpResponse {
  status: u16,
  content_type: String,
  body: String,
  location: Option<String>,
}

fn client() -> &'static reqwest::Client {
  static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
  CLIENT.get_or_init(|| {
    crate::net::http_client_builder()
      // The sign-in start returns the broker URL as a redirect; following it
      // here would replace the browser window the user has to see.
      .redirect(reqwest::redirect::Policy::none())
      .timeout(REQUEST_TIMEOUT)
      .user_agent(crate::user_agent::frontend_user_agent(
        env!("CARGO_PKG_VERSION"),
        &crate::user_agent::platform_token(),
      ))
      .build()
      .expect("GameVault+ http client")
  })
}

/// Calls one GameVault+ route and keeps the returned cookies.
async fn send_url(
  app: &AppHandle,
  origin: &str,
  url: &Url,
  method: Method,
) -> Result<HttpResponse, String> {
  ensure_loaded(app, origin);

  let mut request = client()
    .request(method.clone(), url.clone())
    // The server compares this against its own host for state-changing
    // requests and answers with the handoff page on `/auth/*`.
    .header("Origin", origin)
    .header("Accept", "application/json, text/html;q=0.9, */*;q=0.8");
  if method == Method::POST {
    // The BFF's CSRF marker; browsers send it for the same-origin app.
    request = request.header("X-GV-Plus", "1");
  }
  let cookies = cookie_header(origin);
  if !cookies.is_empty() {
    request = request.header("Cookie", cookies);
  }

  let response = request.send().await.map_err(|error| {
    format!(
      "Could not reach the GameVault+ service: {}",
      crate::net::reqwest_error_chain(&error)
    )
  })?;

  let status = response.status().as_u16();
  let content_type = response
    .headers()
    .get(CONTENT_TYPE)
    .and_then(|value| value.to_str().ok())
    .unwrap_or_default()
    .to_string();
  let location = response
    .headers()
    .get(LOCATION)
    .and_then(|value| value.to_str().ok())
    .map(str::to_string);
  let set_cookies = response
    .headers()
    .get_all(SET_COOKIE)
    .iter()
    .filter_map(|value| value.to_str().ok())
    .map(str::to_string)
    .collect::<Vec<_>>();
  apply_set_cookies(app, origin, set_cookies);

  let body = response.text().await.unwrap_or_default();

  Ok(HttpResponse {
    status,
    content_type,
    body,
    location,
  })
}

async fn send(
  app: &AppHandle,
  server: &Url,
  path_and_query: &str,
  method: Method,
) -> Result<HttpResponse, String> {
  let url = Url::parse(&format!("{}{path_and_query}", base_url(server)))
    .map_err(|error| format!("Invalid GameVault+ URL: {error}"))?;
  let origin = server_origin(server);
  send_url(app, &origin, &url, method).await
}

/// Routes the desktop UI may call, with their full request path on the server.
/// Anything else would turn the command into an open proxy for the server API.
fn allowed_route(path: &str, method: &str) -> Option<(String, Method)> {
  let method = match (path, method.to_ascii_uppercase().as_str()) {
    ("/session", "GET") => Method::GET,
    ("/recheck", "POST") => Method::POST,
    ("/logout", "POST") => Method::POST,
    _ => return None,
  };
  Some((format!("{API_PREFIX}{path}"), method))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlusResponse {
  status: u16,
  content_type: String,
  body: String,
}

/// Performs one GameVault+ request from Rust, with the desktop's own jar.
///
/// The raw status and body are returned so the frontend keeps the single
/// validation path it uses for the web build.
#[tauri::command]
pub(crate) async fn plus_request(
  app: AppHandle,
  server_url: String,
  method: String,
  path: String,
) -> Result<PlusResponse, String> {
  let server = parse_server(&server_url)?;
  let Some((path, method)) = allowed_route(&path, &method) else {
    return Err("Unsupported GameVault+ request".to_string());
  };

  let response = send(&app, &server, &path, method).await?;
  Ok(PlusResponse {
    status: response.status,
    content_type: response.content_type,
    body: response.body,
  })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlusLoginOutcome {
  /// `success`, `cancelled`, `timeout` or `error`.
  status: &'static str,
  reason: Option<&'static str>,
}

impl PlusLoginOutcome {
  fn error(reason: &'static str) -> Self {
    Self {
      status: "error",
      reason: Some(reason),
    }
  }
}

enum LoginSignal {
  /// The broker sent the window to the server's handoff page.
  Handoff(Url),
  Closed,
}

/// What the sign-in window ended with.
enum LoginWait {
  Handoff(Url),
  Cancelled,
  TimedOut,
}

/// The server sends the broker back here once the user signed in. This is the
/// exact request that writes the licence cookie.
fn is_handoff(url: &Url, server: &Url) -> bool {
  url.scheme() == server.scheme()
    && url.host_str() == server.host_str()
    && url.port_or_known_default() == server.port_or_known_default()
    && url.path().starts_with(&format!("{API_PREFIX}/handoff"))
}

fn send_signal(slot: &Mutex<Option<oneshot::Sender<LoginSignal>>>, signal: LoginSignal) {
  if let Ok(mut guard) = slot.lock() {
    if let Some(sender) = guard.take() {
      let _ = sender.send(signal);
    }
  }
}

/// Opens the Phalcode sign-in in a window of its own and waits for the redirect
/// back to the server.
async fn run_login_window(
  app: &AppHandle,
  server: &Url,
  broker: Url,
) -> Result<LoginWait, String> {
  let (sender, receiver) = oneshot::channel::<LoginSignal>();
  let signal = Arc::new(Mutex::new(Some(sender)));

  let navigation_signal = signal.clone();
  let navigation_server = server.clone();
  let window = WebviewWindowBuilder::new(app, LOGIN_WINDOW, WebviewUrl::External(broker))
    .title("Phalcode Sign-in")
    .inner_size(520.0, 760.0)
    .min_inner_size(400.0, 560.0)
    .center()
    .on_navigation(move |url| {
      if is_handoff(url, &navigation_server) {
        send_signal(&navigation_signal, LoginSignal::Handoff(url.clone()));
        // The window did its job; the request is replayed with the Rust jar so
        // the licence cookie lands there instead of in the webview profile.
        return false;
      }
      true
    })
    .build()
    .map_err(|error| format!("Could not open the Phalcode sign-in window: {error}"))?;

  let close_signal = signal.clone();
  window.on_window_event(move |event| {
    if matches!(
      event,
      WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed
    ) {
      send_signal(&close_signal, LoginSignal::Closed);
    }
  });

  let result = tokio::time::timeout(LOGIN_TIMEOUT, receiver).await;
  let _ = window.close();

  Ok(match result {
    Ok(Ok(LoginSignal::Handoff(url))) => LoginWait::Handoff(url),
    // A dropped sender means the window went away without reporting.
    Ok(Ok(LoginSignal::Closed)) | Ok(Err(_)) => LoginWait::Cancelled,
    Err(_) => LoginWait::TimedOut,
  })
}

/// Signs in with a Phalcode account and stores the licence on this client.
#[tauri::command]
pub(crate) async fn plus_login(
  app: AppHandle,
  server_url: String,
) -> Result<PlusLoginOutcome, String> {
  if LOGIN_RUNNING.swap(true, Ordering::SeqCst) {
    return Err("A Phalcode sign-in is already running".to_string());
  }
  struct LoginGuard;
  impl Drop for LoginGuard {
    fn drop(&mut self) {
      LOGIN_RUNNING.store(false, Ordering::SeqCst);
    }
  }
  let _guard = LoginGuard;

  let server = parse_server(&server_url)?;
  let origin = server_origin(&server);
  let session_before = session_cookie(&origin);

  let start = format!(
    "{API_PREFIX}/auth/start?origin={}&popup=1",
    urlencoding::encode(&origin)
  );
  let start = send(&app, &server, &start, Method::GET).await?;
  let broker = start
    .location
    .as_deref()
    .and_then(|location| Url::parse(location).ok())
    .filter(|url| matches!(url.scheme(), "http" | "https"));
  let Some(broker) = broker else {
    return Ok(PlusLoginOutcome::error(match start.status {
      503 => "unavailable",
      _ => "start_failed",
    }));
  };

  let handoff = match run_login_window(&app, &server, broker).await? {
    LoginWait::Handoff(url) => url,
    LoginWait::Cancelled => {
      return Ok(PlusLoginOutcome {
        status: "cancelled",
        reason: None,
      })
    }
    LoginWait::TimedOut => {
      return Ok(PlusLoginOutcome {
        status: "timeout",
        reason: None,
      })
    }
  };

  // Replay the handoff with the jar that started the transaction: it carries
  // the short-lived transaction cookie the server compares the state against.
  let query = handoff
    .query()
    .map(|query| format!("?{query}"))
    .unwrap_or_default();
  let replay_url = Url::parse(&format!("{origin}{}{query}", handoff.path()))
    .map_err(|error| format!("Invalid GameVault+ handoff URL: {error}"))?;
  let replay = send_url(&app, &origin, &replay_url, Method::GET).await?;

  // A completed sign-in is the only outcome that rotates the licence cookie;
  // the handoff page title is the fallback for a build that renamed it.
  let session_after = session_cookie(&origin);
  let connected = replay.status == 200
    && (replay.body.contains("GameVault+ connected")
      || (session_after.is_some() && session_after != session_before));
  if connected {
    return Ok(PlusLoginOutcome {
      status: "success",
      reason: None,
    });
  }
  if replay.body.contains("Sign-in cancelled") {
    return Ok(PlusLoginOutcome {
      status: "cancelled",
      reason: None,
    });
  }
  Ok(PlusLoginOutcome::error("not_completed"))
}

/// Hosts whose sign-out page may be loaded to end the Phalcode session.
fn is_allowed_sign_out(url: &Url, server: &Url) -> bool {
  let Some(host) = url.host_str() else {
    return false;
  };
  let host = host.to_ascii_lowercase();
  let server_host = server
    .host_str()
    .unwrap_or_default()
    .to_ascii_lowercase();
  let is_phalcode = host == "phalco.de" || host.ends_with(".phalco.de");
  match url.scheme() {
    // The broker and its identity provider are always HTTPS. A test broker or
    // the server itself may be plain HTTP on a private network.
    "https" => host == server_host || is_phalcode,
    "http" => host == server_host,
    _ => false,
  }
}

/// Follows the end-session redirect in a hidden window.
///
/// The Phalcode sign-in happened in this app's webview profile, so its single
/// sign-on cookie has to be ended there; the Rust jar never held it.
#[tauri::command]
pub(crate) async fn plus_end_session(
  app: AppHandle,
  server_url: String,
  url: String,
) -> Result<(), String> {
  let server = parse_server(&server_url)?;
  let target = Url::parse(&url).map_err(|error| format!("Invalid sign-out URL: {error}"))?;
  if !is_allowed_sign_out(&target, &server) {
    return Err("Refused: not a Phalcode sign-out page".to_string());
  }
  if app.get_webview_window(LOGOUT_WINDOW).is_some() {
    return Ok(());
  }

  let window = WebviewWindowBuilder::new(&app, LOGOUT_WINDOW, WebviewUrl::External(target))
    .visible(false)
    .skip_taskbar(true)
    .build()
    .map_err(|error| format!("Could not end the Phalcode session: {error}"))?;

  // The redirect chain ends on the server's own web UI, which is irrelevant
  // here: only the request that clears the sign-on cookie matters.
  tokio::time::sleep(LOGOUT_SETTLE).await;
  let _ = window.close();
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::{
    allowed_route, base_url, is_allowed_sign_out, is_cookie_removal, is_handoff,
    parse_cookie_header, parse_server, parse_set_cookie, server_origin,
  };
  use reqwest::Method;
  use url::Url;

  fn server() -> Url {
    Url::parse("https://games.example.com").expect("valid server url")
  }

  fn url(value: &str) -> Url {
    Url::parse(value).expect("valid url")
  }

  #[test]
  fn detects_the_handoff_redirect() {
    let target = url("https://games.example.com/api/plus/handoff?code=abc&state=def");
    assert!(is_handoff(&target, &server()));
  }

  #[test]
  fn ignores_other_hosts_and_paths() {
    assert!(!is_handoff(
      &url("https://evil.example.com/api/plus/handoff?code=abc"),
      &server()
    ));
    assert!(!is_handoff(
      &url("https://games.example.com/api/plus/session"),
      &server()
    ));
    assert!(!is_handoff(
      &url("http://games.example.com/api/plus/handoff?code=abc"),
      &server()
    ));
  }

  #[test]
  fn normalizes_server_urls() {
    assert_eq!(
      base_url(&parse_server("https://games.example.com/").expect("valid")),
      "https://games.example.com"
    );
    assert_eq!(
      server_origin(&parse_server("https://games.example.com:8443").expect("valid")),
      "https://games.example.com:8443"
    );
    assert_eq!(
      server_origin(&parse_server("http://192.168.0.10:8080/").expect("valid")),
      "http://192.168.0.10:8080"
    );
  }

  #[test]
  fn refuses_urls_without_a_web_scheme() {
    assert!(parse_server("").is_err());
    assert!(parse_server("file:///etc/passwd").is_err());
    assert!(parse_server("games.example.com").is_err());
    assert!(parse_server("https://games.example.com/?token=abc").is_err());
  }

  #[test]
  fn allows_only_the_routes_the_ui_needs() {
    assert_eq!(
      allowed_route("/session", "GET"),
      Some(("/api/plus/session".to_string(), Method::GET))
    );
    assert_eq!(
      allowed_route("/recheck", "post"),
      Some(("/api/plus/recheck".to_string(), Method::POST))
    );
    assert_eq!(
      allowed_route("/logout", "POST"),
      Some(("/api/plus/logout".to_string(), Method::POST))
    );
    assert_eq!(allowed_route("/session", "POST"), None);
    assert_eq!(allowed_route("/auth/start", "GET"), None);
    assert_eq!(allowed_route("/../../api/users/me", "GET"), None);
  }

  #[test]
  fn parses_cookie_headers() {
    assert_eq!(
      parse_set_cookie("gv_plus_session=abc123; Path=/api/plus; HttpOnly"),
      Some(("gv_plus_session", "abc123"))
    );
    assert_eq!(parse_set_cookie("broken"), None);
    assert_eq!(parse_set_cookie("=value; Path=/"), None);
    assert!(is_cookie_removal(
      "gv_plus_session=; Path=/api/plus; Max-Age=0"
    ));
    assert!(!is_cookie_removal(
      "gv_plus_session=abc; Path=/api/plus; Max-Age=2592000"
    ));
  }

  #[test]
  fn round_trips_the_stored_jar() {
    let jar = parse_cookie_header("gv_plus_session=abc123; gv_plus_tx=def456");
    assert_eq!(jar.get("gv_plus_session").map(String::as_str), Some("abc123"));
    assert_eq!(jar.get("gv_plus_tx").map(String::as_str), Some("def456"));
    assert!(parse_cookie_header("").is_empty());
    assert!(parse_cookie_header("broken; also").is_empty());
  }

  #[test]
  fn allows_only_phalcode_and_server_sign_out_pages() {
    let sign_out =
      url("https://auth.platform.phalco.de/realms/phalcode/protocol/openid-connect/logout");
    assert!(is_allowed_sign_out(&sign_out, &server()));
    assert!(is_allowed_sign_out(
      &url("https://games.example.com/logout"),
      &server()
    ));
    assert!(!is_allowed_sign_out(
      &url("https://evil.example.com/logout"),
      &server()
    ));
    assert!(!is_allowed_sign_out(
      &url("http://auth.platform.phalco.de/logout"),
      &server()
    ));
    assert!(is_allowed_sign_out(
      &url("http://games.example.com/logout"),
      &server()
    ));
  }
}
