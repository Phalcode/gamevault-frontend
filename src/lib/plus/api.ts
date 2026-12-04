/**
 * GameVault+ API client.
 *
 * The browser talks to the same-origin BFF and never sees a token: it sends an
 * opaque HttpOnly session cookie automatically and parses a token-free state
 * object. The desktop app cannot use that cookie, so there the request runs
 * through the native client (see `./desktop`) which keeps the session itself.
 */

import { isTauriDesktop } from "@/utils/tauri";
import { PLUS_API_BASE } from "./config";
import { requestPlus } from "./desktop";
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

/** Routes the UI needs. The native client only accepts these. */
type PlusPath = "/session" | "/recheck" | "/logout";
type PlusMethod = "GET" | "POST";

export interface PlusRequestOptions {
  signal?: AbortSignal;
  /** GameVault server base URL. Only used by the desktop client. */
  serverUrl?: string;
}

interface RawPlusResponse {
  status: number;
  contentType: string;
  body: string;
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

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

async function browserRequest(
  path: PlusPath,
  method: PlusMethod,
  options: PlusRequestOptions,
): Promise<RawPlusResponse> {
  let response: Response;
  try {
    response = await fetch(`${PLUS_API_BASE}${path}`, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      signal: requestSignal(options.signal),
      headers: {
        Accept: "application/json",
        ...(method === "POST" ? { "X-GV-Plus": "1" } : {}),
      },
    });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new PlusNetworkError();
  }

  try {
    return {
      status: response.status,
      contentType: response.headers.get("content-type") ?? "",
      body: await response.text(),
    };
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new PlusNetworkError();
  }
}

async function desktopRequest(
  path: PlusPath,
  method: PlusMethod,
  options: PlusRequestOptions,
): Promise<RawPlusResponse> {
  if (options.signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  if (!options.serverUrl) throw new PlusUnavailableError();
  try {
    return await requestPlus(options.serverUrl, method, path);
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new PlusNetworkError();
  }
}

/**
 * A static deployment without the BFF answers with the SPA fallback or a proxy
 * error page. Anything non-JSON means "not available here".
 */
async function readJsonResponse(
  path: PlusPath,
  method: PlusMethod,
  options: PlusRequestOptions = {},
): Promise<unknown> {
  const response = isTauriDesktop()
    ? await desktopRequest(path, method, options)
    : await browserRequest(path, method, options);

  if (!response.contentType.includes("application/json")) {
    throw new PlusUnavailableError();
  }

  let data: unknown;
  try {
    data = JSON.parse(response.body);
  } catch {
    throw new PlusUnavailableError();
  }

  if (response.status < 200 || response.status >= 300) {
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
  path: PlusPath,
  method: PlusMethod,
  options: PlusRequestOptions,
): Promise<PlusState> {
  const data = await readJsonResponse(path, method, options);
  if (!isPlusState(data)) throw new PlusUnavailableError();
  return data;
}

export function fetchPlusState(
  options: PlusRequestOptions = {},
): Promise<PlusState> {
  return readStateResponse("/session", "GET", options);
}

export function recheckPlusState(
  options: PlusRequestOptions = {},
): Promise<PlusState> {
  return readStateResponse("/recheck", "POST", options);
}

export async function logoutPlus(
  options: PlusRequestOptions = {},
): Promise<PlusLogoutResponse> {
  const data = await readJsonResponse("/logout", "POST", options);
  if (
    !isRecord(data) ||
    !isPlusState(data.state) ||
    !(data.logoutUrl === null || typeof data.logoutUrl === "string")
  ) {
    throw new PlusUnavailableError();
  }
  return { state: data.state, logoutUrl: data.logoutUrl };
}
