//! Discord Rich Presence for the desktop client.
//!
//! The playtime tracker already knows which installed game is running (it
//! matches processes every tick). This module forwards that state to Discord
//! over its local IPC socket, so friends can see what is being played.
//!
//! The presence is published only while two independent flags are true:
//! the persisted user switch (`AppSettings::discord_presence_enabled`) and the
//! GameVault+ entitlement the UI pushes after it checked the subscription. The
//! server is not involved: nothing about the presence leaves the machine.
//!
//! The IPC protocol is tiny and documented by Discord; it is implemented here
//! instead of pulling in a third-party crate. Frames are an 8-byte header
//! (u32 opcode, u32 length, both little endian) followed by UTF-8 JSON.

use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Value};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::sync::mpsc::{self, UnboundedReceiver, UnboundedSender};

/// The Discord application GameVault 1 used. Reusing it keeps the presence
/// reading "GameVault" and shows the same app entry Discord already knows.
const DISCORD_CLIENT_ID: &str = "1313225516509302815";
const PRESENCE_BUTTON_LABEL: &str = "What's GameVault?";
const PRESENCE_BUTTON_URL: &str = "https://gamevau.lt/";
/// Discord rejects `details` longer than this (and shorter than 2 characters).
const DETAILS_MAX_CHARS: usize = 128;
/// While a game runs but Discord is not reachable, retry this often.
const RECONNECT_INTERVAL: Duration = Duration::from_secs(30);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(5);
/// Guard against a malformed/oversized frame from a local socket.
const MAX_FRAME_BYTES: u32 = 1024 * 1024;

const OPCODE_HANDSHAKE: u32 = 0;
const OPCODE_FRAME: u32 = 1;
const OPCODE_CLOSE: u32 = 2;
const OPCODE_PING: u32 = 3;
const OPCODE_PONG: u32 = 4;

/// The game the tracker currently sees running, as far as Discord cares.
#[derive(Clone, PartialEq, Eq, Debug)]
struct Activity {
  game_id: i64,
  title: String,
}

#[derive(Default)]
struct PresenceState {
  /// Set by the UI after it verified the GameVault+ subscription.
  entitled: bool,
  /// Last game the tracker reported, kept while the presence is off so that
  /// enabling it again republishes immediately instead of waiting for a tick.
  last: Option<Activity>,
  /// Game currently advertised to Discord, used to skip redundant updates.
  published: Option<i64>,
  /// Title of [`published`], shown in the settings status line.
  published_title: Option<String>,
  /// Game whose "detected, but the presence is off" note was already logged.
  blocked_logged: Option<i64>,
  /// Whether the worker currently holds a Discord connection.
  connected: bool,
  /// Last connection error, surfaced in the settings status line.
  last_error: Option<String>,
}

fn state() -> &'static Mutex<PresenceState> {
  static STATE: OnceLock<Mutex<PresenceState>> = OnceLock::new();
  STATE.get_or_init(|| Mutex::new(PresenceState::default()))
}

fn state_lock() -> std::sync::MutexGuard<'static, PresenceState> {
  state().lock().unwrap_or_else(|error| error.into_inner())
}

/// Starts the IPC worker on first use and returns its command channel.
fn worker() -> &'static UnboundedSender<Option<Activity>> {
  static SENDER: OnceLock<UnboundedSender<Option<Activity>>> = OnceLock::new();
  SENDER.get_or_init(|| {
    let (sender, receiver) = mpsc::unbounded_channel();
    tauri::async_runtime::spawn(run_worker(receiver));
    sender
  })
}

/// Whether the presence may be published with these two flags.
fn publish_allowed(user_enabled: bool, entitled: bool) -> bool {
  user_enabled && entitled
}

/// Reports the running game to Discord when the tracker sees one.
pub(crate) fn publish_playing(app: &tauri::AppHandle, game_id: i64, title: &str) {
  let title = title.trim();
  if title.is_empty() {
    clear(app);
    return;
  }

  {
    let mut state = state_lock();
    state.last = Some(Activity {
      game_id,
      title: truncate_details(title),
    });
  }
  sync_state(app);
}

/// Clears the presence (no game is running any more, or tracking is off).
pub(crate) fn clear(app: &tauri::AppHandle) {
  state_lock().last = None;
  sync_state(app);
}

/// Re-evaluates the two gates and tells the worker what to advertise.
fn sync_state(app: &tauri::AppHandle) {
  let user_enabled = crate::settings::load_settings(app).discord_presence_enabled;

  let desired = {
    let mut state = state_lock();
    let allowed = publish_allowed(user_enabled, state.entitled);
    let activity = if allowed { state.last.clone() } else { None };

    // When the tracker sees a game the user will wonder why nothing shows up;
    // say once per game why the gate is shut.
    if !allowed {
      match state.last.as_ref() {
        Some(running) if state.blocked_logged != Some(running.game_id) => {
          log::info!(
            "Discord Rich Presence is off for '{}' (switch={user_enabled}, GameVault+ subscription={})",
            running.title,
            state.entitled
          );
          state.blocked_logged = Some(running.game_id);
        }
        None => state.blocked_logged = None,
        _ => {}
      }
    } else {
      state.blocked_logged = None;
    }

    let key = activity.as_ref().map(|activity| activity.game_id);
    if state.published == key {
      return;
    }
    let was_published = state.published_title.is_some();
    state.published = key;
    state.published_title = activity.as_ref().map(|activity| activity.title.clone());
    if let Some(activity) = activity.as_ref() {
      log::info!(
        "Discord Rich Presence: publishing '{}' (game {})",
        activity.title,
        activity.game_id
      );
    } else if was_published {
      log::info!("Discord Rich Presence: clearing");
    }
    activity
  };

  // The worker starts here on first use; sending is cheap and never blocks.
  let _ = worker().send(desired);
}

/// The UI checked the GameVault+ subscription for the current server.
pub(crate) fn set_entitled(app: &tauri::AppHandle, entitled: bool) {
  state_lock().entitled = entitled;
  log::info!("GameVault+ subscription active: {entitled}");
  sync_state(app);
}

#[tauri::command]
pub(crate) async fn get_discord_presence_enabled(app: tauri::AppHandle) -> bool {
  crate::settings::load_settings(&app).discord_presence_enabled
}

/// Persists the user switch and applies it immediately.
#[tauri::command]
pub(crate) async fn set_discord_presence_enabled(
  app: tauri::AppHandle,
  enabled: bool,
) -> Result<(), String> {
  let mut settings = crate::settings::load_settings(&app);
  settings.discord_presence_enabled = enabled;
  crate::settings::save_settings(&app, &settings)?;
  log::info!("Discord Rich Presence switch set to {enabled}");
  sync_state(&app);
  Ok(())
}

/// Called by the UI whenever the GameVault+ entitlement changes.
#[tauri::command]
pub(crate) async fn set_discord_presence_entitled(app: tauri::AppHandle, entitled: bool) {
  set_entitled(&app, entitled);
}

/// What the settings page shows under the switch.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DiscordPresenceStatus {
  enabled: bool,
  entitled: bool,
  connected: bool,
  /// Game currently advertised to Discord, if any.
  published: Option<String>,
  last_error: Option<String>,
}

#[tauri::command]
pub(crate) async fn get_discord_presence_status(
  app: tauri::AppHandle,
) -> DiscordPresenceStatus {
  let enabled = crate::settings::load_settings(&app).discord_presence_enabled;
  let state = state_lock();
  DiscordPresenceStatus {
    enabled,
    entitled: state.entitled,
    connected: state.connected,
    published: state.published_title.clone(),
    last_error: state.last_error.clone(),
  }
}

/// Truncates a title the way Discord accepts it, on a character boundary.
fn truncate_details(title: &str) -> String {
  let title = title.trim();
  if title.chars().count() <= DETAILS_MAX_CHARS {
    return title.to_string();
  }
  title.chars().take(DETAILS_MAX_CHARS).collect()
}

fn nonce() -> String {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|duration| duration.as_millis().to_string())
    .unwrap_or_else(|_| "0".to_string())
}

fn activity_json(activity: &Activity) -> Value {
  json!({
    "details": truncate_details(&activity.title),
    "buttons": [{ "label": PRESENCE_BUTTON_LABEL, "url": PRESENCE_BUTTON_URL }],
  })
}

/// A `SET_ACTIVITY` command; `activity: null` clears the presence.
fn set_activity_payload(activity: Option<&Activity>, pid: u32) -> Value {
  json!({
    "cmd": "SET_ACTIVITY",
    "args": {
      "pid": pid,
      "activity": activity.map(activity_json).unwrap_or(Value::Null),
    },
    "nonce": nonce(),
  })
}

fn handshake_payload() -> Value {
  json!({ "v": 1, "client_id": DISCORD_CLIENT_ID })
}

fn encode_frame(opcode: u32, payload: &Value) -> std::io::Result<Vec<u8>> {
  let body = serde_json::to_vec(payload).map_err(std::io::Error::other)?;
  let mut frame = Vec::with_capacity(8 + body.len());
  frame.extend_from_slice(&opcode.to_le_bytes());
  frame.extend_from_slice(&(body.len() as u32).to_le_bytes());
  frame.extend_from_slice(&body);
  Ok(frame)
}

/// Test-only counterpart of [`write_json`]'s framing, so the byte layout is
/// covered without a socket.
#[cfg(test)]
fn decode_frame(frame: &[u8]) -> Option<(u32, Value)> {
  if frame.len() < 8 {
    return None;
  }
  let opcode = u32::from_le_bytes(frame[0..4].try_into().ok()?);
  let length = u32::from_le_bytes(frame[4..8].try_into().ok()?);
  if length > MAX_FRAME_BYTES {
    return None;
  }
  let body = frame.get(8..8 + length as usize)?;
  let value = serde_json::from_slice(body).ok()?;
  Some((opcode, value))
}

async fn write_json<W: AsyncWrite + Unpin>(
  writer: &mut W,
  opcode: u32,
  payload: &Value,
) -> std::io::Result<()> {
  let frame = encode_frame(opcode, payload)?;
  writer.write_all(&frame).await?;
  writer.flush().await
}

/// Reads one frame; `None` means the peer closed the socket.
async fn read_json<R: AsyncRead + Unpin>(
  reader: &mut R,
) -> std::io::Result<Option<(u32, Value)>> {
  let mut header = [0u8; 8];
  match reader.read_exact(&mut header).await {
    Ok(_) => {}
    Err(error) if error.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
    Err(error) => return Err(error),
  }
  let opcode = u32::from_le_bytes(header[0..4].try_into().expect("4-byte header slice"));
  let length = u32::from_le_bytes(header[4..8].try_into().expect("4-byte header slice"));
  if length > MAX_FRAME_BYTES {
    return Err(std::io::Error::other("Discord IPC frame too large"));
  }
  let mut body = vec![0u8; length as usize];
  reader.read_exact(&mut body).await?;
  let value = serde_json::from_slice(&body).unwrap_or(Value::Null);
  Ok(Some((opcode, value)))
}

#[cfg(windows)]
type Connection = tokio::net::windows::named_pipe::NamedPipeClient;
#[cfg(unix)]
type Connection = tokio::net::UnixStream;

#[cfg(windows)]
fn pipe_endpoints() -> Vec<String> {
  (0..10)
    .map(|index| format!(r"\\.\pipe\discord-ipc-{index}"))
    .collect()
}

#[cfg(windows)]
async fn open_connection() -> Option<Connection> {
  use tokio::net::windows::named_pipe::ClientOptions;
  pipe_endpoints()
    .into_iter()
    .find_map(|endpoint| ClientOptions::new().open(endpoint).ok())
}

/// Runtime directory candidates for the Unix socket, most specific first.
#[cfg(unix)]
fn unix_socket_bases() -> Vec<std::path::PathBuf> {
  use std::path::PathBuf;

  let mut bases: Vec<PathBuf> = Vec::new();
  for variable in ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"] {
    if let Some(value) = std::env::var_os(variable) {
      if !value.is_empty() {
        bases.push(PathBuf::from(value));
      }
    }
  }
  bases.push(PathBuf::from("/tmp"));

  // Flatpak's Discord keeps the socket inside its own sandbox directory.
  let mut candidates = Vec::with_capacity(bases.len() * 2);
  for base in &bases {
    candidates.push(base.clone());
    candidates.push(base.join("app/com.discordapp.Discord"));
  }
  candidates
}

#[cfg(unix)]
fn unix_socket_paths(bases: &[std::path::PathBuf]) -> Vec<std::path::PathBuf> {
  let mut paths = Vec::new();
  for index in 0..10 {
    for base in bases {
      paths.push(base.join(format!("discord-ipc-{index}")));
    }
  }
  paths
}

#[cfg(unix)]
async fn open_connection() -> Option<Connection> {
  for path in unix_socket_paths(&unix_socket_bases()) {
    if let Ok(stream) = tokio::net::UnixStream::connect(path).await {
      return Some(stream);
    }
  }
  None
}

async fn connect_and_handshake() -> std::io::Result<Connection> {
  let mut connection = open_connection().await.ok_or_else(|| {
    std::io::Error::new(
      std::io::ErrorKind::NotFound,
      "Discord was not found (is it running?)",
    )
  })?;

  write_json(&mut connection, OPCODE_HANDSHAKE, &handshake_payload()).await?;
  match tokio::time::timeout(HANDSHAKE_TIMEOUT, read_json(&mut connection)).await {
    Ok(Ok(Some((OPCODE_FRAME, value)))) if ready_frame(&value) => Ok(connection),
    Ok(Ok(Some((OPCODE_CLOSE, value)))) => Err(std::io::Error::other(format!(
      "Discord closed the connection: {value}"
    ))),
    Ok(Ok(_)) => Err(std::io::Error::other("Unexpected Discord IPC handshake reply")),
    Ok(Err(error)) => Err(error),
    Err(_) => Err(std::io::Error::new(
      std::io::ErrorKind::TimedOut,
      "Discord IPC handshake timed out",
    )),
  }
}

fn ready_frame(value: &Value) -> bool {
  value.get("evt").and_then(Value::as_str) == Some("READY")
    || value.get("cmd").and_then(Value::as_str) == Some("DISPATCH")
}

enum ServeOutcome {
  /// The connection is gone; retry while a game is still running. Carries an
  /// error worth showing when Discord closed the connection on purpose.
  Retry(Option<String>),
  /// The presence was cleared and the connection closed deliberately.
  Cleared,
  /// The command channel closed, so the worker should stop.
  Shutdown,
}

/// Records the Discord connection state for the settings status line.
fn set_connected() {
  let mut state = state_lock();
  state.connected = true;
  state.last_error = None;
}

fn set_disconnected(error: Option<String>) {
  let mut state = state_lock();
  state.connected = false;
  if error.is_some() {
    state.last_error = error;
  }
}

enum Wake {
  Command(Option<Option<Activity>>),
  Frame(std::io::Result<Option<(u32, Value)>>),
}

async fn write_activity(
  connection: &mut Connection,
  activity: Option<&Activity>,
) -> std::io::Result<()> {
  let payload = set_activity_payload(activity, std::process::id());
  write_json(connection, OPCODE_FRAME, &payload).await
}

/// Keeps one Discord connection alive: forwards activity changes, answers
/// pings and reports when the connection has to be rebuilt.
async fn serve(
  connection: &mut Connection,
  desired: &mut Option<Activity>,
  receiver: &mut UnboundedReceiver<Option<Activity>>,
) -> ServeOutcome {
  if write_activity(connection, desired.as_ref()).await.is_err() {
    return ServeOutcome::Retry(None);
  }

  loop {
    let wake = tokio::select! {
      message = receiver.recv() => Wake::Command(message),
      frame = read_json(connection) => Wake::Frame(frame),
    };

    match wake {
      Wake::Command(None) => return ServeOutcome::Shutdown,
      Wake::Command(Some(next)) => {
        *desired = next;
        match desired.as_ref() {
          Some(activity) => {
            if write_activity(connection, Some(activity)).await.is_err() {
              return ServeOutcome::Retry(None);
            }
          }
          None => {
            // Clear the presence and drop the connection: reconnecting is only
            // needed when the next game starts.
            let _ = write_activity(connection, None).await;
            return ServeOutcome::Cleared;
          }
        }
      }
      Wake::Frame(Ok(Some((OPCODE_CLOSE, value)))) => {
        let message = format!("Discord closed the connection: {value}");
        log::info!("Discord Rich Presence: {message}");
        return ServeOutcome::Retry(Some(message));
      }
      Wake::Frame(Ok(Some((OPCODE_PING, value)))) => {
        if write_json(connection, OPCODE_PONG, &value).await.is_err() {
          return ServeOutcome::Retry(None);
        }
      }
      // Ignore other frames (DISPATCH, PONG) and rebuild broken connections.
      Wake::Frame(Ok(Some(_))) => {}
      Wake::Frame(Ok(None)) => return ServeOutcome::Retry(None),
      Wake::Frame(Err(_)) => return ServeOutcome::Retry(None),
    }
  }
}

async fn run_worker(mut receiver: UnboundedReceiver<Option<Activity>>) {
  let mut desired: Option<Activity> = None;
  let mut failure_logged = false;

  loop {
    if desired.is_none() {
      match receiver.recv().await {
        Some(next) => {
          desired = next;
          continue;
        }
        None => return,
      }
    }

    match connect_and_handshake().await {
      Ok(mut connection) => {
        set_connected();
        if failure_logged {
          log::info!("Discord Rich Presence: connected to Discord");
          failure_logged = false;
        }
        match serve(&mut connection, &mut desired, &mut receiver).await {
          ServeOutcome::Shutdown => {
            set_disconnected(None);
            return;
          }
          ServeOutcome::Cleared => set_disconnected(None),
          ServeOutcome::Retry(error) => set_disconnected(error),
        }
      }
      Err(error) => {
        set_disconnected(Some(error.to_string()));
        if !failure_logged {
          log::info!("Discord Rich Presence unavailable: {error}");
          failure_logged = true;
        }
      }
    }

    if desired.is_none() {
      continue;
    }

    // Wait for the next change or the retry tick, whichever comes first.
    tokio::select! {
      message = receiver.recv() => match message {
        Some(next) => desired = next,
        None => return,
      },
      _ = tokio::time::sleep(RECONNECT_INTERVAL) => {}
    }
  }
}

#[cfg(test)]
mod tests {
  use super::{
    decode_frame, encode_frame, publish_allowed, set_activity_payload, truncate_details, Activity,
  };
  use serde_json::json;

  fn activity() -> Activity {
    Activity {
      game_id: 7,
      title: "Battlefield 2".to_string(),
    }
  }

  #[test]
  fn frame_round_trip() {
    let payload = json!({ "v": 1, "client_id": "1313225516509302815" });
    let frame = encode_frame(0, &payload).expect("encode");
    assert_eq!(&frame[0..4], &0u32.to_le_bytes());
    assert_eq!(
      &frame[4..8],
      &(frame.len() as u32 - 8).to_le_bytes(),
      "length prefix matches the JSON body"
    );
    let (opcode, decoded) = decode_frame(&frame).expect("decode");
    assert_eq!(opcode, 0);
    assert_eq!(decoded, payload);
  }

  #[test]
  fn frame_parser_rejects_malformed_input() {
    assert!(decode_frame(&[]).is_none());
    // A frame without a JSON body is not a valid Discord message.
    assert!(decode_frame(&[0u8; 8]).is_none());
    assert!(decode_frame(&[1u8; 7]).is_none());
  }

  #[test]
  fn activity_payload_carries_title_and_button() {
    let payload = set_activity_payload(Some(&activity()), 4242);
    assert_eq!(payload["cmd"], "SET_ACTIVITY");
    assert_eq!(payload["args"]["pid"], 4242);
    assert_eq!(payload["args"]["activity"]["details"], "Battlefield 2");
    assert_eq!(
      payload["args"]["activity"]["buttons"][0]["url"],
      "https://gamevau.lt/"
    );
    assert!(payload["nonce"].is_string());
  }

  #[test]
  fn clear_payload_sends_null_activity() {
    let payload = set_activity_payload(None, 1);
    assert_eq!(payload["cmd"], "SET_ACTIVITY");
    assert!(payload["args"]["activity"].is_null());
  }

  #[test]
  fn titles_are_truncated_on_a_character_boundary() {
    let long = "ä".repeat(200);
    let truncated = truncate_details(&long);
    assert_eq!(truncated.chars().count(), 128);
    assert!(truncated.chars().all(|character| character == 'ä'));
    assert_eq!(truncate_details("  Game  "), "Game");
  }

  #[test]
  fn presence_needs_both_the_switch_and_the_subscription() {
    assert!(publish_allowed(true, true));
    assert!(!publish_allowed(false, true));
    assert!(!publish_allowed(true, false));
    assert!(!publish_allowed(false, false));
  }

  #[cfg(unix)]
  #[test]
  fn unix_sockets_are_tried_per_instance_and_per_directory() {
    use std::path::PathBuf;

    let bases = vec![PathBuf::from("/run/user/1000"), PathBuf::from("/tmp")];
    let paths = super::unix_socket_paths(&bases);
    assert_eq!(paths.len(), 20);
    assert_eq!(paths[0], PathBuf::from("/run/user/1000/discord-ipc-0"));
    assert_eq!(paths[1], PathBuf::from("/tmp/discord-ipc-0"));
    assert_eq!(paths[2], PathBuf::from("/run/user/1000/discord-ipc-1"));
  }
}
