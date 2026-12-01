/**
 * HTTP primitives shared by every GameVault+ endpoint.
 */

import crypto from "node:crypto";

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
};

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function timingSafeEqualText(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const leftHash = crypto.createHash("sha256").update(left).digest();
  const rightHash = crypto.createHash("sha256").update(right).digest();
  return crypto.timingSafeEqual(leftHash, rightHash);
}

export function parseCookies(header) {
  const cookies = Object.create(null);
  if (typeof header !== "string" || header.length === 0) return cookies;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    if (!name) continue;
    const value = part.slice(index + 1).trim();
    cookies[name] = value;
  }
  return cookies;
}

export function serializeCookie(
  name,
  value,
  { maxAge, path = "/", httpOnly = true, secure = true, sameSite = "Lax" } = {},
) {
  const parts = [`${name}=${value}`, `Path=${path}`];
  if (typeof maxAge === "number") {
    parts.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`);
  }
  if (httpOnly) parts.push("HttpOnly");
  if (secure) parts.push("Secure");
  if (sameSite) parts.push(`SameSite=${sameSite}`);
  return parts.join("; ");
}

export function clearCookie(
  name,
  { path = "/", secure = true, sameSite = "Lax" } = {},
) {
  return serializeCookie(name, "", { maxAge: 0, path, secure, sameSite });
}

export function appendSetCookie(res, cookies) {
  if (!cookies || cookies.length === 0) return;
  res.setHeader("Set-Cookie", cookies);
}

export function sendJson(res, status, body) {
  res.writeHead(status, JSON_HEADERS);
  res.end(JSON.stringify(body));
}

export function sendText(res, status, text) {
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(text);
}

export function sendHtml(res, status, html, nonce) {
  const csp = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}'`,
    "img-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": csp,
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  res.end(html);
}

export function redirect(res, location, cookies = []) {
  appendSetCookie(res, cookies);
  res.writeHead(302, {
    Location: location,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  res.end();
}

export function requestUrl(req) {
  return new URL(req.url || "/", "http://gamevault-plus.invalid");
}

export function pathnameOf(req) {
  return requestUrl(req).pathname;
}

export function originOf(req) {
  const origin = req.headers.origin;
  return typeof origin === "string" ? origin : "";
}

/** POST endpoints require an exact Origin match plus the custom header. */
export function isTrustedOrigin(req, config) {
  const origin = originOf(req);
  return Boolean(origin) && config.allowedOrigins.has(origin);
}

export function hasCsrfHeader(req) {
  return req.headers["x-gv-plus"] === "1";
}

/** Rejects oversized POST bodies; these endpoints never need a payload. */
export function requestBodyTooLarge(req, limit = 1024) {
  const length = Number(req.headers["content-length"] || 0);
  return Number.isFinite(length) && length > limit;
}

export function drainRequest(req) {
  req.resume();
}

export function methodNotAllowed(res, allowed) {
  res.setHeader("Allow", allowed.join(", "));
  sendJson(res, 405, { error: "method_not_allowed" });
}

export function notFound(res) {
  sendJson(res, 404, { error: "not_found" });
}

export function serverError(res) {
  sendJson(res, 500, { error: "server_error" });
}
