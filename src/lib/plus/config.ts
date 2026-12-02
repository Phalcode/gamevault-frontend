/**
 * Public GameVault+ configuration.
 *
 * Tokens, the client secret and every OAuth endpoint live in the server-side
 * service. The browser only knows the same-origin API path and public links.
 */

import type { PlusLinks, PlusState } from "./types";

export const PLUS_API_BASE = "/api/plus";
export const PLUS_AUTH_START_URL = `${PLUS_API_BASE}/auth/start`;
export const PLUS_PAGE_PATH = "/gamevault-plus";

/**
 * The GameVault backend needs the browser's origin to return the popup to the
 * right place. It validates the value against the request host, so passing it
 * is not an open redirect. Popup mode tells the handoff page to close itself
 * instead of navigating the popup to the app.
 */
export function plusAuthStartUrl(
  options: { popup?: boolean } = {},
): string {
  if (typeof window === "undefined") return PLUS_AUTH_START_URL;
  const params = new URLSearchParams({ origin: window.location.origin });
  if (options.popup) params.set("popup", "1");
  return `${PLUS_AUTH_START_URL}?${params.toString()}`;
}

export const PLUS_LEARN_MORE_URL =
  "https://gamevau.lt/docs/gamevault-plus/introduction";
export const PLUS_DESKTOP_DOCS_URL =
  "https://gamevau.lt/docs/gamevault-plus/introduction";

/** Shown while the BFF is unreachable, and as a fallback for unavailable mode. */
export const FALLBACK_PLUS_LINKS: PlusLinks = {
  account: "https://phalco.de/account",
  checkout: "https://phalco.de/products/gamevault-plus/checkout",
  checkoutWithPaywall:
    "https://phalco.de/products/gamevault-plus/checkout?hit_paywall=true",
  learnMore: PLUS_LEARN_MORE_URL,
};

export const UNAVAILABLE_PLUS_STATE: PlusState = {
  available: false,
  unavailableReason: "unsupported_deployment",
  environment: "production",
  linked: false,
  displayName: null,
  entitled: false,
  currentPeriodStart: null,
  currentPeriodEnd: null,
  stale: false,
  lastCheckedAt: null,
  error: null,
  links: FALLBACK_PLUS_LINKS,
};

const EXTERNAL_PLUS_URL = "https://gamevau.lt/gamevault-plus";

/**
 * The desktop build keeps the existing external GameVault+ link. Only the web
 * build gets the in-app tab, because the BFF runs on the web app origin.
 */
export function getGameVaultPlusNav(isTauri: boolean): {
  href: string;
  external: boolean;
} {
  if (isTauri) return { href: EXTERNAL_PLUS_URL, external: true };
  return { href: PLUS_PAGE_PATH, external: false };
}

const ERROR_COPY: Record<string, string> = {
  session_expired:
    "Your cached GameVault+ license is still active. Sign in again to refresh it.",
  offline:
    "You're offline. Showing your last known GameVault+ subscription.",
  subscription_unavailable:
    "Couldn't reach Phalcode just now. Showing your last known subscription.",
  login_failed: "Sign-in didn't complete. Please try again.",
  origin_rejected: "This server address was rejected. Please try again.",
  rate_limited: "You just rechecked. Try again in a moment.",
  unavailable: "GameVault+ isn't available on this server right now.",
};

export function plusErrorCopy(error: string | null | undefined): string | null {
  if (!error) return null;
  return ERROR_COPY[error] ?? "Something went wrong. Please try again.";
}

export function isActiveSubscription(state: PlusState | null): boolean {
  return Boolean(state?.available && state.linked && state.entitled);
}
