//! Development-build protocol handler guard.
//!
//! `pnpm tauri dev` registers `gamevault://` so deep links can reach the dev
//! app. That overwrites the per-user registration of an installed GameVault and
//! leaves the scheme pointing at `target\debug\app.exe` after the dev session
//! ends — cold starts then open a console window and the unreachable Vite dev
//! URL instead of the installed app.
//!
//! Keep an existing registration that belongs to another executable. Set
//! `GAMEVAULT_FORCE_DEV_DEEPLINK=1` to intentionally test OS-level deep links
//! against the dev build (it then overwrites the registration as before).

use crate::win_registry::{read_string_value, RegistryHive};
use std::path::Path;

/// Where Windows may store a per-user or per-machine protocol handler.
const COMMAND_SUBKEYS: [&str; 2] = [
  r"Software\Classes\gamevault\shell\open\command",
  r"Software\WOW6432Node\Classes\gamevault\shell\open\command",
];

/// Whether this dev process should claim the `gamevault://` scheme.
pub(crate) fn should_register_dev_scheme() -> bool {
  if std::env::var_os("GAMEVAULT_FORCE_DEV_DEEPLINK").is_some() {
    return true;
  }

  let Ok(current_exe) = std::env::current_exe() else {
    return true;
  };
  match existing_command() {
    None => true,
    Some((command, _)) if command_invokes(&command, &current_exe) => true,
    Some((command, key)) => {
      let message = format!(
        "Not overriding the gamevault:// protocol: {key} is registered to '{command}'. \
         Cold-start links go to that app. Set GAMEVAULT_FORCE_DEV_DEEPLINK=1 to test them \
         against this dev build instead."
      );
      // The logger is installed later in setup, so the dev console needs the
      // message directly.
      eprintln!("[GameVault dev] {message}");
      log::warn!("{message}");
      false
    }
  }
}

fn existing_command() -> Option<(String, String)> {
  for hive in [RegistryHive::CurrentUser, RegistryHive::LocalMachine] {
    for subkey in COMMAND_SUBKEYS {
      if let Some(value) = read_string_value(hive, subkey, "") {
        let value = value.trim();
        if !value.is_empty() {
          return Some((value.to_string(), subkey.to_string()));
        }
      }
    }
  }
  None
}

/// Whether a protocol command line starts the given executable.
fn command_invokes(command: &str, exe: &Path) -> bool {
  let command = command.replace('/', "\\").to_ascii_lowercase();
  let exe = exe.to_string_lossy().replace('/', "\\").to_ascii_lowercase();
  !exe.is_empty() && command.contains(&exe)
}
