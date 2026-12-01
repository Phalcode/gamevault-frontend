//! Network + binary-file utility commands that bypass browser CORS and
//! plugin-fs scope restrictions. Used for cross-origin image downloads and
//! reading files dropped from external apps (e.g. dragging an image out of a
//! browser), which WebView2 does not expose through the DOM DataTransfer API.

use base64::Engine as _;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

#[derive(Serialize)]
pub(crate) struct FetchedBytes {
  /// Base64 so the bytes never become a JSON array of numbers over IPC.
  bytes_base64: String,
  content_type: String,
}

/// Client shared by every native request. `None` means "rebuild on next use",
/// which is how a changed TLS setting takes effect without restarting the app.
static HTTP_CLIENT: Mutex<Option<reqwest::Client>> = Mutex::new(None);

/// Accept any TLS certificate (Developer Tools → "Ignore Certificate Errors").
/// Off by default; see [`set_ignore_tls_errors`].
static IGNORE_TLS_ERRORS: AtomicBool = AtomicBool::new(false);

/// Applies the Developer Tools "Ignore Certificate Errors" switch to the native
/// client and drops the cached one, so the next request is built with it. The
/// webview keeps validating certificates either way.
pub(crate) fn set_ignore_tls_errors(enabled: bool) {
  IGNORE_TLS_ERRORS.store(enabled, Ordering::Relaxed);
  clear_http_client();
}

fn clear_http_client() {
  // A poisoned lock still owns the cached client; dropping it is safe.
  *HTTP_CLIENT.lock().unwrap_or_else(|error| error.into_inner()) = None;
}

/// Whether invalid certificates are accepted right now. Test-only, so the
/// switch has something observable to assert on.
#[cfg(test)]
pub(crate) fn ignore_tls_errors_enabled() -> bool {
  IGNORE_TLS_ERRORS.load(Ordering::Relaxed)
}

/// The purpose a root certificate must permit to validate a TLS server chain.
#[cfg(windows)]
const TLS_SERVER_AUTH_OID: &[u8] = b"1.3.6.1.5.5.7.3.1";

/// Windows keeps roots installed for every user (an internal CA pushed by an IT
/// agent, a TLS-inspecting proxy) in `LocalMachine\Root`, which
/// `rustls-native-certs` does not read: it only loads the current user's store.
/// Without them a certificate everyone else on the machine trusts stays unknown
/// to native requests.
///
/// The store is opened read-only. The system stores have to be opened that way
/// by an unprivileged process: a plain open requests write access and fails
/// with "Access is denied", which silently disables the whole path.
#[cfg(windows)]
fn windows_machine_root_certificates() -> Result<Vec<reqwest::Certificate>, String> {
  use winapi::um::wincrypt;

  let store_name: Vec<u16> = "ROOT\0".encode_utf16().collect();
  // SAFETY: `store_name` is NUL-terminated and outlives the call. The handle is
  // closed on every path below.
  let store = unsafe {
    wincrypt::CertOpenStore(
      wincrypt::CERT_STORE_PROV_SYSTEM_W,
      wincrypt::X509_ASN_ENCODING,
      0,
      wincrypt::CERT_STORE_READONLY_FLAG | wincrypt::CERT_SYSTEM_STORE_LOCAL_MACHINE,
      store_name.as_ptr().cast(),
    )
  };
  if store.is_null() {
    return Err(std::io::Error::last_os_error().to_string());
  }

  let mut certificates = Vec::new();
  let mut skipped = 0usize;
  // SAFETY: the enumeration hands ownership of the previous context to the next
  // call, so each context is only read during the iteration that received it.
  // The store handle stays open for the whole loop.
  unsafe {
    let mut context = std::ptr::null();
    loop {
      context = wincrypt::CertEnumCertificatesInStore(store, context);
      if context.is_null() {
        break;
      }
      if !usable_as_tls_root(context) {
        skipped += 1;
        continue;
      }
      let der = std::slice::from_raw_parts(
        (*context).pbCertEncoded,
        (*context).cbCertEncoded as usize,
      );
      match reqwest::Certificate::from_der(der) {
        Ok(certificate) => certificates.push(certificate),
        Err(_) => skipped += 1,
      }
    }
    wincrypt::CertCloseStore(store, 0);
  }

  log::debug!(
    "Read {} machine root certificate(s), skipped {skipped}",
    certificates.len()
  );
  Ok(certificates)
}

/// Mirrors what `rustls-native-certs` accepts from the current user's store, so
/// both stores contribute the same kinds of trust anchors instead of one of them
/// trusting more. Roots that cannot validate anything (expired, not valid yet)
/// or that are restricted to purposes other than TLS server authentication (for
/// example plain code signing) are skipped.
///
/// # Safety
/// `context` must be a certificate context owned by an open store enumeration.
#[cfg(windows)]
unsafe fn usable_as_tls_root(context: winapi::um::wincrypt::PCCERT_CONTEXT) -> bool {
  use winapi::shared::winerror;
  use winapi::um::wincrypt;

  if wincrypt::CertVerifyTimeValidity(std::ptr::null_mut(), (*context).pCertInfo) != 0 {
    return false;
  }

  let mut size = 0u32;
  if wincrypt::CertGetEnhancedKeyUsage(context, 0, std::ptr::null_mut(), &mut size) == 0 {
    return false;
  }
  if size == 0 {
    // Nothing to read: no enhanced key usage extension, so not restricted.
    return true;
  }

  // `CERT_ENHKEY_USAGE` holds a DWORD and a pointer, so the buffer has to be
  // pointer-aligned instead of merely the right number of bytes long.
  let mut buffer = vec![0u64; (size as usize).div_ceil(std::mem::size_of::<u64>())];
  let usage = buffer.as_mut_ptr() as *mut wincrypt::CERT_ENHKEY_USAGE;
  if wincrypt::CertGetEnhancedKeyUsage(context, 0, usage, &mut size) == 0 {
    return false;
  }
  let last_error = std::io::Error::last_os_error();

  if (*usage).cUsageIdentifier == 0 {
    // A missing extension is reported as CRYPT_E_NOT_FOUND and leaves the root
    // unrestricted, while an extension that allows no purpose at all succeeds.
    return last_error.raw_os_error() == Some(winerror::CRYPT_E_NOT_FOUND);
  }

  let identifiers = std::slice::from_raw_parts(
    (*usage).rgpszUsageIdentifier,
    (*usage).cUsageIdentifier as usize,
  );
  identifiers.iter().any(|identifier| {
    !identifier.is_null()
      && std::ffi::CStr::from_ptr(*identifier).to_bytes() == TLS_SERVER_AUTH_OID
  })
}

/// Builder for every native HTTP client. `include_machine_roots` exists so a
/// machine root rustls cannot parse can be dropped without losing the platform
/// store or the bundled Mozilla roots as well.
fn client_builder(include_machine_roots: bool) -> reqwest::ClientBuilder {
  #[allow(unused_mut)]
  let mut builder = reqwest::Client::builder();
  #[cfg(windows)]
  if include_machine_roots {
    match windows_machine_root_certificates() {
      Ok(certificates) => {
        for certificate in certificates {
          builder = builder.add_root_certificate(certificate);
        }
      }
      Err(error) => log::warn!("Could not read the machine certificate store: {error}"),
    }
  }
  #[cfg(not(windows))]
  let _ = include_machine_roots;
  if IGNORE_TLS_ERRORS.load(Ordering::Relaxed) {
    // Developer Tools escape hatch for servers whose certificate cannot be
    // installed in the system store.
    builder = builder.danger_accept_invalid_certs(true);
  }
  builder
}

/// Builder for native HTTP clients, so every request trusts the same
/// certificates as the rest of the app.
pub(crate) fn http_client_builder() -> reqwest::ClientBuilder {
  client_builder(true)
}

/// HTTP client shared by every native request.
///
/// Building a client loads the platform root certificate store
/// (`rustls-tls-native-roots`), which is a blocking syscall-heavy operation on
/// Windows and macOS. Downloads, image fetches and the playtime sync would
/// otherwise re-read it on every single request.
pub(crate) fn http_client() -> reqwest::Client {
  {
    let cached = HTTP_CLIENT.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(client) = cached.as_ref() {
      return client.clone();
    }
  }

  let client = build_http_client();
  *HTTP_CLIENT.lock().unwrap_or_else(|error| error.into_inner()) = Some(client.clone());
  client
}

fn build_http_client() -> reqwest::Client {
  match client_builder(true).build() {
    Ok(client) => client,
    Err(error) => {
      // A root rustls cannot parse fails the whole build. Drop the machine
      // roots first: they are the deliberate addition on top of the stores
      // reqwest loads itself.
      log::error!("Could not build the HTTP client with the machine roots: {error}");
      match client_builder(false).build() {
        Ok(client) => client,
        Err(error) => {
          // An unreadable native store can make building fail: keep the
          // bundled Mozilla roots in that case instead of taking the app down.
          log::error!("Falling back to bundled root certificates: {error}");
          reqwest::Client::builder()
            .tls_built_in_native_certs(false)
            .build()
            .unwrap_or_else(|fallback_error| {
              // Nothing left to degrade to: the TLS backend itself is broken.
              panic!("Could not build an HTTP client without native roots: {fallback_error}")
            })
        }
      }
    }
  }
}

/// `reqwest::Error`'s own message stops at "error sending request for url
/// (...)", hiding the actual reason: a certificate the store does not trust, a
/// refused connection, DNS. That reason is what a user needs to fix it, so the
/// source chain is appended.
pub(crate) fn reqwest_error_chain(error: &reqwest::Error) -> String {
  let mut message = error.to_string();
  let mut source = std::error::Error::source(error);
  for _ in 0..3 {
    let Some(cause) = source else {
      break;
    };
    let cause_message = cause.to_string();
    if !cause_message.is_empty() && !message.contains(&cause_message) {
      message.push_str(": ");
      message.push_str(&cause_message);
    }
    source = cause.source();
  }
  message
}

fn encode_base64(bytes: &[u8]) -> String {
  base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// Fetch a URL natively (no CORS). Used to download images pasted/dropped as
/// URLs that the browser cannot `fetch` cross-origin (e.g. img.itch.zone).
#[tauri::command]
pub(crate) async fn fetch_url_bytes(url: String) -> Result<FetchedBytes, String> {
  let client = http_client();
  let resp = client
    .get(&url)
    .header("Accept", "image/*,*/*;q=0.8")
    .send()
    .await
    .map_err(|e| format!("fetch_url_bytes request failed: {e}"))?;
  if !resp.status().is_success() {
    return Err(format!("fetch_url_bytes HTTP {}", resp.status()));
  }
  let content_type = resp
    .headers()
    .get(reqwest::header::CONTENT_TYPE)
    .and_then(|v| v.to_str().ok())
    .unwrap_or("application/octet-stream")
    .to_string();
  let bytes = resp
    .bytes()
    .await
    .map_err(|e| format!("fetch_url_bytes read failed: {e}"))?
    .to_vec();
  Ok(FetchedBytes {
    bytes_base64: encode_base64(&bytes),
    content_type,
  })
}

/// Read a file's raw bytes by absolute path. Bypasses plugin-fs scope so we
/// can read temp files handed to us by Tauri's native drag-drop handling.
///
/// Returns Base64: the previous `Vec<u8>` was serialised as a JSON array of
/// numbers, which made a multi-MB image a multi-million-entry array on the
/// renderer's main thread.
#[tauri::command]
pub(crate) async fn fs_read_binary_file(path: String) -> Result<String, String> {
  let bytes = std::fs::read(&path)
    .map_err(|e| format!("fs_read_binary_file failed for '{}': {}", path, e))?;
  Ok(encode_base64(&bytes))
}

#[cfg(test)]
mod tests {
  #[test]
  fn http_client_builds() {
    assert!(super::http_client_builder().build().is_ok());
  }

  /// The Developer Tools override installs a custom certificate verifier, and
  /// the client still has to build with (and without) it.
  #[test]
  fn ignore_tls_errors_switch_is_runtime_toggleable() {
    super::set_ignore_tls_errors(true);
    assert!(super::ignore_tls_errors_enabled());
    assert!(super::http_client_builder().build().is_ok());

    super::set_ignore_tls_errors(false);
    assert!(!super::ignore_tls_errors_enabled());
    assert!(super::http_client_builder().build().is_ok());
  }
}

#[cfg(all(test, windows))]
mod windows_tests {
  /// The app runs unprivileged, so the machine store has to be readable from a
  /// process without administrator rights. Opening it for writing is not.
  #[test]
  fn machine_root_certificates_are_readable() {
    let certificates = super::windows_machine_root_certificates()
      .expect("the machine root store has to be readable without elevation");

    // Opening the store but filtering every certificate out would silence this
    // path just as effectively as the access failure it used to hit.
    assert!(
      !certificates.is_empty(),
      "the machine root store returned no usable certificate"
    );
  }
}
