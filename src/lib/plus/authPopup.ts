/**
 * PayPal-style sign-in window.
 *
 * The popup starts the server-side OAuth flow. It returns through a small
 * same-origin page that posts a token-free result back and closes. The message
 * is advisory: the HttpOnly session cookie is authoritative, so a missed
 * message or a severed opener is recovered by polling `/session`.
 */

import { fetchPlusState } from "./api";
import { PLUS_AUTH_START_URL } from "./config";
import type { PlusState } from "./types";

export type PlusPopupResult =
  | { status: "success" }
  | { status: "cancelled" }
  | { status: "blocked" }
  | { status: "error"; reason: string | null }
  | { status: "timeout" };

interface AuthMessage {
  type: "gamevault:plus:auth";
  version: 1;
  ok: boolean;
  reason?: string;
}

interface OpenOptions {
  url?: string;
  pollMs?: number;
  timeoutMs?: number;
  sessionCheck?: () => Promise<PlusState>;
}

const POPUP_NAME = "gamevault-plus-login";
const POPUP_WIDTH = 520;
const POPUP_HEIGHT = 720;
const POLL_MS = 2_000;
const TIMEOUT_MS = 10 * 60 * 1000;

function isAuthMessage(value: unknown): value is AuthMessage {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record.type === "gamevault:plus:auth" &&
    record.version === 1 &&
    typeof record.ok === "boolean"
  );
}

function popupFeatures(): string {
  const screenWidth = window.screen?.width ?? POPUP_WIDTH;
  const left = Math.max(
    0,
    Math.round((screenWidth - POPUP_WIDTH) / 2) + (window.screenX || 0),
  );
  const top = Math.max(
    0,
    Math.round((window.screen?.height ?? 800) / 8) + (window.screenY || 0),
  );
  return `popup=yes,width=${POPUP_WIDTH},height=${POPUP_HEIGHT},left=${left},top=${top}`;
}

export function openPlusLoginPopup({
  url = PLUS_AUTH_START_URL,
  pollMs = POLL_MS,
  timeoutMs = TIMEOUT_MS,
  sessionCheck = () => fetchPlusState(),
}: OpenOptions = {}): Promise<PlusPopupResult> {
  let popup: Window | null = null;
  try {
    popup = window.open(url, POPUP_NAME, popupFeatures());
  } catch {
    return Promise.resolve({ status: "blocked" });
  }
  if (!popup) return Promise.resolve({ status: "blocked" });

  return new Promise<PlusPopupResult>((resolve) => {
    let settled = false;
    let pollInFlight = false;
    let interval: ReturnType<typeof setInterval> | null = null;
    let timeout: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      if (interval !== null) clearInterval(interval);
      if (timeout !== null) clearTimeout(timeout);
    };

    const settle = (result: PlusPopupResult, closePopup: boolean) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (closePopup) {
        try {
          popup?.close();
        } catch {
          /* the window may already be gone */
        }
      }
      resolve(result);
    };

    const checkLinked = async (): Promise<boolean> => {
      try {
        const state = await sessionCheck();
        return Boolean(state.linked);
      } catch {
        return false;
      }
    };

    function onMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return;
      if (event.source !== popup) return;
      if (!isAuthMessage(event.data)) return;
      if (event.data.ok) {
        settle({ status: "success" }, true);
        return;
      }
      if (event.data.reason === "cancelled") {
        settle({ status: "cancelled" }, false);
        return;
      }
      settle(
        {
          status: "error",
          reason:
            typeof event.data.reason === "string" ? event.data.reason : null,
        },
        false,
      );
    }

    const poll = async () => {
      if (settled || pollInFlight) return;
      pollInFlight = true;
      try {
        if (await checkLinked()) {
          settle({ status: "success" }, true);
          return;
        }
        let closed = false;
        try {
          closed = popup.closed;
        } catch {
          closed = true;
        }
        if (closed) settle({ status: "cancelled" }, false);
      } finally {
        pollInFlight = false;
      }
    };

    window.addEventListener("message", onMessage);
    interval = setInterval(() => void poll(), pollMs);
    timeout = setTimeout(() => {
      settle({ status: "timeout" }, true);
    }, timeoutMs);

    try {
      popup.focus();
    } catch {
      /* focusing is best effort */
    }
  });
}
