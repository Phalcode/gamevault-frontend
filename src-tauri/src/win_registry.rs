//! Minimal Windows registry reads shared by native integrations.
//!
//! Only string values are read: callers pass the full subkey path and either a
//! value name or an empty name for the key's default value.

use std::ptr;
use winapi::shared::minwindef::{BYTE, DWORD, HKEY};
use winapi::um::winnt::{KEY_READ, REG_SZ};
use winapi::um::winreg::{
  RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE,
};

#[derive(Clone, Copy)]
pub(crate) enum RegistryHive {
  CurrentUser,
  LocalMachine,
}

impl RegistryHive {
  fn handle(self) -> HKEY {
    match self {
      Self::CurrentUser => HKEY_CURRENT_USER,
      Self::LocalMachine => HKEY_LOCAL_MACHINE,
    }
  }
}

/// Reads a string value from `subkey`.
///
/// An empty `value_name` reads the key's default value.
pub(crate) fn read_string_value(
  hive: RegistryHive,
  subkey: &str,
  value_name: &str,
) -> Option<String> {
  let subkey_wide: Vec<u16> = subkey.encode_utf16().chain(std::iter::once(0)).collect();
  let value_wide: Vec<u16> = value_name
    .encode_utf16()
    .chain(std::iter::once(0))
    .collect();
  let value_pointer = if value_name.is_empty() {
    ptr::null()
  } else {
    value_wide.as_ptr()
  };

  unsafe {
    let mut key: HKEY = ptr::null_mut();
    if RegOpenKeyExW(hive.handle(), subkey_wide.as_ptr(), 0, KEY_READ, &mut key) != 0 {
      return None;
    }
    let mut buffer = [0u16; 2048];
    let mut kind: DWORD = 0;
    let mut size: DWORD = (buffer.len() * std::mem::size_of::<u16>()) as DWORD;
    let status = RegQueryValueExW(
      key,
      value_pointer,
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
}
