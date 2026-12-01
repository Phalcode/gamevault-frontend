// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import http from "node:http";
import { createPlusApp } from "../app.mjs";
import { ConfigError, readConfig } from "./config.mjs";
import { silentLogger } from "./log.mjs";
import { startFakeIdp } from "../testing/fake-idp.mjs";
import { normalizeEntitlements } from "./entitlements.mjs";
import {
  clearCookie,
  parseCookies,
  serializeCookie,
  timingSafeEqualText,
} from "./http.mjs";
import { createOidcClient } from "./oauth.mjs";
import { SESSION_COOKIE, TX_COOKIE, IDP_COOKIE } from "./constants.mjs";

const PUBLIC_ORIGIN = "http://localhost:5173";

function createJar() {
  const values = new Map();
  return {
    update(setCookies) {
      for (const header of setCookies) {
        const first = header.split(";")[0];
        const index = first.indexOf("=");
        const name = first.slice(0, index);
        const value = first.slice(index + 1);
        if (/max-age=0/i.test(header) || value === "") values.delete(name);
        else values.set(name, value);
      }
    },
    header() {
      return [...values.entries()]
        .map(([name, value]) => `${name}=${value}`)
        .join("; ");
    },
    get(name) {
      return values.get(name);
    },
    has(name) {
      return values.has(name);
    },
  };
}

function baseEnv(idp) {
  return {
    GV_PLUS_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
    GV_PLUS_REDIRECT_URI: `${PUBLIC_ORIGIN}/api/plus/auth/callback`,
    GV_PLUS_CLIENT_ID: idp.clientId,
    GV_PLUS_CLIENT_SECRET: idp.clientSecret,
    GV_PLUS_ISSUER: idp.issuer,
    GV_PLUS_SUBSCRIPTION_URL: idp.subscriptionUrl,
    GV_PLUS_ENV: "test",
    GV_PLUS_COOKIE_SECURE: "false",
    GV_PLUS_LOG_LEVEL: "silent",
  };
}

async function createEnv({ fakeOptions = {}, envOverrides = {} } = {}) {
  const idp = await startFakeIdp(fakeOptions);
  const config = readConfig({ ...baseEnv(idp), ...envOverrides });
  const app = createPlusApp({ config, logger: silentLogger });
  const server = http.createServer((req, res) => {
    void app.handleRequest(req, res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}`;
  return {
    idp,
    config,
    app,
    base,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await idp.close();
    },
  };
}

async function request(base, path, { method = "GET", jar, headers = {} } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(jar ? { Cookie: jar.header() } : {}),
      ...headers,
    },
    redirect: "manual",
  });
  const setCookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [];
  jar?.update(setCookies);
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Plain-text error response; callers assert on the status instead.
  }
  return { response, setCookies, text, json };
}

function csrfHeaders(extra = {}) {
  return {
    Origin: PUBLIC_ORIGIN,
    "X-GV-Plus": "1",
    ...extra,
  };
}

async function beginLogin(env, jar = createJar()) {
  const start = await request(env.base, "/api/plus/auth/start", { jar });
  expect(start.response.status).toBe(302);
  const authorizeUrl = start.response.headers.get("location");
  expect(authorizeUrl).toBeTruthy();

  const authorize = await fetch(authorizeUrl, { redirect: "manual" });
  expect(authorize.status).toBe(302);
  const callbackUrl = new URL(authorize.headers.get("location"));
  return {
    jar,
    start,
    authorizeUrl,
    callbackUrl,
    state: new URL(authorizeUrl).searchParams.get("state"),
  };
}

async function finishLogin(env, login) {
  const callback = await request(
    env.base,
    `${login.callbackUrl.pathname}${login.callbackUrl.search}`,
    { jar: login.jar },
  );
  return callback;
}

async function loginFully(env) {
  const login = await beginLogin(env);
  const callback = await finishLogin(env, login);
  expect(callback.response.status).toBe(200);
  const state = await request(env.base, "/api/plus/session", {
    jar: login.jar,
  });
  expect(state.response.status).toBe(200);
  return { ...login, callback, state };
}

let current = null;

async function setup(options) {
  if (current) await current.close();
  current = await createEnv(options);
  return current;
}

afterEach(async () => {
  if (current) {
    await current.close();
    current = null;
  }
});

describe("config", () => {
  it("runs in unavailable mode without client settings", () => {
    const config = readConfig({});
    expect(config.configured).toBe(false);
    expect(config.port).toBe(3001);
    expect(config.links.checkoutWithPaywall).toContain("hit_paywall=true");
  });

  it("rejects partially configured clients", () => {
    expect(() => readConfig({ GV_PLUS_CLIENT_ID: "gamevault-web" })).toThrow(
      ConfigError,
    );
  });

  it("allows a public client with no secret", async () => {
    const idp = await startFakeIdp();
    try {
      const config = readConfig({
        ...baseEnv(idp),
        GV_PLUS_CLIENT_SECRET: "",
        GV_PLUS_PUBLIC_CLIENT: "true",
      });
      expect(config.configured).toBe(true);
      expect(config.publicClient).toBe(true);
      expect(config.clientSecret).toBe("");
    } finally {
      await idp.close();
    }
  });

  it("rejects insecure production cookie settings", async () => {
    const idp = await startFakeIdp();
    try {
      expect(() =>
        readConfig({
          ...baseEnv(idp),
          GV_PLUS_ENV: "production",
          GV_PLUS_COOKIE_SECURE: "false",
        }),
      ).toThrow(ConfigError);
      expect(() =>
        readConfig({
          ...baseEnv(idp),
          GV_PLUS_ENV: "production",
          GV_PLUS_PUBLIC_ORIGIN: "http://example.com",
          GV_PLUS_REDIRECT_URI: "http://example.com/api/plus/auth/callback",
        }),
      ).toThrow(ConfigError);
    } finally {
      await idp.close();
    }
  });

  it("rejects a redirect URI on another path", async () => {
    const idp = await startFakeIdp();
    try {
      expect(() =>
        readConfig({
          ...baseEnv(idp),
          GV_PLUS_REDIRECT_URI: `${PUBLIC_ORIGIN}/callback`,
        }),
      ).toThrow(ConfigError);
    } finally {
      await idp.close();
    }
  });
});

describe("cookie helpers", () => {
  it("writes HttpOnly session cookies with the expected flags", () => {
    const cookie = serializeCookie(SESSION_COOKIE, "abc", {
      maxAge: 60,
      path: "/api/plus",
      secure: true,
      sameSite: "Strict",
    });
    expect(cookie).toContain(`${SESSION_COOKIE}=abc`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain("Path=/api/plus");
    expect(cookie).not.toContain("Domain=");
    expect(clearCookie(TX_COOKIE, { path: "/api/plus/auth" })).toContain(
      "Max-Age=0",
    );
  });

  it("parses and compares values", () => {
    const cookies = parseCookies("a=1; b=two; empty=");
    expect(cookies.a).toBe("1");
    expect(cookies.b).toBe("two");
    expect(timingSafeEqualText("same", "same")).toBe(true);
    expect(timingSafeEqualText("same", "different")).toBe(false);
  });
});

describe("entitlements", () => {
  const now = Date.parse("2026-06-01T00:00:00.000Z");

  it("treats an empty list as linked but not entitled", () => {
    expect(normalizeEntitlements([], now)).toEqual({
      entitled: false,
      currentPeriodStart: null,
      currentPeriodEnd: null,
    });
  });

  it("uses the first record and the UTC date rule", () => {
    const active = normalizeEntitlements(
      [
        {
          current_period_start: "2026-05-01T00:00:00.000Z",
          current_period_end: "2026-07-01T00:00:00.000Z",
          status: "active",
        },
        { current_period_end: "2030-01-01T00:00:00.000Z" },
      ],
      now,
    );
    expect(active.entitled).toBe(true);
    expect(active.currentPeriodEnd).toBe("2026-07-01T00:00:00.000Z");

    const expired = normalizeEntitlements(
      [{ current_period_end: "2026-05-01T00:00:00.000Z" }],
      now,
    );
    expect(expired.entitled).toBe(false);
  });

  it("normalizes invalid dates to null", () => {
    const record = normalizeEntitlements(
      [{ current_period_start: "not-a-date", current_period_end: null }],
      now,
    );
    expect(record.currentPeriodStart).toBeNull();
    expect(record.currentPeriodEnd).toBeNull();
    expect(record.entitled).toBe(false);
  });

  it("rejects non-array payloads", () => {
    expect(() => normalizeEntitlements({}, now)).toThrow();
  });
});

describe("OAuth callback", () => {
  it("links an entitled account and keeps tokens out of the browser", async () => {
    const env = await setup();
    const login = await beginLogin(env);

    const txCookie = login.start.setCookies.find((cookie) =>
      cookie.startsWith(`${TX_COOKIE}=`),
    );
    expect(txCookie).toContain("HttpOnly");
    expect(txCookie).toContain("SameSite=Lax");
    expect(txCookie).toContain("Path=/api/plus/auth");

    const callback = await finishLogin(env, login);
    expect(callback.response.status).toBe(200);
    expect(callback.response.headers.get("x-frame-options")).toBe("DENY");
    expect(callback.response.headers.get("cache-control")).toBe("no-store");
    expect(callback.response.headers.get("content-security-policy")).toMatch(
      /script-src 'nonce-/,
    );
    expect(callback.text).toContain("gamevault:plus:auth");
    expect(callback.text).not.toMatch(/access_token|refresh_token|id_token/);

    const sidCookie = callback.setCookies.find((cookie) =>
      cookie.startsWith(`${SESSION_COOKIE}=`),
    );
    expect(sidCookie).toContain("HttpOnly");
    expect(sidCookie).toContain("SameSite=Strict");
    expect(sidCookie).toContain("Path=/api/plus");
    expect(sidCookie).not.toContain("Domain=");
    expect(
      callback.setCookies.some(
        (cookie) =>
          cookie.startsWith(`${TX_COOKIE}=`) && /max-age=0/i.test(cookie),
      ),
    ).toBe(true);

    const idpCookie = callback.setCookies.find((cookie) =>
      cookie.startsWith(`${IDP_COOKIE}=`),
    );
    expect(idpCookie).toContain("discord");

    const state = await request(env.base, "/api/plus/session", {
      jar: login.jar,
    });
    expect(state.response.status).toBe(200);
    expect(
      state.response.headers.get("access-control-allow-origin"),
    ).toBeNull();
    expect(state.json.available).toBe(true);
    expect(state.json.linked).toBe(true);
    expect(state.json.displayName).toBe("Demo User");
    expect(state.json.entitled).toBe(true);
    expect(state.json.currentPeriodEnd).toBeTruthy();
    expect(state.json.stale).toBe(false);
    expect(state.json.error).toBeNull();
    expect(state.json.environment).toBe("test");
    expect(JSON.stringify(state.json)).not.toMatch(
      /access_token|refresh_token|id_token|stripe/i,
    );

    const html = callback.text;
    expect(html).not.toContain(login.state);
  });

  it("reports linked but not entitled for an empty subscription", async () => {
    const env = await setup({ fakeOptions: { subscriptionMode: "none" } });
    const login = await loginFully(env);
    expect(login.state.json.linked).toBe(true);
    expect(login.state.json.entitled).toBe(false);
    expect(login.state.json.error).toBeNull();
    expect(login.state.json.currentPeriodStart).toBeNull();
    expect(login.state.json.currentPeriodEnd).toBeNull();
  });

  it("reports linked but not entitled for an expired subscription", async () => {
    const env = await setup({ fakeOptions: { subscriptionMode: "expired" } });
    const login = await loginFully(env);
    expect(login.state.json.linked).toBe(true);
    expect(login.state.json.entitled).toBe(false);
    expect(login.state.json.currentPeriodEnd).toBeTruthy();
  });

  it("keeps the login when the initial subscription lookup fails", async () => {
    const env = await setup();
    env.idp.setSubscriptionError(true);
    const login = await loginFully(env);
    expect(login.state.json.linked).toBe(true);
    expect(login.state.json.entitled).toBe(false);
    expect(login.state.json.stale).toBe(true);
    expect(login.state.json.error).toBe("subscription_unavailable");
  });

  it("handles cancellation without creating a session", async () => {
    const env = await setup();
    const login = await beginLogin(env);
    const callback = await request(
      env.base,
      `/api/plus/auth/callback?error=access_denied&state=${encodeURIComponent(
        login.state,
      )}&iss=${encodeURIComponent(env.config.issuer)}`,
      { jar: login.jar },
    );
    expect(callback.response.status).toBe(200);
    expect(callback.text).toContain("Sign-in cancelled");
    expect(login.jar.has(SESSION_COOKIE)).toBe(false);
    expect(
      callback.setCookies.some(
        (cookie) =>
          cookie.startsWith(`${IDP_COOKIE}=`) && /max-age=0/i.test(cookie),
      ),
    ).toBe(true);
  });

  it("rejects a wrong state and consumes the transaction", async () => {
    const env = await setup();
    const login = await beginLogin(env);
    const wrong = await request(
      env.base,
      `/api/plus/auth/callback?code=abc&state=wrong&iss=${encodeURIComponent(
        env.config.issuer,
      )}`,
      { jar: login.jar },
    );
    expect(wrong.response.status).toBe(400);
    expect(login.jar.has(SESSION_COOKIE)).toBe(false);

    const replay = await finishLogin(env, login);
    expect(replay.response.status).toBe(400);
    expect(login.jar.has(SESSION_COOKIE)).toBe(false);
  });

  it("rejects an issuer mismatch", async () => {
    const env = await setup();
    const login = await beginLogin(env);
    const callback = await request(
      env.base,
      `/api/plus/auth/callback?code=abc&state=${encodeURIComponent(
        login.state,
      )}&iss=https%3A%2F%2Fevil.example`,
      { jar: login.jar },
    );
    expect(callback.response.status).toBe(400);
    expect(login.jar.has(SESSION_COOKIE)).toBe(false);
  });

  it("verifies the ID token signature, audience and nonce", async () => {
    const env = await setup();
    const oidc = createOidcClient({
      config: env.config,
      logger: silentLogger,
    });

    const good = await env.idp.signIdToken({ nonce: "nonce-1" });
    const payload = await oidc.verifyIdToken(good, { nonce: "nonce-1" });
    expect(payload.name).toBe("Demo User");

    await expect(
      oidc.verifyIdToken(good, { nonce: "other" }),
    ).rejects.toMatchObject({ code: "id_token_nonce_mismatch" });

    const wrongAudience = await env.idp.signIdToken({
      nonce: "nonce-1",
      audience: "someone-else",
    });
    await expect(
      oidc.verifyIdToken(wrongAudience, { nonce: "nonce-1" }),
    ).rejects.toMatchObject({ code: "id_token_invalid" });

    await expect(
      oidc.verifyIdToken(`${good.slice(0, -4)}xxxx`, { nonce: "nonce-1" }),
    ).rejects.toMatchObject({ code: "id_token_invalid" });
  });
});

describe("session actions", () => {
  it("requires Origin and the CSRF header on POSTs", async () => {
    const env = await setup();
    const { jar } = await loginFully(env);

    const noOrigin = await request(env.base, "/api/plus/recheck", {
      method: "POST",
      jar,
    });
    expect(noOrigin.response.status).toBe(403);

    const wrongOrigin = await request(env.base, "/api/plus/recheck", {
      method: "POST",
      jar,
      headers: { Origin: "https://evil.example", "X-GV-Plus": "1" },
    });
    expect(wrongOrigin.response.status).toBe(403);

    const noHeader = await request(env.base, "/api/plus/recheck", {
      method: "POST",
      jar,
      headers: { Origin: PUBLIC_ORIGIN },
    });
    expect(noHeader.response.status).toBe(403);

    const ok = await request(env.base, "/api/plus/recheck", {
      method: "POST",
      jar,
      headers: csrfHeaders(),
    });
    expect(ok.response.status).toBe(200);
    expect(ok.json.linked).toBe(true);
  });

  it("rate limits repeated rechecks", async () => {
    const env = await setup();
    const { jar } = await loginFully(env);
    const first = await request(env.base, "/api/plus/recheck", {
      method: "POST",
      jar,
      headers: csrfHeaders(),
    });
    expect(first.response.status).toBe(200);
    const second = await request(env.base, "/api/plus/recheck", {
      method: "POST",
      jar,
      headers: csrfHeaders(),
    });
    expect(second.response.status).toBe(429);
    expect(second.json.error).toBe("rate_limited");
  });

  it("revokes the refresh token and clears the session on logout", async () => {
    const env = await setup();
    const { jar } = await loginFully(env);
    const sid = jar.get(SESSION_COOKIE);
    expect(sid).toBeTruthy();

    const logout = await request(env.base, "/api/plus/logout", {
      method: "POST",
      jar,
      headers: csrfHeaders(),
    });
    expect(logout.response.status).toBe(200);
    expect(logout.json.linked).toBe(false);
    expect(jar.has(SESSION_COOKIE)).toBe(false);
    expect(env.idp.revocations.length).toBe(1);

    const after = await request(env.base, "/api/plus/session", { jar });
    expect(after.json.linked).toBe(false);
  });

  it("refreshes an expired access token before the subscription lookup", async () => {
    const env = await setup();
    const { jar } = await loginFully(env);
    const session = env.app.store.getSession(jar.get(SESSION_COOKIE));
    session.accessToken = "expired";
    session.accessExpiresAt = 0;
    session.snapshot = { ...session.snapshot, checkedAt: 0 };

    const state = await request(env.base, "/api/plus/session", { jar });
    expect(state.response.status).toBe(200);
    expect(state.json.entitled).toBe(true);
    expect(
      env.idp.tokenRequests.some(
        (request) => request.grant_type === "refresh_token",
      ),
    ).toBe(true);
  });

  it("turns an invalid refresh token into a signed-out session", async () => {
    const env = await setup();
    const { jar } = await loginFully(env);
    const session = env.app.store.getSession(jar.get(SESSION_COOKIE));
    session.accessToken = "expired";
    session.accessExpiresAt = 0;
    session.snapshot = { ...session.snapshot, checkedAt: 0 };
    env.idp.expireRefreshTokens();

    const state = await request(env.base, "/api/plus/session", { jar });
    expect(state.response.status).toBe(200);
    expect(state.json.linked).toBe(false);
    expect(state.json.error).toBe("session_expired");
    expect(jar.has(SESSION_COOKIE)).toBe(false);
  });

  it("keeps the last snapshot when the subscription service fails", async () => {
    const env = await setup();
    const { jar } = await loginFully(env);
    const session = env.app.store.getSession(jar.get(SESSION_COOKIE));
    session.snapshot = { ...session.snapshot, checkedAt: 0 };
    env.idp.setSubscriptionError(true);

    const state = await request(env.base, "/api/plus/session", { jar });
    expect(state.response.status).toBe(200);
    expect(state.json.linked).toBe(true);
    expect(state.json.entitled).toBe(true);
    expect(state.json.stale).toBe(true);
    expect(state.json.error).toBe("subscription_unavailable");
  });
});

describe("unconfigured deployment", () => {
  it("reports unavailable without touching the IdP", async () => {
    const config = readConfig({});
    const app = createPlusApp({ config, logger: silentLogger });
    const server = http.createServer((req, res) => {
      void app.handleRequest(req, res);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const base = `http://127.0.0.1:${port}`;
    try {
      const session = await request(base, "/api/plus/session");
      expect(session.response.status).toBe(200);
      expect(session.json.available).toBe(false);
      expect(session.json.unavailableReason).toBe("not_configured");
      expect(session.json.linked).toBe(false);

      const start = await request(base, "/api/plus/auth/start");
      expect(start.response.status).toBe(503);
      expect(start.text).toContain("not configured");

      const health = await request(base, "/api/plus/health");
      expect(health.json).toEqual({ status: "ok", configured: false });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe("rest of the surface", () => {
  it("answers health and rejects unknown paths and methods", async () => {
    const env = await setup();
    const health = await request(env.base, "/api/plus/health");
    expect(health.response.status).toBe(200);
    expect(health.json.configured).toBe(true);

    const unknown = await request(env.base, "/api/plus/nope");
    expect(unknown.response.status).toBe(404);

    const wrongMethod = await request(env.base, "/api/plus/session", {
      method: "POST",
      headers: csrfHeaders(),
    });
    expect(wrongMethod.response.status).toBe(405);
    expect(wrongMethod.response.headers.get("allow")).toBe("GET");
  });
});
