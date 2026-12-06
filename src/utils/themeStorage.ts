import {
  emptyThemeState,
  sanitizeThemeState,
  type ThemeStateV1,
} from "@/lib/themeSchema";
import { isTauriApp } from "@/utils/tauri";

const LOCAL_STORAGE_KEY = "gv_theme_state";
const MAX_STATE_BYTES = 256 * 1024;
const NATIVE_TIMEOUT_MS = 1500;

function readLocal(): ThemeStateV1 {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return emptyThemeState();
    return sanitizeThemeState(JSON.parse(raw));
  } catch {
    return emptyThemeState();
  }
}

function writeLocal(state: ThemeStateV1): boolean {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    // Storage unavailable or full; the native copy still works on desktop.
    return false;
  }
}

function withTimeout<T>(promise: Promise<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(
      () => resolve(undefined),
      NATIVE_TIMEOUT_MS,
    );
    promise
      .then((value) => {
        window.clearTimeout(timer);
        resolve(value);
      })
      .catch(() => {
        window.clearTimeout(timer);
        resolve(undefined);
      });
  });
}

/**
 * Loads the theme state before the first render.
 *
 * The native settings file is the source of truth on desktop because the
 * installer clears webview storage on updates. Web and fallback paths use the
 * localStorage mirror.
 */
export async function loadThemeState(): Promise<ThemeStateV1> {
  if (isTauriApp()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const native = await withTimeout(invoke<unknown>("get_theme_state"));
      if (
        native !== undefined &&
        native !== null &&
        typeof native === "object" &&
        (native as { version?: unknown }).version === 1 &&
        Array.isArray((native as { themes?: unknown }).themes)
      ) {
        const state = sanitizeThemeState(native);
        writeLocal(state);
        return state;
      }
    } catch {
      // An older build or unreadable settings file: use the local mirror.
    }
  }
  return readLocal();
}

/**
 * Persists the state locally and in the native settings file.
 *
 * The local mirror is written first so a native write failure still leaves the
 * theme working for the current session and the next web load.
 */
export async function saveThemeState(state: ThemeStateV1): Promise<void> {
  const sanitized = sanitizeThemeState(state);
  const serialized = JSON.stringify(sanitized);
  if (new TextEncoder().encode(serialized).length > MAX_STATE_BYTES) {
    throw new Error("The saved theme collection is too large.");
  }
  const localOk = writeLocal(sanitized);
  if (isTauriApp()) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("set_theme_state", { state: sanitized });
  } else if (!localOk) {
    throw new Error("The theme could not be saved in this browser.");
  }
}
