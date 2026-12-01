/**
 * Request router for the GameVault+ web service.
 *
 * Same-origin only. No CORS headers are ever sent, POSTs need an exact Origin
 * plus the X-GV-Plus header, and cookies are opaque identifiers whose data
 * lives in the in-memory store.
 */

import {
  API_PREFIX,
  AUTH_COOKIE_PATH,
  IDP_COOKIE,
  IDP_COOKIE_TTL_SECONDS,
  RECHECK_COOLDOWN_MS,
  SESSION_COOKIE,
  SESSION_COOKIE_PATH,
  TX_COOKIE,
  ALLOWED_PROVIDERS,
} from "./constants.mjs";
import {
  appendSetCookie,
  clearCookie,
  drainRequest,
  hasCsrfHeader,
  isTrustedOrigin,
  methodNotAllowed,
  notFound,
  parseCookies,
  pathnameOf,
  redirect,
  requestBodyTooLarge,
  requestUrl,
  sendHtml,
  sendJson,
  serializeCookie,
  serverError,
  timingSafeEqualText,
} from "./http.mjs";
import { createPageNonce, handoffPage } from "./pages.mjs";
import { OAuthError } from "./oauth.mjs";
import { SessionExpiredError } from "./service.mjs";

function sendPage(res, { status, httpStatus, appOrigin }) {
  const nonce = createPageNonce();
  sendHtml(
    res,
    httpStatus,
    handoffPage({ nonce, appOrigin: appOrigin || "", status }),
    nonce,
  );
}

function sessionCookieClears(config) {
  return [
    clearCookie(SESSION_COOKIE, {
      path: SESSION_COOKIE_PATH,
      secure: config.secure,
      sameSite: "Strict",
    }),
    clearCookie(IDP_COOKIE, {
      path: AUTH_COOKIE_PATH,
      secure: config.secure,
      sameSite: "Lax",
    }),
  ];
}

export function createRouter({
  config,
  store,
  oidc,
  service,
  logger,
  now = Date.now,
}) {
  function readSession(req) {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[SESSION_COOKIE] || null;
    const session = sid ? store.getSession(sid) : null;
    return { cookies, sid, session };
  }

  function sendState(res, state, cookies = []) {
    appendSetCookie(res, cookies);
    sendJson(res, 200, state);
  }

  function rejectCsrf(req, res) {
    if (!isTrustedOrigin(req, config)) {
      sendJson(res, 403, { error: "forbidden" });
      return true;
    }
    if (!hasCsrfHeader(req)) {
      sendJson(res, 403, { error: "forbidden" });
      return true;
    }
    if (requestBodyTooLarge(req)) {
      sendJson(res, 413, { error: "payload_too_large" });
      return true;
    }
    drainRequest(req);
    return false;
  }

  async function handleSession(req, res) {
    if (!config.configured) {
      sendState(res, service.stateFor(null));
      return;
    }
    const { sid, session } = readSession(req);
    if (!session) {
      sendState(
        res,
        service.stateFor(null),
        sid ? sessionCookieClears(config) : [],
      );
      return;
    }
    try {
      await service.loadSnapshot(session);
      sendState(res, service.stateFor(session));
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        sendState(res, service.stateFor(null, { error: "session_expired" }), [
          ...sessionCookieClears(config),
        ]);
        return;
      }
      logger.warn(
        "session state failed",
        error?.code ?? error?.name ?? "unknown",
      );
      sendState(
        res,
        service.stateFor(session, { error: "subscription_unavailable" }),
      );
    }
  }

  async function handleStart(req, res) {
    if (!config.configured) {
      sendPage(res, {
        status: "unavailable",
        httpStatus: 503,
        appOrigin: config.publicOrigin,
      });
      return;
    }

    const cookies = parseCookies(req.headers.cookie);
    const hint = cookies[IDP_COOKIE];
    const providerHint =
      typeof hint === "string" && ALLOWED_PROVIDERS.has(hint) ? hint : null;

    let request;
    try {
      request = await oidc.createAuthorizationRequest({ providerHint });
    } catch (error) {
      logger.error(
        "authorization start failed",
        error instanceof OAuthError ? error.code : "unknown",
      );
      sendPage(res, {
        status: "error",
        httpStatus: 503,
        appOrigin: config.publicOrigin,
      });
      return;
    }

    const transactionId = store.createTransaction(request.transaction);
    const txCookie = serializeCookie(TX_COOKIE, transactionId, {
      maxAge: 600,
      path: AUTH_COOKIE_PATH,
      secure: config.secure,
      sameSite: "Lax",
    });
    redirect(res, request.url, [txCookie]);
  }

  async function handleCallback(req, res) {
    const cookies = parseCookies(req.headers.cookie);
    const txCookieClear = clearCookie(TX_COOKIE, {
      path: AUTH_COOKIE_PATH,
      secure: config.secure,
      sameSite: "Lax",
    });
    const fail = (httpStatus = 400) => {
      const nonce = createPageNonce();
      sendHtml(
        res,
        httpStatus,
        handoffPage({
          nonce,
          appOrigin: config.publicOrigin || "",
          status: "error",
        }),
        nonce,
      );
    };

    if (!config.configured) {
      appendSetCookie(res, [txCookieClear]);
      sendPage(res, {
        status: "unavailable",
        httpStatus: 503,
        appOrigin: config.publicOrigin,
      });
      return;
    }

    const transaction = store.takeTransaction(cookies[TX_COOKIE]);
    if (!transaction) {
      appendSetCookie(res, [txCookieClear]);
      fail(400);
      return;
    }

    const query = requestUrl(req).searchParams;
    const state = query.get("state") || "";
    if (!timingSafeEqualText(state, transaction.state)) {
      appendSetCookie(res, [txCookieClear]);
      fail(400);
      return;
    }

    const issuer = query.get("iss");
    if (issuer !== null && issuer !== config.issuer) {
      logger.warn("authorization response issuer mismatch");
      appendSetCookie(res, [txCookieClear]);
      fail(400);
      return;
    }

    const oauthError = query.get("error");
    if (oauthError) {
      const cancelled = new Set([
        "access_denied",
        "login_required",
        "consent_required",
        "interaction_required",
      ]).has(oauthError);
      appendSetCookie(res, [
        txCookieClear,
        clearCookie(IDP_COOKIE, {
          path: AUTH_COOKIE_PATH,
          secure: config.secure,
          sameSite: "Lax",
        }),
      ]);
      if (cancelled) {
        sendPage(res, {
          status: "cancelled",
          httpStatus: 200,
          appOrigin: config.publicOrigin,
        });
      } else {
        logger.warn("authorization error", oauthError);
        fail(400);
      }
      return;
    }

    const code = query.get("code");
    if (!code || code.length > 4096) {
      appendSetCookie(res, [txCookieClear]);
      fail(400);
      return;
    }

    try {
      const tokens = await oidc.exchangeCode({
        code,
        verifier: transaction.verifier,
      });
      const idTokenPayload = await oidc.verifyIdToken(tokens.idToken, {
        nonce: transaction.nonce,
      });
      const { sid } = readSession(req);
      const completed = await service.completeLogin({
        tokens,
        idTokenPayload,
        sessionCookieId: sid,
      });

      const cookiesOut = [
        txCookieClear,
        serializeCookie(SESSION_COOKIE, completed.session.id, {
          maxAge: Math.floor(config.sessionTtlMs / 1000),
          path: SESSION_COOKIE_PATH,
          secure: config.secure,
          sameSite: "Strict",
        }),
        serializeCookie(IDP_COOKIE, completed.session.provider, {
          maxAge: IDP_COOKIE_TTL_SECONDS,
          path: AUTH_COOKIE_PATH,
          secure: config.secure,
          sameSite: "Lax",
        }),
      ];
      appendSetCookie(res, cookiesOut);
      sendPage(res, {
        status: "connected",
        httpStatus: 200,
        appOrigin: config.publicOrigin,
      });
    } catch (error) {
      appendSetCookie(res, [txCookieClear]);
      logger.error(
        "authorization callback failed",
        error instanceof OAuthError
          ? `${error.code}${error.upstreamCode ? `:${error.upstreamCode}` : ""}`
          : (error?.name ?? "unknown"),
      );
      fail(400);
    }
  }

  async function handleRecheck(req, res) {
    if (rejectCsrf(req, res)) return;
    if (!config.configured) {
      sendJson(res, 503, { error: "unavailable" });
      return;
    }
    const { sid, session } = readSession(req);
    if (!session) {
      sendState(
        res,
        service.stateFor(null),
        sid ? sessionCookieClears(config) : [],
      );
      return;
    }

    const elapsed = now() - (session.lastManualCheckAt || 0);
    if (elapsed < RECHECK_COOLDOWN_MS) {
      sendJson(res, 429, {
        error: "rate_limited",
        retryAfterMs: RECHECK_COOLDOWN_MS - elapsed,
      });
      return;
    }
    service.markManualCheck(session);

    try {
      await service.loadSnapshot(session, { force: true });
      sendState(res, service.stateFor(session));
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        appendSetCookie(res, sessionCookieClears(config));
        sendJson(res, 401, { error: "session_expired" });
        return;
      }
      sendState(
        res,
        service.stateFor(session, { error: "subscription_unavailable" }),
      );
    }
  }

  async function handleLogout(req, res) {
    if (rejectCsrf(req, res)) return;
    const { sid, session } = readSession(req);
    if (session) {
      await service.logout(session);
    } else if (sid) {
      store.deleteSession(sid);
    }
    sendState(res, service.stateFor(null), sessionCookieClears(config));
  }

  return async function handleRequest(req, res) {
    const started = now();
    const path = pathnameOf(req);
    try {
      if (!path.startsWith(API_PREFIX)) {
        notFound(res);
        return;
      }

      if (path === `${API_PREFIX}/health`) {
        if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
        sendJson(res, 200, { status: "ok", configured: config.configured });
        return;
      }

      if (path === `${API_PREFIX}/session`) {
        if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
        await handleSession(req, res);
        return;
      }

      if (path === `${API_PREFIX}/auth/start`) {
        if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
        await handleStart(req, res);
        return;
      }

      if (path === `${API_PREFIX}/auth/callback`) {
        if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
        await handleCallback(req, res);
        return;
      }

      if (path === `${API_PREFIX}/recheck`) {
        if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
        await handleRecheck(req, res);
        return;
      }

      if (path === `${API_PREFIX}/logout`) {
        if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
        await handleLogout(req, res);
        return;
      }

      notFound(res);
    } catch (error) {
      logger.error(
        "unhandled request error",
        error?.code ?? error?.name ?? "unknown",
      );
      if (!res.headersSent) serverError(res);
      else res.end();
    } finally {
      logger.debug(
        `${req.method} ${path} ${res.statusCode} ${now() - started}ms`,
      );
    }
  };
}
