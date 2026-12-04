/**
 * Bridge to the native GameVault+ client in the desktop app.
 *
 * The GameVault+ licence lives in an HttpOnly cookie on the GameVault server.
 * A desktop webview runs on its own origin (`tauri://localhost`), so it can
 * neither send nor read that cookie, and the server rejects state-changing
 * requests that come from a foreign origin. The Rust side therefore performs
 * the `/api/plus` requests, keeps the session and replays the Phalcode sign-in
 * handoff; the UI only ever receives the token-free state.
 */

export interface PlusDesktopResponse {
  status: number;
  contentType: string;
  body: string;
}

export interface PlusDesktopLogin {
  status: "success" | "cancelled" | "timeout" | "error";
  reason: string | null;
}

async function invokeCommand<T>(
  command: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

/** Calls one same-origin GameVault+ route through the native client. */
export function requestPlus(
  serverUrl: string,
  method: "GET" | "POST",
  path: string,
): Promise<PlusDesktopResponse> {
  return invokeCommand<PlusDesktopResponse>("plus_request", {
    serverUrl,
    method,
    path,
  });
}

/** Opens the Phalcode sign-in window and stores the licence on success. */
export function loginPlus(serverUrl: string): Promise<PlusDesktopLogin> {
  return invokeCommand<PlusDesktopLogin>("plus_login", { serverUrl });
}

/**
 * Follows the Phalcode end-session redirect in a hidden window.
 *
 * The sign-in ran in this app's webview profile, so the single sign-on cookie
 * that has to be ended lives there, not in the native request jar.
 */
export function endPlusSession(serverUrl: string, url: string): Promise<void> {
  return invokeCommand<void>("plus_end_session", { serverUrl, url });
}
