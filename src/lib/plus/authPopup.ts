/**
 * PayPal-style sign-in window.
 *
 * The popup starts the server-side OAuth flow. It returns through a small
 * same-origin page that broadcasts a token-free result and closes. The message
 * is advisory: the HttpOnly session cookie is authoritative, so a missed
 * message or a severed opener is recovered by polling `/session`.
 */

import { fetchPlusState } from "./api";
import { plusAuthStartUrl } from "./config";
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
  closedGraceMs?: number;
  sessionCheck?: () => Promise<PlusState>;
}

const POPUP_NAME = "gamevault-plus-login";
const POPUP_WIDTH = 520;
const POPUP_HEIGHT = 720;
const POLL_MS = 2_000;
const TIMEOUT_MS = 10 * 60 * 1000;
const CLOSED_GRACE_MS = 60_000;
const AUTH_CHANNEL = "gamevault-plus-auth";
const AUTH_STORAGE_KEY = "gamevault-plus-auth";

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
  url = plusAuthStartUrl({ popup: true }),
  pollMs = POLL_MS,
  timeoutMs = TIMEOUT_MS,
  closedGraceMs = CLOSED_GRACE_MS,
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
    let closedSince: number | null = null;
    let interval: ReturnType<typeof setInterval> | null = null;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    let channel: BroadcastChannel | null = null;

    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("storage", onStorage);
      try {
        channel?.close();
      } catch {
        /* already closed */
      }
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

    const handleResult = (data: unknown) => {
      if (!isAuthMessage(data)) return;
      if (data.ok) {
        settle({ status: "success" }, true);
        return;
      }
      if (data.reason === "cancelled") {
        settle({ status: "cancelled" }, false);
        return;
      }
      settle(
        {
          status: "error",
          reason: typeof data.reason === "string" ? data.reason : null,
        },
        false,
      );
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
      handleResult(event.data);
    }

    function onStorage(event: StorageEvent) {
      if (event.key !== AUTH_STORAGE_KEY || !event.newValue) return;
      try {
        const payload = JSON.parse(event.newValue) as Record<string, unknown>;
        if (typeof payload.at !== "number" || Date.now() - payload.at > 60_000) {
          return;
        }
        handleResult(payload);
      } catch {
        /* ignore unrelated storage values */
      }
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
          // Cross-origin/COOP can make this property inaccessible while the
          // login is still running. Never treat that as a closed window.
          return;
        }
        if (!closed) {
          closedSince = null;
          return;
        }
        if (closedSince === null) closedSince = Date.now();
        if (Date.now() - closedSince >= closedGraceMs) {
          settle({ status: "cancelled" }, false);
        }
      } finally {
        pollInFlight = false;
      }
    };

    window.addEventListener("message", onMessage);
    window.addEventListener("storage", onStorage);
    try {
      if (typeof window.BroadcastChannel === "function") {
        channel = new window.BroadcastChannel(AUTH_CHANNEL);
        channel.addEventListener("message", (event) =>
          handleResult(event.data),
        );
      }
    } catch {
      channel = null;
    }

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
