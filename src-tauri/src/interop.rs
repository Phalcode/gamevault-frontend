//! GameVault client APIs: command line, `gamevault://` URI handoff, named pipe.
//!
//! Third-party integrations talk to the desktop client through the same action
//! set as GameVault 1 (documented under "Client APIs"): CLI verbs, URI actions
//! and a Windows named pipe named `GameVault`. All three entry points are
//! normalised into a `gamevault://<action>?<params>` URL and handed to the
//! webview, which owns navigation, downloads and installed-game state. Only the
//! pipe can return a value; `query` actions are answered by the webview through
//! the query bridge below.

#[cfg(windows)]
use std::collections::HashMap;
#[cfg(windows)]
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::{Emitter, Manager};

/// Emitted when new links were queued; the webview drains the queue.
pub(crate) const WAKE_EVENT: &str = "interop-link-available";
/// Emitted for a pipe query; the webview answers with `interop_query_response`.
#[cfg(windows)]
pub(crate) const QUERY_EVENT: &str = "interop-query";

#[cfg(windows)]
const PIPE_PATH: &str = r"\\.\pipe\GameVault";
#[cfg(windows)]
const QUERY_TIMEOUT: Duration = Duration::from_secs(10);
#[cfg(windows)]
const PIPE_READ_TIMEOUT: Duration = Duration::from_secs(10);

/// Actions accepted from the command line.
const CLI_ACTIONS: [&str; 4] = ["show", "install", "uninstall", "start"];
/// Actions accepted from a URI (the CLI set plus `query`).
const URI_ACTIONS: [&str; 5] = ["show", "install", "uninstall", "start", "query"];

/// What a set of launch arguments asks the app to do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum InteropRequest {
  Link { url: String, focus: bool },
  Help { action: Option<String> },
  Version,
  None,
}

/// Action and parameters extracted from a `gamevault://` URL.
#[derive(Debug, Clone, PartialEq, Eq)]
struct LinkInfo {
  action: String,
  game_id: Option<i64>,
  minimized: Option<bool>,
  query: Option<String>,
}

// ── URL parsing ─────────────────────────────────────────────────────────────

fn parse_bool(value: &str) -> Option<bool> {
  match value.trim().to_ascii_lowercase().as_str() {
    "true" => Some(true),
    "false" => Some(false),
    _ => None,
  }
}

fn strip_scheme(raw: &str) -> Option<&str> {
  let trimmed = raw.trim().trim_matches('"');
  let lower = trimmed.to_ascii_lowercase();
  if let Some(rest) = lower.strip_prefix("gamevault:") {
    let prefix_len = trimmed.len() - rest.len();
    return Some(&trimmed[prefix_len..]);
  }
  None
}

/// Normalises a URI argument. Values without a scheme are accepted for legacy
/// callers (GameVault 1's parser did too) as long as the action is known.
fn canonicalize_url(raw: &str) -> Option<String> {
  let trimmed = raw.trim().trim_matches('"');
  if trimmed.is_empty() {
    return None;
  }
  if strip_scheme(trimmed).is_some() {
    return Some(trimmed.to_string());
  }
  let action = trimmed
    .split(['?', '/'])
    .next()
    .unwrap_or_default()
    .to_ascii_lowercase();
  if URI_ACTIONS.contains(&action.as_str()) {
    Some(format!("gamevault://{trimmed}"))
  } else {
    None
  }
}

fn parse_link(raw: &str) -> Option<(String, LinkInfo)> {
  let url = canonicalize_url(raw)?;
  let rest = strip_scheme(&url)?.trim_start_matches('/');
  let (action_part, query_part) = match rest.split_once('?') {
    Some((action, query)) => (action, query),
    None => (rest, ""),
  };
  let action = action_part
    .trim_matches('/')
    .split('/')
    .next()
    .unwrap_or_default()
    .trim()
    .to_ascii_lowercase();
  if action.is_empty() || !URI_ACTIONS.contains(&action.as_str()) {
    return None;
  }

  let mut info = LinkInfo {
    action,
    game_id: None,
    minimized: None,
    query: None,
  };
  for (key, value) in url::form_urlencoded::parse(query_part.as_bytes()) {
    match key.to_ascii_lowercase().as_str() {
      "gameid" => {
        info.game_id = value.trim().parse::<i64>().ok().filter(|id| *id > 0);
      }
      "minimized" => info.minimized = parse_bool(&value),
      "query" => info.query = Some(value.to_ascii_lowercase()),
      _ => {}
    }
  }
  Some((url, info))
}

/// Whether the action should bring the window to the foreground.
fn focus_for(info: &LinkInfo, minimized_override: Option<bool>) -> bool {
  match minimized_override.or(info.minimized) {
    // `minimized` describes the window, `focus` the action: they are inverse.
    Some(minimized) => !minimized,
    None => !matches!(info.action.as_str(), "start" | "query"),
  }
}

/// Whether a queued URL carries an actual action (a plain `show` only focuses
/// the window, which the native side already handles).
pub(crate) fn is_meaningful_link(url: &str) -> bool {
  match parse_link(url) {
    Some((_, info)) => {
      info.action != "show" || info.game_id.is_some()
    }
    None => false,
  }
}

// ── CLI parsing ─────────────────────────────────────────────────────────────

fn is_cli_action(value: &str) -> bool {
  CLI_ACTIONS.contains(&value.to_ascii_lowercase().as_str())
}

/// Launch arguments without the executable, with the app's own tray/jump-list
/// flags removed so their values are not mistaken for a verb.
fn application_args<I, S>(args: I) -> Vec<String>
where
  I: IntoIterator<Item = S>,
  S: AsRef<str>,
{
  let mut list: Vec<String> = args
    .into_iter()
    .map(|arg| arg.as_ref().to_string())
    .collect();
  if !list.is_empty() {
    list.remove(0);
  }

  let mut filtered = Vec::new();
  let mut index = 0;
  while index < list.len() {
    match list[index].as_str() {
      "--gv-navigate" | "--gv-launch-game" => index += 2,
      _ => {
        filtered.push(list[index].clone());
        index += 1;
      }
    }
  }
  filtered
}

/// Explicit `--minimized=<bool>` values. A bare `--minimized` is the autostart
/// marker and deliberately not reported here.
fn explicit_minimized(args: &[String]) -> Option<bool> {
  for arg in args {
    if let Some(value) = arg.strip_prefix("--minimized=") {
      if let Some(parsed) = parse_bool(value) {
        return Some(parsed);
      }
    }
  }
  None
}

fn next_value<'a>(args: &'a [String], index: &mut usize) -> Option<&'a str> {
  let value = args.get(*index + 1)?;
  if value.starts_with("--") {
    return None;
  }
  *index += 1;
  Some(value.as_str())
}

fn next_bool(args: &[String], index: &mut usize) -> Option<bool> {
  let value = args.get(*index + 1)?;
  let parsed = parse_bool(value)?;
  *index += 1;
  Some(parsed)
}

#[derive(Default)]
struct CliOptions {
  game_id: Option<i64>,
  version_id: Option<i64>,
  query: Option<String>,
  action: Option<String>,
  minimized: Option<bool>,
  autoinstall: Option<bool>,
  uridata: Option<String>,
}

/// Parses launch arguments into an interop request.
pub(crate) fn parse_args<I, S>(args: I) -> InteropRequest
where
  I: IntoIterator<Item = S>,
  S: AsRef<str>,
{
  let args = application_args(args);
  if args.is_empty() {
    return InteropRequest::None;
  }

  let first = args[0].to_ascii_lowercase();
  if first == "help" {
    let action = args
      .get(1)
      .map(|value| value.to_ascii_lowercase())
      .filter(|value| is_cli_action(value));
    return InteropRequest::Help { action };
  }
  if first == "version" || args.iter().any(|arg| arg == "--version" || arg == "-v") {
    return InteropRequest::Version;
  }
  if args.iter().any(|arg| arg == "--help" || arg == "-h") {
    let action = args
      .iter()
      .find(|arg| is_cli_action(arg))
      .map(|value| value.to_ascii_lowercase());
    return InteropRequest::Help { action };
  }

  let mut options = CliOptions::default();
  let mut positional: Vec<String> = Vec::new();
  let mut index = 0;
  while index < args.len() {
    let arg = args[index].clone();
    if let Some(rest) = arg.strip_prefix("--") {
      let (name, inline) = match rest.split_once('=') {
        Some((name, value)) => (name.to_ascii_lowercase(), Some(value.to_string())),
        None => (rest.to_ascii_lowercase(), None),
      };
      match name.as_str() {
        "gameid" | "versionid" | "query" | "action" => {
          let value = inline
            .or_else(|| next_value(&args, &mut index).map(ToString::to_string));
          let number = value.as_deref().and_then(|v| v.trim().parse::<i64>().ok());
          match name.as_str() {
            "gameid" => options.game_id = number.filter(|id| *id > 0),
            "versionid" => options.version_id = number.filter(|id| *id > 0),
            "query" => options.query = value.map(|v| v.to_ascii_lowercase()),
            "action" => options.action = value.map(|v| v.to_ascii_lowercase()),
            _ => {}
          }
        }
        "minimized" => {
          let value = inline
            .and_then(|value| parse_bool(&value))
            .or_else(|| next_bool(&args, &mut index));
          options.minimized = Some(value.unwrap_or(true));
        }
        "autoinstall" => {
          let value = inline
            .and_then(|value| parse_bool(&value))
            .or_else(|| next_bool(&args, &mut index));
          options.autoinstall = value;
        }
        "uridata" => {
          let value = inline.or_else(|| next_value(&args, &mut index).map(ToString::to_string));
          options.uridata = value;
        }
        _ => {}
      }
    } else if arg.contains("gamevault:") {
      positional.push(arg);
    } else if is_cli_action(&arg) {
      positional.push(arg);
    } else {
      // Unknown verbs are reported like GameVault 1 did (help text).
      return InteropRequest::Help { action: None };
    }
    index += 1;
  }

  // A single URL argument is delivered by the deep-link plugin; handling it
  // here as well would process it twice.
  if positional.len() == 1 && positional[0].contains("gamevault:") && args.len() == 1 {
    return InteropRequest::None;
  }

  if let Some(raw) = options.uridata.clone().or_else(|| {
    if positional.is_empty() {
      None
    } else {
      positional.iter().find(|arg| arg.contains("gamevault:")).cloned()
    }
  }) {
    let Some((url, info)) = parse_link(&raw) else {
      return InteropRequest::Help { action: None };
    };
    return InteropRequest::Link {
      url,
      focus: focus_for(&info, options.minimized),
    };
  }

  let action = positional
    .first()
    .map(|value| value.to_ascii_lowercase())
    .or(options.action.clone())
    .unwrap_or_else(|| "show".to_string());
  if !is_cli_action(&action) {
    return InteropRequest::Help { action: None };
  }

  if matches!(action.as_str(), "install" | "uninstall" | "start") && options.game_id.is_none() {
    return InteropRequest::Help {
      action: Some(action),
    };
  }

  let url = build_url(&action, &options);
  let link = LinkInfo {
    action,
    game_id: options.game_id,
    minimized: options.minimized,
    query: None,
  };
  InteropRequest::Link {
    url,
    focus: focus_for(&link, options.minimized),
  }
}

fn build_url(action: &str, options: &CliOptions) -> String {
  let mut params = Vec::new();
  if let Some(game_id) = options.game_id {
    params.push(format!("gameid={game_id}"));
  }
  if let Some(version_id) = options.version_id {
    params.push(format!("versionid={version_id}"));
  }
  if let Some(minimized) = options.minimized {
    params.push(format!("minimized={minimized}"));
  }
  if let Some(autoinstall) = options.autoinstall {
    params.push(format!("autoinstall={autoinstall}"));
  }
  if params.is_empty() {
    format!("gamevault://{action}")
  } else {
    format!("gamevault://{action}?{}", params.join("&"))
  }
}

/// Whether a forwarded set of arguments should raise the app window.
pub(crate) fn should_focus<I, S>(args: I) -> bool
where
  I: IntoIterator<Item = S>,
  S: AsRef<str>,
{
  let raw: Vec<String> = args
    .into_iter()
    .map(|arg| arg.as_ref().to_string())
    .collect();
  // `parse_args` strips the executable itself. Strip a separate copy here for
  // the URL/minimized inspection; stripping the original and passing it on
  // removed the first real argument and made verbs look like a bare relaunch.
  let args = application_args(&raw);
  let minimized = explicit_minimized(&args);
  if let Some(url) = args.iter().find(|arg| arg.contains("gamevault:")) {
    if let Some((_, info)) = parse_link(url) {
      return focus_for(&info, minimized);
    }
  }
  match parse_args(&raw) {
    InteropRequest::Link { focus, .. } => focus,
    InteropRequest::Help { .. } | InteropRequest::Version => false,
    InteropRequest::None => true,
  }
}

/// Explicit `minimized` for the launch window decision.
///
/// A bare `--minimized` is the autostart marker: it only counts when a command
/// was given, so the existing autostart/`start_minimized` behaviour is kept.
pub(crate) fn initial_minimized<I, S>(args: I) -> Option<bool>
where
  I: IntoIterator<Item = S>,
  S: AsRef<str>,
{
  let args = application_args(args);
  if let Some(explicit) = explicit_minimized(&args) {
    return Some(explicit);
  }
  let has_command = args
    .iter()
    .any(|arg| arg.contains("gamevault:") || is_cli_action(arg));
  if let Some(url) = args.iter().find(|arg| arg.contains("gamevault:")) {
    if let Some((_, info)) = parse_link(url) {
      if let Some(minimized) = info.minimized {
        return Some(minimized);
      }
    }
  }
  if has_command && args.iter().any(|arg| arg == "--minimized") {
    return Some(true);
  }
  None
}

// ── Link queue ──────────────────────────────────────────────────────────────

static PENDING_LINKS: OnceLock<Mutex<Vec<String>>> = OnceLock::new();

fn pending_links() -> &'static Mutex<Vec<String>> {
  PENDING_LINKS.get_or_init(|| Mutex::new(Vec::new()))
}

pub(crate) fn queue_link(url: String) {
  if let Ok(mut links) = pending_links().lock() {
    if !links.contains(&url) {
      links.push(url);
    }
  }
}

/// Queues links and wakes the webview; the queue is authoritative, so a wake
/// that arrives before the listener is mounted loses nothing.
pub(crate) fn queue_and_wake(app: &tauri::AppHandle, urls: Vec<String>) {
  for url in urls {
    queue_link(url);
  }
  let _ = app.emit(WAKE_EVENT, ());
}

#[tauri::command]
pub(crate) fn take_pending_interop_links() -> Vec<String> {
  pending_links()
    .lock()
    .map(|mut links| std::mem::take(&mut *links))
    .unwrap_or_default()
}

pub(crate) fn focus_window(app: &tauri::AppHandle) {
  if let Some(window) = app.get_webview_window("main") {
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
  }
}

/// Handles a second instance's forwarded arguments.
pub(crate) fn handle_running_instance(app: &tauri::AppHandle, args: &[String]) {
  match parse_args(args) {
    InteropRequest::Link { url, focus } => {
      log::info!("Client API request received: {url}");
      queue_and_wake(app, vec![url]);
      if focus {
        focus_window(app);
      }
    }
    request @ (InteropRequest::Help { .. } | InteropRequest::Version) => {
      // Meta requests are answered with a dialog; they never queue actions.
      show_meta_dialog(app, request, false);
    }
    InteropRequest::None => {
      // A single deep-link URL is forwarded by the plugin; decide focus from
      // its parameters so `minimized=true` does not steal focus.
      if should_focus(args) {
        focus_window(app);
      }
    }
  }
}

// ── Help / version ──────────────────────────────────────────────────────────

pub(crate) fn help_text(action: Option<&str>) -> String {
  match action {
    Some("show") => concat!(
      "show - open GameVault or a game page.\n\n",
      "Parameters:\n",
      "  gameid=<id>             open that game's page\n",
      "  minimized=<true|false>  keep the window in the background\n",
    )
    .to_string(),
    Some("install") => concat!(
      "install - start the download of a game.\n\n",
      "Parameters:\n",
      "  gameid=<id>             (required) game to install\n",
      "  minimized=<true|false>  keep the window in the background\n",
    )
    .to_string(),
    Some("uninstall") => concat!(
      "uninstall - uninstall a game after confirmation.\n\n",
      "Parameters:\n",
      "  gameid=<id>             (required) game to uninstall\n",
      "  minimized=<true|false>  keep the window in the background\n",
    )
    .to_string(),
    Some("start") => concat!(
      "start - start an installed game, optionally installing it first.\n\n",
      "Parameters:\n",
      "  gameid=<id>             (required) game to start\n",
      "  autoinstall=<true|false> install it when it is missing (default: true)\n",
      "  minimized=<true|false>  keep the window in the background\n",
    )
    .to_string(),
    _ => concat!(
      "GameVault client API\n\n",
      "Usage: gamevault.exe <action> [--param=value ...]\n\n",
      "Actions:\n",
      "  show          open GameVault or a game (default)\n",
      "  install       install a game\n",
      "  uninstall     uninstall a game\n",
      "  start         start a game (installs it when autoinstall is true)\n",
      "  help [action] show this help\n",
      "  version       show the GameVault version\n\n",
      "Parameters:\n",
      "  --gameid=<id>  --autoinstall=<true|false>  --minimized=<true|false>\n\n",
      "Examples:\n",
      "  gamevault.exe show --gameid=3\n",
      "  gamevault.exe install --gameid=3\n",
      "  gamevault.exe start --gameid=3 --minimized=false\n\n",
      "The same actions are available through gamevault:// URLs and through\n",
      "the named pipe \"GameVault\". Pipe queries (gamevault://query?query=...)\n",
      "return their result as one line.\n",
    )
    .to_string(),
  }
}

fn version_text(app: &tauri::AppHandle) -> String {
  format!("GameVault v{}", app.package_info().version)
}

/// Shows the help/version dialog. A cold start exits after the dialog; a
/// request forwarded to a running instance never exits the app.
pub(crate) fn show_meta_dialog(app: &tauri::AppHandle, request: InteropRequest, exit_after: bool) {
  let (title, message) = match request {
    InteropRequest::Help { action } => ("GameVault Help", help_text(action.as_deref())),
    InteropRequest::Version => ("GameVault", version_text(app)),
    _ => return,
  };
  let handle = app.clone();
  std::thread::spawn(move || {
    use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
    // A cold-start `help` is handled before the app finishes starting, so give
    // the plugin state a moment to exist before opening the dialog.
    std::thread::sleep(Duration::from_millis(150));
    let _ = handle
      .dialog()
      .message(message)
      .title(title)
      .kind(MessageDialogKind::Info)
      .blocking_show();
    if exit_after {
      handle.exit(0);
    }
  });
}

// ── Query bridge ────────────────────────────────────────────────────────────

#[cfg(windows)]
struct QueryState {
  next_id: AtomicU64,
  pending: Mutex<HashMap<u64, tokio::sync::oneshot::Sender<String>>>,
}

#[cfg(windows)]
static QUERY_STATE: OnceLock<QueryState> = OnceLock::new();

#[cfg(windows)]
fn query_state() -> &'static QueryState {
  QUERY_STATE.get_or_init(|| QueryState {
    next_id: AtomicU64::new(1),
    pending: Mutex::new(HashMap::new()),
  })
}

#[cfg(windows)]
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct QueryEvent {
  id: u64,
  query: String,
  game_id: Option<i64>,
}

#[cfg(windows)]
async fn ask_webview(app: &tauri::AppHandle, query: &str, game_id: Option<i64>) -> String {
  let state = query_state();
  let id = state.next_id.fetch_add(1, Ordering::Relaxed);
  let (sender, receiver) = tokio::sync::oneshot::channel();
  if let Ok(mut pending) = state.pending.lock() {
    pending.insert(id, sender);
  }
  let _ = app.emit(
    QUERY_EVENT,
    QueryEvent {
      id,
      query: query.to_string(),
      game_id,
    },
  );
  match tokio::time::timeout(QUERY_TIMEOUT, receiver).await {
    Ok(Ok(value)) => value,
    _ => {
      if let Ok(mut pending) = state.pending.lock() {
        pending.remove(&id);
      }
      "error: timeout".to_string()
    }
  }
}

#[cfg(windows)]
#[tauri::command]
pub(crate) fn interop_query_response(id: u64, value: String) {
  let sender = query_state()
    .pending
    .lock()
    .ok()
    .and_then(|mut pending| pending.remove(&id));
  if let Some(sender) = sender {
    let _ = sender.send(value);
  }
}

/// The pipe (and therefore queries) only exists on Windows. Keep the command
/// callable so the frontend bridge does not need platform conditionals.
#[cfg(not(windows))]
#[tauri::command]
pub(crate) fn interop_query_response(id: u64, value: String) {
  let _ = (id, value);
}

// ── Named pipe ──────────────────────────────────────────────────────────────

/// Handles one pipe message. Returns a response line for queries.
#[cfg(windows)]
async fn handle_pipe_message(app: &tauri::AppHandle, message: &str) -> Option<String> {
  let message = message.trim();
  if message.is_empty() {
    return None;
  }
  if message.eq_ignore_ascii_case("ShowMainWindow") {
    focus_window(app);
    return None;
  }
  let Some((url, info)) = parse_link(message) else {
    log::warn!("Ignoring unsupported pipe message");
    return None;
  };
  if info.action == "query" {
    let Some(query) = info.query.clone() else {
      return Some("error: invalid query".to_string());
    };
    log::info!("Client API pipe query: {query}");
    return Some(ask_webview(app, &query, info.game_id).await);
  }
  log::info!("Client API pipe request: {}", info.action);
  queue_and_wake(app, vec![url]);
  if focus_for(&info, None) {
    focus_window(app);
  }
  None
}

#[cfg(windows)]
pub(crate) fn start_pipe_server(app: tauri::AppHandle) {
  tauri::async_runtime::spawn(async move {
    use tokio::net::windows::named_pipe::ServerOptions;
    let mut server = match ServerOptions::new()
      .first_pipe_instance(true)
      .create(PIPE_PATH)
    {
      Ok(server) => server,
      Err(error) => {
        log::warn!("Failed to create the GameVault named pipe: {error}");
        return;
      }
    };
    loop {
      if let Err(error) = server.connect().await {
        log::warn!("GameVault named pipe accept failed: {error}");
        break;
      }
      let connected = server;
      server = match ServerOptions::new().create(PIPE_PATH) {
        Ok(server) => server,
        Err(error) => {
          log::warn!("Failed to recreate the GameVault named pipe: {error}");
          break;
        }
      };
      let handle = app.clone();
      tauri::async_runtime::spawn(async move {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
        let mut connected = connected;
        let mut line = String::new();
        {
          let mut reader = BufReader::new(&mut connected);
          let read = tokio::time::timeout(PIPE_READ_TIMEOUT, reader.read_line(&mut line)).await;
          if read.is_err() {
            return;
          }
          if let Ok(Err(error)) = read {
            log::warn!("GameVault named pipe read failed: {error}");
            return;
          }
        }
        let Some(response) = handle_pipe_message(&handle, &line).await else {
          return;
        };
        let _ = connected.write_all(response.as_bytes()).await;
        let _ = connected.write_all(b"\n").await;
        let _ = connected.flush().await;
      });
    }
  });
}

#[cfg(not(windows))]
pub(crate) fn start_pipe_server(_app: tauri::AppHandle) {}

#[cfg(test)]
mod tests {
  use super::*;

  fn request(args: &[&str]) -> InteropRequest {
    let mut with_exe = vec!["gamevault.exe"];
    with_exe.extend_from_slice(args);
    parse_args(with_exe)
  }

  #[test]
  fn bare_launch_does_nothing() {
    assert_eq!(request(&[]), InteropRequest::None);
  }

  #[test]
  fn parses_the_documented_cli_examples() {
    assert_eq!(
      request(&["show", "--gameid=3"]),
      InteropRequest::Link {
        url: "gamevault://show?gameid=3".to_string(),
        focus: true,
      }
    );
    assert_eq!(
      request(&["install", "--gameid=3"]),
      InteropRequest::Link {
        url: "gamevault://install?gameid=3".to_string(),
        focus: true,
      }
    );
    assert_eq!(
      request(&["uninstall", "--gameid=3"]),
      InteropRequest::Link {
        url: "gamevault://uninstall?gameid=3".to_string(),
        focus: true,
      }
    );
    assert_eq!(
      request(&["start", "--gameid=3"]),
      InteropRequest::Link {
        url: "gamevault://start?gameid=3".to_string(),
        focus: false,
      }
    );
    assert_eq!(
      request(&["start", "--gameid=3", "--minimized=false"]),
      InteropRequest::Link {
        url: "gamevault://start?gameid=3&minimized=false".to_string(),
        focus: true,
      }
    );
    assert_eq!(
      request(&["start", "--gameid", "3", "--minimized", "false"]),
      InteropRequest::Link {
        url: "gamevault://start?gameid=3&minimized=false".to_string(),
        focus: true,
      }
    );
  }

  #[test]
  fn accepts_an_explicit_autoinstall_false() {
    let InteropRequest::Link { url, .. } =
      request(&["start", "--gameid=3", "--autoinstall=false"])
    else {
      panic!("expected a link");
    };
    assert_eq!(url, "gamevault://start?gameid=3&autoinstall=false");
  }

  #[test]
  fn default_action_is_show() {
    assert_eq!(
      request(&["--minimized=true"]),
      InteropRequest::Link {
        url: "gamevault://show?minimized=true".to_string(),
        focus: false,
      }
    );
  }

  #[test]
  fn accepts_uridata() {
    assert_eq!(
      request(&["--uridata", "gamevault://install?gameid=7"]),
      InteropRequest::Link {
        url: "gamevault://install?gameid=7".to_string(),
        focus: true,
      }
    );
    assert_eq!(
      request(&["--uridata=gamevault://show?gameid=7"]),
      InteropRequest::Link {
        url: "gamevault://show?gameid=7".to_string(),
        focus: true,
      }
    );
    // Legacy callers sent the URI without a scheme.
    assert_eq!(
      request(&["--uridata", "start?gameid=9"]),
      InteropRequest::Link {
        url: "gamevault://start?gameid=9".to_string(),
        focus: false,
      }
    );
  }

  #[test]
  fn leaves_a_single_url_to_the_deep_link_plugin() {
    assert_eq!(
      request(&["gamevault://start?gameid=3"]),
      InteropRequest::None
    );
  }

  #[test]
  fn help_and_version() {
    assert_eq!(
      request(&["help"]),
      InteropRequest::Help { action: None }
    );
    assert_eq!(
      request(&["help", "start"]),
      InteropRequest::Help {
        action: Some("start".to_string())
      }
    );
    assert_eq!(
      request(&["version"]),
      InteropRequest::Version
    );
    assert_eq!(
      request(&["--version"]),
      InteropRequest::Version
    );
  }

  #[test]
  fn missing_gameid_falls_back_to_help() {
    assert_eq!(
      request(&["install"]),
      InteropRequest::Help {
        action: Some("install".to_string())
      }
    );
  }

  #[test]
  fn ignores_internal_tray_flags() {
    assert_eq!(request(&["--gv-navigate", "downloads"]), InteropRequest::None);
    assert_eq!(
      request(&["--gv-launch-game", "42"]),
      InteropRequest::None
    );
  }

  #[test]
  fn ignores_the_legacy_jumplist_command() {
    // Tab switching from the taskbar jump list is handled natively now.
    assert_eq!(
      request(&["show", "--jumplistcommand=1"]),
      InteropRequest::Link {
        url: "gamevault://show".to_string(),
        focus: true,
      }
    );
    let (url, _) = parse_link("gamevault://show?jumplistcommand=1").expect("link");
    assert!(!is_meaningful_link(&url));
  }

  #[test]
  fn unknown_verbs_show_help() {
    assert_eq!(request(&["frobnicate"]), InteropRequest::Help { action: None });
  }

  #[test]
  fn parses_uri_shapes_and_parameters() {
    let (url, info) = parse_link("gamevault:start?gameid=3").expect("legacy URI");
    assert_eq!(url, "gamevault:start?gameid=3");
    assert_eq!(info.action, "start");
    assert_eq!(info.game_id, Some(3));

    let (_, info) =
      parse_link("gamevault://///show?gameid=4&minimized=true").expect("slashed URI");
    assert_eq!(info.action, "show");
    assert_eq!(info.game_id, Some(4));
    assert_eq!(info.minimized, Some(true));

    let (_, info) = parse_link("gamevault://query?query=Installed&gameid=2").expect("query URI");
    assert_eq!(info.action, "query");
    assert_eq!(info.query, Some("installed".to_string()));
    assert_eq!(info.game_id, Some(2));

    assert!(parse_link("https://gamevault.test").is_none());
    assert!(parse_link("gamevault://nope").is_none());
  }

  #[test]
  fn focus_rules_follow_the_action() {
    let info = LinkInfo {
      action: "start".to_string(),
      game_id: Some(1),
      minimized: None,
      query: None,
    };
    assert!(!focus_for(&info, None));
    let info = LinkInfo {
      action: "show".to_string(),
      ..info.clone()
    };
    assert!(focus_for(&info, None));
    assert!(!focus_for(&info, Some(true)));
    assert!(focus_for(&info, Some(false)));
  }

  #[test]
  fn should_focus_reads_forwarded_urls() {
    assert!(!should_focus([
      "gamevault.exe",
      "gamevault://start?gameid=3"
    ]));
    assert!(should_focus([
      "gamevault.exe",
      "gamevault://show?gameid=3"
    ]));
    assert!(!should_focus([
      "gamevault.exe",
      "gamevault://show?gameid=3&minimized=true"
    ]));
    assert!(should_focus(["gamevault.exe"]));
    assert!(!should_focus(["gamevault.exe", "version"]));
    // Verbs must not be mistaken for a bare relaunch after the executable was
    // stripped twice.
    assert!(!should_focus(["gamevault.exe", "start", "--gameid=3"]));
    assert!(should_focus(["gamevault.exe", "show", "--gameid=3"]));
  }

  #[test]
  fn initial_minimized_keeps_the_autostart_marker() {
    assert_eq!(initial_minimized(["gamevault.exe"]), None);
    // Autostart: bare flag without a command keeps the setting-based rule.
    assert_eq!(initial_minimized(["gamevault.exe", "--minimized"]), None);
    assert_eq!(
      initial_minimized(["gamevault.exe", "show", "--minimized"]),
      Some(true)
    );
    assert_eq!(
      initial_minimized(["gamevault.exe", "--minimized=false"]),
      Some(false)
    );
    assert_eq!(
      initial_minimized(["gamevault.exe", "gamevault://show?minimized=true"]),
      Some(true)
    );
  }

  #[test]
  fn help_text_mentions_every_action_and_example() {
    let text = help_text(None);
    for action in CLI_ACTIONS {
      assert!(text.contains(action), "help is missing {action}");
    }
    assert!(text.contains("--gameid"));
    assert!(text.contains("gamevault.exe start"));
    assert!(help_text(Some("start")).contains("autoinstall"));
  }
}
