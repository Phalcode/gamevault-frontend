/**
 * GameVault+ API client.
 *
 * Same-origin only. The browser never sees a token; it sends an opaque
 * HttpOnly session cookie automatically and parses a token-free state object.
 */

import { PLUS_API_BASE } from "./config";
import type { PlusLogoutResponse, PlusState } from "./types";

export class PlusUnavailableError extends Error {
  constructor() {
    super("GameVault+ is not available on this deployment");
    this.name = "PlusUnavailableError";
  }
}

export class PlusNetworkError extends Error {
  constructor() {
    super("Could not reach the GameVault+ service");
    this.name = "PlusNetworkError";
  }
}

export class PlusApiError extends Error {
  status: number;
  code: string | null;
  retryAfterMs: number | null;

  constructor(
    status: number,
    code: string | null,
    retryAfterMs: number | null = null,
  ) {
    super(code ?? `GameVault+ request failed (${status})`);
    this.name = "PlusApiError";
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

export function isPlusState(value: unknown): value is PlusState {
  if (!isRecord(value)) return false;
  const links = value.links;
  return (
    typeof value.available === "boolean" &&
    isStringOrNull(value.unavailableReason) &&
    (value.environment === "production" || value.environment === "test") &&
    typeof value.linked === "boolean" &&
    isStringOrNull(value.displayName) &&
    typeof value.entitled === "boolean" &&
    isStringOrNull(value.currentPeriodStart) &&
    isStringOrNull(value.currentPeriodEnd) &&
    typeof value.stale === "boolean" &&
    isStringOrNull(value.lastCheckedAt) &&
    isStringOrNull(value.error) &&
    isRecord(links) &&
    typeof links.account === "string" &&
    typeof links.checkout === "string" &&
    typeof links.checkoutWithPaywall === "string" &&
    typeof links.learnMore === "string"
  );
}

function requestSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(15_000);
  if (!signal) return timeout;
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([signal, timeout]);
  }
  return signal;
}

async function readJsonResponse(
  path: string,
  init: RequestInit = {},
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${PLUS_API_BASE}${path}`, {
      ...init,
      credentials: "same-origin",
      cache: "no-store",
      signal: requestSignal(init.signal ?? undefined),
      headers: {
        Accept: "application/json",
        ...(init.headers ?? {}),
      },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError")
      throw error;
    throw new PlusNetworkError();
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    // A static deployment without the BFF answers with the SPA fallback or a
    // proxy error page. Treat anything non-JSON as "not available here".
    throw new PlusUnavailableError();
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    throw new PlusUnavailableError();
  }

  if (!response.ok) {
    const record = isRecord(data) ? data : {};
    throw new PlusApiError(
      response.status,
      typeof record.error === "string" ? record.error : null,
      typeof record.retryAfterMs === "number" ? record.retryAfterMs : null,
    );
  }

  return data;
}

async function readStateResponse(
  path: string,
  init: RequestInit = {},
): Promise<PlusState> {
  const data = await readJsonResponse(path, init);
  if (!isPlusState(data)) throw new PlusUnavailableError();
  return data;
}

export function fetchPlusState(signal?: AbortSignal): Promise<PlusState> {
  return readStateResponse("/session", { method: "GET", signal });
}

function postState(path: string): Promise<PlusState> {
  return readStateResponse(path, {
    method: "POST",
    headers: { "X-GV-Plus": "1" },
  });
}

export function recheckPlusState(): Promise<PlusState> {
  return postState("/recheck");
}

export async function logoutPlus(): Promise<PlusLogoutResponse> {
  const data = await readJsonResponse("/logout", {
    method: "POST",
    headers: { "X-GV-Plus": "1" },
  });
  if (
    !isRecord(data) ||
    !isPlusState(data.state) ||
    !(data.logoutUrl === null || typeof data.logoutUrl === "string")
  ) {
    throw new PlusUnavailableError();
  }
  return { state: data.state, logoutUrl: data.logoutUrl };
}
