//! GameVault+ Steam library sync.
//!
//! Writes installed games into Steam's non-Steam games list (`shortcuts.vdf`)
//! so they show up in the Steam library and launch through GameVault's deep
//! link, which keeps the user's custom launch options.
//!
//! Only entries whose `Exe` is a `gamevault://` deep link are managed: every
//! other shortcut in the file is preserved exactly (keys, field order and
//! values). The feature is gated by the persisted user switch and a
//! GameVault+ entitlement pushed by the UI, exactly like Discord Rich
//! Presence. A `shortcuts.vdf.backup` is created once before the first change.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

/// Every managed shortcut starts with this deep-link prefix in `Exe`.
const MARKER: &str = "gamevault://";
/// Emitted when the switch or the entitlement turns on, so the UI syncs.
const SYNC_EVENT: &str = "steam-shortcuts-changed";
const SHORTCUTS_FILE: &str = "shortcuts.vdf";
const BACKUP_FILE: &str = "shortcuts.vdf.backup";
const GRID_DIR: &str = "grid";
/// First 64-bit Steam ID minus this base is the account id used by userdata.
const STEAMID64_BASE: u64 = 76561197960265728;

// ── Binary VDF (shortcuts.vdf) ──────────────────────────────────────────────
//
// Steam's shortcuts.vdf is Valve's binary KeyValues format:
//   0x00 map, name\0, fields..., 0x08 end
//   0x01 string, name\0, value\0
//   0x02 uint32, name\0, 4 bytes LE
// Fields are kept in order so untouched shortcuts round-trip unchanged.

#[derive(Debug, Clone, PartialEq, Eq)]
enum VdfNode {
  Map(Vec<(String, VdfNode)>),
  Str(String),
  U32(u32),
}

struct VdfCursor<'a> {
  bytes: &'a [u8],
  pos: usize,
}

impl<'a> VdfCursor<'a> {
  fn byte(&mut self) -> Result<u8, String> {
    let byte = *self
      .bytes
      .get(self.pos)
      .ok_or_else(|| "Unexpected end of Steam shortcuts file".to_string())?;
    self.pos += 1;
    Ok(byte)
  }

  fn string(&mut self) -> Result<String, String> {
    let start = self.pos;
    while self.pos < self.bytes.len() && self.bytes[self.pos] != 0 {
      self.pos += 1;
    }
    if self.pos >= self.bytes.len() {
      return Err("Unterminated string in Steam shortcuts file".to_string());
    }
    let value = String::from_utf8_lossy(&self.bytes[start..self.pos]).into_owned();
    self.pos += 1;
    Ok(value)
  }

  fn map(&mut self) -> Result<Vec<(String, VdfNode)>, String> {
    let mut items = Vec::new();
    loop {
      let kind = self.byte()?;
      match kind {
        0x08 => return Ok(items),
        0x00 => {
          let name = self.string()?;
          items.push((name, VdfNode::Map(self.map()?)));
        }
        0x01 => {
          let name = self.string()?;
          items.push((name, VdfNode::Str(self.string()?)));
        }
        0x02 => {
          let name = self.string()?;
          let mut raw = [0u8; 4];
          for value in raw.iter_mut() {
            *value = self.byte()?;
          }
          items.push((name, VdfNode::U32(u32::from_le_bytes(raw))));
        }
        other => {
          return Err(format!(
            "Unsupported type 0x{other:02X} in Steam shortcuts file"
          ))
        }
      }
    }
  }
}

fn parse_shortcuts(bytes: &[u8]) -> Result<Vec<(String, VdfNode)>, String> {
  if bytes.is_empty() {
    return Ok(Vec::new());
  }
  VdfCursor { bytes, pos: 0 }.map()
}

fn write_string(value: &str, out: &mut Vec<u8>) {
  out.extend_from_slice(value.as_bytes());
  out.push(0);
}

fn write_map(items: &[(String, VdfNode)], out: &mut Vec<u8>) {
  for (name, node) in items {
    match node {
      VdfNode::Map(children) => {
        out.push(0x00);
        write_string(name, out);
        write_map(children, out);
      }
      VdfNode::Str(value) => {
        out.push(0x01);
        write_string(name, out);
        write_string(value, out);
      }
      VdfNode::U32(value) => {
        out.push(0x02);
        write_string(name, out);
        out.extend_from_slice(&value.to_le_bytes());
      }
    }
  }
  out.push(0x08);
}

fn write_shortcuts(root: &[(String, VdfNode)]) -> Vec<u8> {
  let mut out = Vec::new();
  write_map(root, &mut out);
  out
}

fn field_str<'a>(entry: &'a [(String, VdfNode)], name: &str) -> Option<&'a str> {
  entry
    .iter()
    .find(|(key, _)| key == name)
    .and_then(|(_, node)| match node {
      VdfNode::Str(value) => Some(value.as_str()),
      _ => None,
    })
}

fn field_u32(entry: &[(String, VdfNode)], name: &str) -> Option<u32> {
  entry
    .iter()
    .find(|(key, _)| key == name)
    .and_then(|(_, node)| match node {
      VdfNode::U32(value) => Some(*value),
      _ => None,
    })
}

/// Game id of a managed entry, read from its `gamevault://start?gameid=` URL.
///
/// Tolerates the quoted form Steam writes for executables and the legacy
/// `gameID` spelling, so GameVault 1 shortcuts are upgraded instead of left
/// behind.
fn managed_game_id(entry: &[(String, VdfNode)]) -> Option<i64> {
  let exe = field_str(entry, "Exe")?.trim().trim_matches('"');
  let rest = exe.strip_prefix(MARKER)?;
  let rest = rest.trim_start_matches('/');
  let (command, query) = rest.split_once('?')?;
  if !command.eq_ignore_ascii_case("start") {
    return None;
  }
  for pair in query.split('&') {
    let (key, value) = match pair.split_once('=') {
      Some((key, value)) => (key, value),
      None => continue,
    };
    if key.eq_ignore_ascii_case("gameid") {
      return value.parse::<i64>().ok().filter(|id| *id > 0);
    }
  }
  None
}

fn shortcuts_map(root: &[(String, VdfNode)]) -> Result<Vec<(String, VdfNode)>, String> {
  match root.iter().find(|(name, _)| name == "shortcuts") {
    Some((_, VdfNode::Map(entries))) => Ok(entries.clone()),
    Some(_) => Err("Steam's shortcuts key is not a map".to_string()),
    None => Ok(Vec::new()),
  }
}

/// Stable id used for our shortcut and its grid artwork.
///
/// Derived from server + game id instead of the title so renaming a game does
/// not orphan its artwork or duplicate the shortcut.
fn app_id_for(server_namespace: &str, game_id: i64) -> u32 {
  let mut hash: u32 = 0x811c_9dc5;
  for byte in format!("gamevault:{server_namespace}:{game_id}").bytes() {
    hash ^= u32::from(byte);
    hash = hash.wrapping_mul(0x0100_0193);
  }
  hash | 0x8000_0000
}

fn build_entry(
  game_id: i64,
  title: &str,
  app_id: u32,
  icon: Option<&str>,
) -> Vec<(String, VdfNode)> {
  let text = |value: &str| VdfNode::Str(value.to_string());
  vec![
    ("appid".to_string(), VdfNode::U32(app_id)),
    ("AppName".to_string(), text(title)),
    (
      "Exe".to_string(),
      text(&format!("{MARKER}start?gameid={game_id}")),
    ),
    ("StartDir".to_string(), text("")),
    ("icon".to_string(), text(icon.unwrap_or(""))),
    ("ShortcutPath".to_string(), text("")),
    ("LaunchOptions".to_string(), text("")),
    ("IsHidden".to_string(), VdfNode::U32(0)),
    ("AllowDesktopConfig".to_string(), VdfNode::U32(1)),
    ("AllowOverlay".to_string(), VdfNode::U32(1)),
    ("OpenVR".to_string(), VdfNode::U32(0)),
    ("Devkit".to_string(), VdfNode::U32(0)),
    ("DevkitGameID".to_string(), text("")),
    ("DevkitOverrideAppID".to_string(), VdfNode::U32(0)),
    ("LastPlayTime".to_string(), VdfNode::U32(0)),
    ("FlatpakAppID".to_string(), text("")),
    ("sortas".to_string(), text("")),
    ("tags".to_string(), VdfNode::Map(Vec::new())),
  ]
}

/// Replaces every managed entry with `desired`, keeping foreign entries and
/// their keys exactly as they were. Returns the rebuild entries and the app ids
/// whose artwork must be deleted.
fn merge_entries(
  existing: &[(String, VdfNode)],
  desired: &[(u32, Vec<(String, VdfNode)>)],
) -> (Vec<(String, VdfNode)>, Vec<u32>) {
  let mut kept = Vec::new();
  let mut removed_app_ids = Vec::new();
  for (key, node) in existing {
    match node {
      VdfNode::Map(entry) if managed_game_id(entry).is_some() => {
        if let Some(app_id) = field_u32(entry, "appid") {
          removed_app_ids.push(app_id);
        }
      }
      _ => kept.push((key.clone(), node.clone())),
    }
  }

  let mut used: HashSet<String> = kept.iter().map(|(key, _)| key.clone()).collect();
  let mut next_key: u32 = 0;
  for (_, entry) in desired {
    while used.contains(&next_key.to_string()) {
      next_key += 1;
    }
    let key = next_key.to_string();
    used.insert(key.clone());
    kept.push((key, VdfNode::Map(entry.clone())));
  }
  (kept, removed_app_ids)
}

// ── Steam discovery ─────────────────────────────────────────────────────────

/// Resolved per-account Steam config location.
struct SteamLocation {
  config_dir: PathBuf,
  account_id: String,
}

impl SteamLocation {
  fn shortcuts_path(&self) -> PathBuf {
    self.config_dir.join(SHORTCUTS_FILE)
  }

  fn grid_dir(&self) -> PathBuf {
    self.config_dir.join(GRID_DIR)
  }
}

fn looks_like_steam_root(path: &Path) -> bool {
  path.join("userdata").is_dir() || path.join("config").is_dir()
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn home_dir() -> Option<PathBuf> {
  std::env::var_os("HOME")
    .or_else(|| std::env::var_os("USERPROFILE"))
    .map(PathBuf::from)
}

#[cfg(target_os = "windows")]
fn platform_steam_candidates() -> Vec<PathBuf> {
  windows_steam_root().into_iter().collect()
}

#[cfg(target_os = "macos")]
fn platform_steam_candidates() -> Vec<PathBuf> {
  home_dir()
    .map(|home| macos_steam_candidates(&home))
    .unwrap_or_default()
}

#[cfg(target_os = "linux")]
fn platform_steam_candidates() -> Vec<PathBuf> {
  home_dir()
    .map(|home| linux_steam_candidates(&home))
    .unwrap_or_default()
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
fn platform_steam_candidates() -> Vec<PathBuf> {
  Vec::new()
}

#[cfg(target_os = "macos")]
fn macos_steam_candidates(home: &Path) -> Vec<PathBuf> {
  vec![home.join("Library").join("Application Support").join("Steam")]
}

#[cfg(target_os = "linux")]
fn linux_steam_candidates(home: &Path) -> Vec<PathBuf> {
  let mut candidates = Vec::new();
  if let Some(data_home) = std::env::var_os("XDG_DATA_HOME") {
    candidates.push(PathBuf::from(data_home).join("Steam"));
  }
  candidates.push(home.join(".local").join("share").join("Steam"));
  candidates.push(home.join(".steam").join("steam"));
  candidates.push(home.join(".steam").join("root"));
  candidates.push(home.join(".steam").join("debian-installation"));
  candidates.push(
    home.join(".var")
      .join("app")
      .join("com.valvesoftware.Steam")
      .join("data")
      .join("Steam"),
  );
  candidates.push(
    home.join("snap")
      .join("steam")
      .join("common")
      .join(".local")
      .join("share")
      .join("Steam"),
  );
  candidates
}

#[cfg(target_os = "windows")]
fn windows_steam_root() -> Option<PathBuf> {
  use std::ptr;
  use winapi::shared::minwindef::{BYTE, DWORD, HKEY};
  use winapi::um::winnt::{KEY_READ, REG_SZ};
  use winapi::um::winreg::{
    RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE,
  };

  /// Reads a named string value from `subkey`.
  unsafe fn read_value_string(hive: HKEY, subkey: &str, value: &str) -> Option<String> {
    let wide: Vec<u16> = subkey.encode_utf16().chain(std::iter::once(0)).collect();
    let value_wide: Vec<u16> = value.encode_utf16().chain(std::iter::once(0)).collect();
    let mut key: HKEY = ptr::null_mut();
    if RegOpenKeyExW(hive, wide.as_ptr(), 0, KEY_READ, &mut key) != 0 {
      return None;
    }
    let mut buffer = [0u16; 2048];
    let mut kind: DWORD = 0;
    let mut size: DWORD = (buffer.len() * std::mem::size_of::<u16>()) as DWORD;
    let status = RegQueryValueExW(
      key,
      value_wide.as_ptr(),
      ptr::null_mut(),
      &mut kind,
      buffer.as_mut_ptr() as *mut BYTE,
      &mut size,
    );
    RegCloseKey(key);
    if status != 0 || kind != REG_SZ {
      return None;
    }
    let chars = (size as usize / std::mem::size_of::<u16>()).saturating_sub(1);
    String::from_utf16(&buffer[..chars.min(buffer.len())]).ok()
  }

  let mut candidates = Vec::new();
  for hive in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
    for subkey in [
      "SOFTWARE\\WOW6432Node\\Valve\\Steam",
      "SOFTWARE\\Valve\\Steam",
    ] {
      if let Some(value) = unsafe { read_value_string(hive, subkey, "InstallPath") } {
        candidates.push(PathBuf::from(value));
      }
    }
  }
  candidates.into_iter().find(|path| looks_like_steam_root(path))
}

fn find_steam_root() -> Option<PathBuf> {
  if let Some(value) = std::env::var_os("GAMEVAULT_STEAM_ROOT") {
    let path = PathBuf::from(value);
    if looks_like_steam_root(&path) {
      return Some(path);
    }
  }
  platform_steam_candidates()
    .into_iter()
    .find(|path| looks_like_steam_root(path))
}

// ── loginusers.vdf (text KeyValues) ─────────────────────────────────────────

#[derive(Debug, PartialEq, Eq)]
struct LoginUser {
  steamid64: String,
  most_recent: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum TextToken {
  Str(String),
  Open,
  Close,
}

fn tokenize_text_vdf(text: &str) -> Vec<TextToken> {
  let bytes = text.as_bytes();
  let mut tokens = Vec::new();
  let mut index = 0;
  while index < bytes.len() {
    match bytes[index] {
      b'{' => {
        tokens.push(TextToken::Open);
        index += 1;
      }
      b'}' => {
        tokens.push(TextToken::Close);
        index += 1;
      }
      b'"' => {
        index += 1;
        let mut buffer = Vec::new();
        while index < bytes.len() {
          match bytes[index] {
            b'\\' if index + 1 < bytes.len() => {
              buffer.push(bytes[index + 1]);
              index += 2;
            }
            b'"' => {
              index += 1;
              break;
            }
            byte => {
              buffer.push(byte);
              index += 1;
            }
          }
        }
        tokens.push(TextToken::Str(
          String::from_utf8_lossy(&buffer).into_owned(),
        ));
      }
      b'/' if index + 1 < bytes.len() && bytes[index + 1] == b'/' => {
        while index < bytes.len() && bytes[index] != b'\n' {
          index += 1;
        }
      }
      _ => index += 1,
    }
  }
  tokens
}

/// Parses the `users` block; each user may carry `MostRecent` and we also keep
/// the raw Steam ID for ordering fallbacks.
fn parse_login_users(text: &str) -> Vec<LoginUser> {
  let tokens = tokenize_text_vdf(text);
  let mut users = Vec::new();
  let mut index = 0;
  while index < tokens.len() {
    let is_users_block = matches!(&tokens[index], TextToken::Str(name) if name.eq_ignore_ascii_case("users"))
      && matches!(tokens.get(index + 1), Some(TextToken::Open));
    if !is_users_block {
      index += 1;
      continue;
    }
    index += 2;
    while index < tokens.len() {
      match &tokens[index] {
        TextToken::Close => {
          index += 1;
          break;
        }
        TextToken::Str(steamid) if matches!(tokens.get(index + 1), Some(TextToken::Open)) => {
          let steamid = steamid.clone();
          index += 2;
          let mut most_recent = false;
          while index < tokens.len() {
            match &tokens[index] {
              TextToken::Close => {
                index += 1;
                break;
              }
              TextToken::Str(key) => {
                let key = key.clone();
                match tokens.get(index + 1) {
                  Some(TextToken::Str(value)) => {
                    if key.eq_ignore_ascii_case("MostRecent") && value == "1" {
                      most_recent = true;
                    }
                    index += 2;
                  }
                  Some(TextToken::Open) => {
                    // Skip a nested block; loginusers.vdf has none today.
                    index += 2;
                    let mut depth = 1;
                    while index < tokens.len() && depth > 0 {
                      match &tokens[index] {
                        TextToken::Open => depth += 1,
                        TextToken::Close => depth -= 1,
                        TextToken::Str(_) => {}
                      }
                      index += 1;
                    }
                  }
                  _ => index += 1,
                }
              }
              _ => index += 1,
            }
          }
          users.push(LoginUser {
            steamid64: steamid,
            most_recent,
          });
        }
        _ => index += 1,
      }
    }
  }
  users
}

fn account_id_from_steamid64(value: &str) -> Option<String> {
  let steamid = value.parse::<u64>().ok()?;
  if steamid > STEAMID64_BASE {
    Some((steamid - STEAMID64_BASE).to_string())
  } else if value.len() <= 10 {
    // Already an account id.
    Some(value.to_string())
  } else {
    None
  }
}

/// Picks a userdata folder: prefer one that already has shortcuts.vdf, then
/// the most recently touched config. Real installs often lack `MostRecent` in
/// loginusers.vdf, so this fallback is the common path.
fn pick_userdata(entries: &[(String, bool, u64)]) -> Option<&str> {
  let with_shortcuts = entries
    .iter()
    .filter(|(_, has_shortcuts, _)| *has_shortcuts)
    .max_by_key(|(_, _, modified)| *modified);
  with_shortcuts
    .or_else(|| entries.iter().max_by_key(|(_, _, modified)| *modified))
    .map(|(name, _, _)| name.as_str())
}

fn choose_userdata(userdata: &Path) -> Option<String> {
  let mut entries = Vec::new();
  for entry in fs::read_dir(userdata).ok()?.flatten() {
    let name = entry.file_name().to_string_lossy().to_string();
    if name.is_empty() || !name.chars().all(|character| character.is_ascii_digit()) {
      continue;
    }
    let config = entry.path().join("config");
    if !config.is_dir() {
      continue;
    }
    let has_shortcuts = config.join(SHORTCUTS_FILE).exists();
    let modified = fs::metadata(&config)
      .and_then(|metadata| metadata.modified())
      .ok()
      .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
      .map(|duration| duration.as_millis() as u64)
      .unwrap_or(0);
    entries.push((name, has_shortcuts, modified));
  }
  pick_userdata(&entries).map(ToString::to_string)
}

fn resolve_location(root: &Path) -> Result<SteamLocation, String> {
  let userdata = root.join("userdata");
  if !userdata.is_dir() {
    return Err("Sign in to Steam once so Steam creates your shortcut folder.".to_string());
  }

  let login_users = fs::read_to_string(root.join("config").join("loginusers.vdf"))
    .map(|text| parse_login_users(&text))
    .unwrap_or_default();
  let most_recent = login_users
    .iter()
    .find(|user| user.most_recent)
    .and_then(|user| account_id_from_steamid64(&user.steamid64))
    .filter(|account| userdata.join(account).join("config").is_dir());

  let account_id = most_recent
    .or_else(|| choose_userdata(&userdata))
    .ok_or_else(|| "Sign in to Steam once so Steam creates your shortcut folder.".to_string())?;
  let config_dir = userdata.join(&account_id).join("config");
  if !config_dir.is_dir() {
    return Err("Steam's user config folder was not found.".to_string());
  }
  Ok(SteamLocation {
    config_dir,
    account_id,
  })
}

// ── Artwork ─────────────────────────────────────────────────────────────────

fn valid_namespace(namespace: &str) -> bool {
  !namespace.is_empty()
    && namespace.len() <= 64
    && namespace
      .chars()
      .all(|character| character.is_ascii_alphanumeric() || character == '-' || character == '_')
}

fn offline_images_dir(app: &tauri::AppHandle, namespace: &str) -> Option<PathBuf> {
  if !valid_namespace(namespace) {
    return None;
  }
  Some(
    app.path()
      .app_data_dir()
      .ok()?
      .join("offline-cache")
      .join("images")
      .join(namespace),
  )
}

/// Finds the cached cover/background file for a media id (see cache.rs).
fn find_cached_image(dir: &Path, media_id: i64) -> Option<PathBuf> {
  let prefix = format!("{media_id}.");
  fs::read_dir(dir)
    .ok()?
    .flatten()
    .map(|entry| entry.path())
    .find(|path| {
      path
        .file_name()
        .map(|name| name.to_string_lossy().starts_with(&prefix))
        .unwrap_or(false)
    })
}

/// Converts a cached image (jpeg/png/webp) into the PNG Steam expects.
fn write_grid_png(source: &Path, target: &Path) -> Result<(), String> {
  use image::ImageEncoder;

  let bytes = fs::read(source).map_err(|error| format!("Failed to read cached image: {error}"))?;
  let image = image::load_from_memory(&bytes)
    .map_err(|error| format!("Failed to decode cached image: {error}"))?;
  let rgba = image.to_rgba8();
  let file = fs::File::create(target).map_err(|error| format!("Failed to write artwork: {error}"))?;
  image::codecs::png::PngEncoder::new(std::io::BufWriter::new(file))
    .write_image(
      rgba.as_raw(),
      rgba.width(),
      rgba.height(),
      image::ExtendedColorType::Rgba8,
    )
    .map_err(|error| format!("Failed to encode artwork: {error}"))
}

fn ensure_grid_art(
  cache_dir: Option<&Path>,
  grid_dir: &Path,
  app_id: u32,
  media_id: Option<i64>,
  suffix: &str,
) -> Option<(PathBuf, bool)> {
  let target = grid_dir.join(format!("{app_id}{suffix}"));
  if target.exists() {
    return Some((target, false));
  }
  let source = find_cached_image(cache_dir?, media_id?)?;
  match write_grid_png(&source, &target) {
    Ok(()) => Some((target, true)),
    Err(error) => {
      log::warn!("Steam shortcut artwork failed: {error}");
      None
    }
  }
}

fn remove_grid_art(grid_dir: &Path, app_id: u32) {
  let _ = fs::remove_file(grid_dir.join(format!("{app_id}p.png")));
  let _ = fs::remove_file(grid_dir.join(format!("{app_id}_hero.png")));
}

// ── Sync ────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SteamShortcutGame {
  pub game_id: i64,
  pub title: String,
  pub cover_media_id: Option<i64>,
  pub background_media_id: Option<i64>,
}

#[derive(Debug, Clone, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SteamSyncReport {
  pub available: bool,
  pub steam_root: Option<String>,
  pub account_id: Option<String>,
  pub managed: u32,
  pub added: u32,
  pub removed: u32,
  pub art_written: u32,
  pub last_synced_at: Option<u64>,
  pub error: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SteamShortcutsStatus {
  pub available: bool,
  pub enabled: bool,
  pub entitled: bool,
  pub steam_root: Option<String>,
  pub account_id: Option<String>,
  pub managed: u32,
  pub last_synced_at: Option<u64>,
  pub error: Option<String>,
}

#[derive(Default)]
struct SteamState {
  entitled: bool,
  last: Option<SteamSyncReport>,
}

static STATE: OnceLock<Mutex<SteamState>> = OnceLock::new();

fn state_lock() -> std::sync::MutexGuard<'static, SteamState> {
  STATE
    .get_or_init(|| Mutex::new(SteamState::default()))
    .lock()
    .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn now_ms() -> u64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|duration| duration.as_millis() as u64)
    .unwrap_or(0)
}

fn ensure_backup(shortcuts: &Path) {
  let backup = shortcuts.with_file_name(BACKUP_FILE);
  if !backup.exists() && shortcuts.exists() {
    let _ = fs::copy(shortcuts, &backup);
  }
}

fn write_atomic(shortcuts: &Path, bytes: &[u8]) -> Result<(), String> {
  let temporary = shortcuts.with_file_name("shortcuts.vdf.tmp");
  if let Some(parent) = shortcuts.parent() {
    fs::create_dir_all(parent).map_err(|error| format!("Failed to create Steam config dir: {error}"))?;
  }
  fs::write(&temporary, bytes).map_err(|error| format!("Failed to write Steam shortcuts: {error}"))?;
  fs::rename(&temporary, shortcuts)
    .map_err(|error| format!("Failed to replace Steam shortcuts: {error}"))
}

/// Rewrites the managed shortcuts (and only those) in Steam's file.
fn sync_inner(
  app: &tauri::AppHandle,
  namespace: &str,
  games: &[SteamShortcutGame],
) -> SteamSyncReport {
  let enabled = crate::settings::load_settings(app).steam_shortcuts_enabled;
  let entitled = state_lock().entitled;
  let allowed = enabled && entitled;

  let mut report = SteamSyncReport {
    last_synced_at: Some(now_ms()),
    ..SteamSyncReport::default()
  };
  let finish = |report: SteamSyncReport| {
    if let Some(error) = report.error.as_ref() {
      log::warn!("Steam shortcuts sync failed: {error}");
    } else if report.added > 0 || report.removed > 0 {
      log::info!(
        "Steam shortcuts synced (user {}, {} managed, {} added, {} removed, {} artwork)",
        report.account_id.as_deref().unwrap_or("?"),
        report.managed,
        report.added,
        report.removed,
        report.art_written
      );
    }
    state_lock().last = Some(report.clone());
    report
  };

  let root = match find_steam_root() {
    Some(root) => root,
    None => {
      report.error = Some("Steam was not found on this computer.".to_string());
      return finish(report);
    }
  };
  report.steam_root = Some(root.display().to_string());
  let location = match resolve_location(&root) {
    Ok(location) => location,
    Err(error) => {
      report.error = Some(error);
      return finish(report);
    }
  };
  report.account_id = Some(location.account_id.clone());

  let shortcuts_path = location.shortcuts_path();
  let existing_bytes = fs::read(&shortcuts_path).unwrap_or_default();
  let root_entries = match parse_shortcuts(&existing_bytes) {
    Ok(entries) => entries,
    Err(error) => {
      report.error = Some(format!(
        "Steam's shortcuts file could not be read, so it was left unchanged ({error})."
      ));
      return finish(report);
    }
  };
  let entries = match shortcuts_map(&root_entries) {
    Ok(entries) => entries,
    Err(error) => {
      report.error = Some(format!("Steam's shortcuts file has an unexpected layout ({error})."));
      return finish(report);
    }
  };

  let grid_dir = location.grid_dir();
  let cache_dir = offline_images_dir(app, namespace);
  let requested: &[SteamShortcutGame] = if allowed { games } else { &[] };

  let mut desired_entries: Vec<(u32, Vec<(String, VdfNode)>)> = Vec::new();
  let mut art_written = 0;
  if !requested.is_empty() {
    let _ = fs::create_dir_all(&grid_dir);
  }
  for game in requested {
    let app_id = app_id_for(namespace, game.game_id);
    let cover = ensure_grid_art(
      cache_dir.as_deref(),
      &grid_dir,
      app_id,
      game.cover_media_id,
      "p.png",
    );
    let background = ensure_grid_art(
      cache_dir.as_deref(),
      &grid_dir,
      app_id,
      game.background_media_id,
      "_hero.png",
    );
    art_written += u32::from(cover.as_ref().is_some_and(|(_, written)| *written));
    art_written += u32::from(
      background
        .as_ref()
        .is_some_and(|(_, written)| *written),
    );
    let icon = cover
      .as_ref()
      .map(|(path, _)| path.to_string_lossy().to_string());
    desired_entries.push((
      app_id,
      build_entry(game.game_id, &game.title, app_id, icon.as_deref()),
    ));
  }

  let (merged, removed_app_ids) = merge_entries(&entries, &desired_entries);
  let desired_app_ids: HashSet<u32> = desired_entries.iter().map(|(app_id, _)| *app_id).collect();
  // Artwork of games that stay managed must survive a no-op re-sync.
  let stale_app_ids: Vec<u32> = removed_app_ids
    .into_iter()
    .filter(|app_id| !desired_app_ids.contains(app_id))
    .collect();
  report.removed = stale_app_ids.len() as u32;
  report.added = if allowed { desired_entries.len() as u32 } else { 0 };
  report.art_written = art_written;
  report.managed = merged
    .iter()
    .filter(|(_, node)| match node {
      VdfNode::Map(entry) => managed_game_id(entry).is_some(),
      _ => false,
    })
    .count() as u32;

  let mut new_root = root_entries.clone();
  match new_root.iter_mut().find(|(name, _)| name == "shortcuts") {
    Some((_, node)) => *node = VdfNode::Map(merged),
    None => new_root.push(("shortcuts".to_string(), VdfNode::Map(merged))),
  }
  let bytes = write_shortcuts(&new_root);
  if bytes != existing_bytes {
    ensure_backup(&shortcuts_path);
    if let Err(error) = write_atomic(&shortcuts_path, &bytes) {
      report.error = Some(error);
      return finish(report);
    }
  }
  for app_id in stale_app_ids {
    remove_grid_art(&grid_dir, app_id);
  }

  report.available = true;
  finish(report)
}

/// Removes managed shortcuts without a game list (switch off / entitlement).
fn remove_managed_sync(app: &tauri::AppHandle) -> SteamSyncReport {
  sync_inner(app, "", &[])
}

async fn remove_managed_async(app: &tauri::AppHandle) {
  let handle = app.clone();
  let _ = tauri::async_runtime::spawn_blocking(move || remove_managed_sync(&handle)).await;
}

// ── Commands ────────────────────────────────────────────────────────────────

#[tauri::command]
pub(crate) async fn get_steam_shortcuts_enabled(app: tauri::AppHandle) -> bool {
  crate::settings::load_settings(&app).steam_shortcuts_enabled
}

/// Persists the user switch; turning it off removes the managed shortcuts
/// immediately, turning it on asks the UI for the installed game list.
#[tauri::command]
pub(crate) async fn set_steam_shortcuts_enabled(
  app: tauri::AppHandle,
  enabled: bool,
) -> Result<(), String> {
  let mut settings = crate::settings::load_settings(&app);
  settings.steam_shortcuts_enabled = enabled;
  crate::settings::save_settings(&app, &settings)?;
  log::info!("Steam shortcut sync switch set to {enabled}");
  if enabled {
    let _ = tauri::Emitter::emit(&app, SYNC_EVENT, ());
  } else {
    remove_managed_async(&app).await;
  }
  Ok(())
}

/// Called by the UI whenever the GameVault+ entitlement changes.
#[tauri::command]
pub(crate) async fn set_steam_shortcuts_entitled(
  app: tauri::AppHandle,
  entitled: bool,
) -> Result<(), String> {
  let previous = {
    let mut state = state_lock();
    let previous = state.entitled;
    state.entitled = entitled;
    previous
  };
  log::info!("GameVault+ subscription active: {entitled} (Steam sync)");
  if entitled {
    let _ = tauri::Emitter::emit(&app, SYNC_EVENT, ());
  } else if previous {
    remove_managed_async(&app).await;
  }
  Ok(())
}

/// Writes the current installed games into Steam's non-Steam games list.
#[tauri::command]
pub(crate) async fn sync_steam_shortcuts(
  app: tauri::AppHandle,
  server_namespace: String,
  games: Vec<SteamShortcutGame>,
) -> Result<SteamSyncReport, String> {
  let handle = app.clone();
  tauri::async_runtime::spawn_blocking(move || sync_inner(&handle, &server_namespace, &games))
    .await
    .map_err(|error| format!("Steam shortcut sync task failed: {error}"))
}

#[tauri::command]
pub(crate) async fn get_steam_shortcuts_status(
  app: tauri::AppHandle,
) -> SteamShortcutsStatus {
  let enabled = crate::settings::load_settings(&app).steam_shortcuts_enabled;
  let (entitled, last) = {
    let state = state_lock();
    (state.entitled, state.last.clone())
  };
  match last {
    Some(report) => SteamShortcutsStatus {
      available: report.error.is_none() && report.steam_root.is_some(),
      enabled,
      entitled,
      steam_root: report.steam_root,
      account_id: report.account_id,
      managed: report.managed,
      last_synced_at: report.last_synced_at,
      error: report.error,
    },
    None => SteamShortcutsStatus {
      available: false,
      enabled,
      entitled,
      steam_root: None,
      account_id: None,
      managed: 0,
      last_synced_at: None,
      error: None,
    },
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn map(entries: Vec<(&str, VdfNode)>) -> VdfNode {
    VdfNode::Map(
      entries
        .into_iter()
        .map(|(name, node)| (name.to_string(), node))
        .collect(),
    )
  }

  fn text(value: &str) -> VdfNode {
    VdfNode::Str(value.to_string())
  }

  fn entry_map(entries: Vec<(&str, VdfNode)>) -> Vec<(String, VdfNode)> {
    entries
      .into_iter()
      .map(|(name, node)| (name.to_string(), node))
      .collect()
  }

  fn third_party_entry() -> VdfNode {
    map(vec![
      ("appid", VdfNode::U32(3338958488)),
      ("AppName", text("Zelda Ocarina of Time")),
      (
        "Exe",
        text("\"M:\\Games\\Zelda\\stable\\v3.2.0\\longshot.exe\""),
      ),
      ("StartDir", text("M:\\Games\\Zelda\\stable\\v3.2.0")),
      ("icon", text("")),
      ("ShortcutPath", text("")),
      ("LaunchOptions", text("")),
      ("IsHidden", VdfNode::U32(0)),
      ("AllowDesktopConfig", VdfNode::U32(1)),
      ("AllowOverlay", VdfNode::U32(1)),
      ("OpenVR", VdfNode::U32(0)),
      ("Devkit", VdfNode::U32(0)),
      ("DevkitGameID", text("")),
      ("DevkitOverrideAppID", VdfNode::U32(0)),
      ("LastPlayTime", VdfNode::U32(1_796_000_000)),
      ("FlatpakAppID", text("")),
      ("sortas", text("")),
      ("tags", VdfNode::Map(Vec::new())),
    ])
  }

  fn root_with(entries: Vec<(&str, VdfNode)>) -> Vec<(String, VdfNode)> {
    vec![("shortcuts".to_string(), map(entries))]
  }

  #[test]
  fn vdf_round_trips_foreign_entries_unchanged() {
    let root = root_with(vec![("0", third_party_entry())]);
    let bytes = write_shortcuts(&root);
    let parsed = parse_shortcuts(&bytes).expect("fixture parses");
    assert_eq!(parsed, root);
  }

  #[test]
  fn identifies_managed_entries() {
    let entry = build_entry(344, "while True - learn()", 0x8000_0001, None);
    assert_eq!(managed_game_id(&entry), Some(344));

    let quoted = build_entry(7, "Quoted", 0x8000_0002, None);
    let mut quoted = quoted;
    if let Some((_, node)) = quoted.iter_mut().find(|(name, _)| name == "Exe") {
      *node = text("\"gamevault://start?gameid=7\"");
    }
    assert_eq!(managed_game_id(&quoted), Some(7));

    let legacy = entry_map(vec![
      ("Exe", text("gamevault://start?gameID=12")),
      ("appid", VdfNode::U32(1)),
    ]);
    assert_eq!(managed_game_id(&legacy), Some(12));

    let foreign = entry_map(vec![
      ("Exe", text("M:\\Games\\Zelda\\longshot.exe")),
      ("appid", VdfNode::U32(2)),
    ]);
    assert_eq!(managed_game_id(&foreign), None);
  }

  #[test]
  fn merge_keeps_foreign_entries_and_replaces_managed_ones() {
    let existing = vec![
      ("0".to_string(), third_party_entry()),
      (
        "1".to_string(),
        map(vec![
          ("appid", VdfNode::U32(0x8000_0003)),
          ("AppName", text("Old Game")),
          ("Exe", text("gamevault://start?gameid=99")),
        ]),
      ),
    ];
    let desired = vec![(
      app_id_for("ns", 344),
      build_entry(344, "while True - learn()", app_id_for("ns", 344), None),
    )];
    let (merged, removed) = merge_entries(&existing, &desired);

    assert_eq!(merged[0].0, "0");
    assert_eq!(merged[1].0, "1");
    assert_eq!(merged.len(), 2);
    assert_eq!(removed, vec![0x8000_0003]);
    let added = match &merged[1].1 {
      VdfNode::Map(entry) => entry.clone(),
      _ => panic!("expected map"),
    };
    assert_eq!(field_str(&added, "AppName"), Some("while True - learn()"));
    assert_eq!(managed_game_id(&added), Some(344));
  }

  #[test]
  fn app_id_is_stable_and_namespaced() {
    let first = app_id_for("server-a", 344);
    assert_eq!(first, app_id_for("server-a", 344));
    assert_ne!(first, app_id_for("server-b", 344));
    assert_ne!(first, app_id_for("server-a", 345));
    assert_ne!(first & 0x8000_0000, 0);
  }

  #[test]
  fn parses_login_users_with_and_without_most_recent() {
    let with_recent = r#"
"users"
{
  "76561198326540308"
  {
    "AccountName" "yelo50"
    "MostRecent" "1"
  }
  "76561199827945117"
  {
    "AccountName" "other"
  }
}
"#;
    let users = parse_login_users(with_recent);
    assert_eq!(users.len(), 2);
    assert!(users[0].most_recent);
    assert_eq!(account_id_from_steamid64(&users[0].steamid64), Some("366274580".to_string()));

    let without_recent = r#"
"users"
{
  "76561198326540308"
  {
    "AccountName" "yelo50"
  }
}
"#;
    let users = parse_login_users(without_recent);
    assert_eq!(users.len(), 1);
    assert!(!users[0].most_recent);
  }

  #[test]
  fn userdata_fallback_prefers_shortcuts_then_newest() {
    let entries = vec![
      ("123".to_string(), false, 10),
      ("456".to_string(), true, 5),
      ("789".to_string(), true, 40),
    ];
    assert_eq!(pick_userdata(&entries), Some("789"));

    let entries = vec![
      ("123".to_string(), false, 10),
      ("456".to_string(), false, 50),
    ];
    assert_eq!(pick_userdata(&entries), Some("456"));

    assert_eq!(pick_userdata(&[]), None);
  }

  #[cfg(target_os = "linux")]
  #[test]
  fn linux_candidates_cover_native_and_flatpak() {
    let candidates = linux_steam_candidates(Path::new("/home/user"));
    assert!(candidates.contains(&PathBuf::from("/home/user/.local/share/Steam")));
    assert!(candidates.contains(&PathBuf::from(
      "/home/user/.var/app/com.valvesoftware.Steam/data/Steam"
    )));
  }

  #[cfg(target_os = "macos")]
  #[test]
  fn macos_candidate_is_application_support() {
    let candidates = macos_steam_candidates(Path::new("/Users/user"));
    assert_eq!(
      candidates,
      vec![PathBuf::from("/Users/user/Library/Application Support/Steam")]
    );
  }

  #[test]
  fn resync_of_the_same_games_does_not_change_the_file() {
    let mut root = root_with(vec![("0", third_party_entry())]);
    let desired = vec![(
      app_id_for("ns", 344),
      build_entry(344, "while True - learn()", app_id_for("ns", 344), None),
    )];

    let entries = shortcuts_map(&root).unwrap();
    let (merged, _) = merge_entries(&entries, &desired);
    root.iter_mut()
      .find(|(name, _)| name == "shortcuts")
      .unwrap()
      .1 = VdfNode::Map(merged);
    let first = write_shortcuts(&root);

    let parsed = parse_shortcuts(&first).unwrap();
    let entries = shortcuts_map(&parsed).unwrap();
    let (merged, removed) = merge_entries(&entries, &desired);
    let mut second_root = parsed.clone();
    second_root
      .iter_mut()
      .find(|(name, _)| name == "shortcuts")
      .unwrap()
      .1 = VdfNode::Map(merged);
    let second = write_shortcuts(&second_root);

    assert_eq!(first, second);
    assert_eq!(removed, vec![app_id_for("ns", 344)]);
    assert_eq!(count_managed(&entries), 1);
  }

  fn count_managed(entries: &[(String, VdfNode)]) -> usize {
    entries
      .iter()
      .filter(|(_, node)| match node {
        VdfNode::Map(entry) => managed_game_id(entry).is_some(),
        _ => false,
      })
      .count()
  }
}
