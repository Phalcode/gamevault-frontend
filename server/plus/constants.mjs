/**
 * Shared constants for the GameVault+ web service.
 *
 * Everything the browser receives is either a short-lived opaque cookie or a
 * JSON state object. No token ever appears in a cookie, URL or response body.
 */

export const API_PREFIX = "/api/plus";
export const AUTH_PREFIX = "/api/plus/auth";
export const CALLBACK_PATH = "/api/plus/auth/callback";

export const SESSION_COOKIE = "gv_plus_sid";
export const TX_COOKIE = "gv_plus_tx";
export const IDP_COOKIE = "gv_plus_idp";

export const SESSION_COOKIE_PATH = API_PREFIX;
export const AUTH_COOKIE_PATH = AUTH_PREFIX;

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const TX_TTL_MS = 10 * 60 * 1000;
export const IDP_COOKIE_TTL_SECONDS = 365 * 24 * 60 * 60;

export const SNAPSHOT_TTL_MS = 60 * 1000;
export const RECHECK_COOLDOWN_MS = 5 * 1000;

/**
 * Identity providers the reference client accepts as a `kc_idp_hint`. The
 * value stored in the hint cookie is validated against this set before it is
 * ever added to an authorization request.
 */
export const ALLOWED_PROVIDERS = new Set([
  "phalcode",
  "microsoft",
  "google",
  "discord",
  "github",
]);
