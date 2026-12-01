/**
 * Session lifecycle and entitlement state.
 *
 * Rules copied from the desktop reference:
 *  - login publishes "linked" before subscription data;
 *  - an empty subscription list is a normal, silent "not entitled" state;
 *  - a failed lookup keeps the last snapshot and flags it stale;
 *  - re-evaluate only on page load, manual recheck or completed sign-in.
 */

import { EntitlementError } from "./entitlements.mjs";
import { OAuthError } from "./oauth.mjs";
import { SNAPSHOT_TTL_MS } from "./constants.mjs";

export class SessionExpiredError extends Error {
  constructor() {
    super("session_expired");
    this.name = "SessionExpiredError";
    this.code = "session_expired";
  }
}

class UpstreamUnavailableError extends Error {
  constructor() {
    super("upstream_unavailable");
    this.name = "UpstreamUnavailableError";
    this.code = "upstream_unavailable";
  }
}

export function displayNameFromClaims(payload) {
  const candidates = [
    payload?.name,
    payload?.preferred_username,
    payload?.email,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim().slice(0, 120);
    }
  }
  return "Phalcode account";
}

function safeDate(value) {
  return typeof value === "string" ? value : null;
}

export function createPlusService({
  config,
  store,
  oidc,
  entitlements,
  logger,
  now = Date.now,
}) {
  const refreshInFlight = new Map();

  function sessionExpired() {
    throw new SessionExpiredError();
  }

  async function ensureAccessToken(session, { forceRefresh = false } = {}) {
    if (!session.refreshToken) sessionExpired();
    if (
      !forceRefresh &&
      session.accessToken &&
      session.accessExpiresAt > now() + 30_000
    ) {
      return session.accessToken;
    }

    const inFlight = refreshInFlight.get(session.id);
    if (inFlight) return inFlight;

    const promise = (async () => {
      let tokens;
      try {
        tokens = await oidc.refresh(session.refreshToken);
      } catch (error) {
        if (
          error instanceof OAuthError &&
          error.upstreamCode === "invalid_grant"
        ) {
          store.deleteSession(session.id);
          sessionExpired();
        }
        logger.warn(
          "token refresh failed",
          error instanceof OAuthError ? error.code : "network_error",
        );
        throw new UpstreamUnavailableError();
      }

      const nextRefreshToken = tokens.refreshToken || session.refreshToken;
      const nextExpiresAt = now() + tokens.expiresIn * 1000;
      store.updateSession(session.id, {
        accessToken: tokens.accessToken,
        accessExpiresAt: nextExpiresAt,
        refreshToken: nextRefreshToken,
      });
      session.accessToken = tokens.accessToken;
      session.accessExpiresAt = nextExpiresAt;
      session.refreshToken = nextRefreshToken;
      return tokens.accessToken;
    })().finally(() => {
      refreshInFlight.delete(session.id);
    });

    refreshInFlight.set(session.id, promise);
    return promise;
  }

  async function fetchSubscription(accessToken) {
    return entitlements.fetch(accessToken);
  }

  async function loadSnapshot(session, { force = false } = {}) {
    if (!session) throw new SessionExpiredError();
    if (
      !force &&
      session.snapshot &&
      typeof session.snapshot.checkedAt === "number" &&
      now() - session.snapshot.checkedAt < SNAPSHOT_TTL_MS
    ) {
      return session.snapshot;
    }

    let accessToken;
    let record;
    try {
      accessToken = await ensureAccessToken(session);
      try {
        record = await fetchSubscription(accessToken);
      } catch (error) {
        if (
          error instanceof EntitlementError &&
          error.code === "unauthorized"
        ) {
          accessToken = await ensureAccessToken(session, {
            forceRefresh: true,
          });
          record = await fetchSubscription(accessToken);
        } else {
          throw error;
        }
      }
    } catch (error) {
      if (error instanceof SessionExpiredError) throw error;
      logger.warn(
        "subscription lookup failed",
        error instanceof EntitlementError
          ? error.code
          : (error?.code ?? "unknown"),
      );
      const fallback = session.snapshot
        ? {
            ...session.snapshot,
            stale: true,
            error: "subscription_unavailable",
          }
        : {
            entitled: false,
            currentPeriodStart: null,
            currentPeriodEnd: null,
            checkedAt: null,
            stale: true,
            error: "subscription_unavailable",
          };
      store.updateSession(session.id, { snapshot: fallback });
      session.snapshot = fallback;
      return fallback;
    }

    const snapshot = {
      entitled: record.entitled,
      currentPeriodStart: record.currentPeriodStart,
      currentPeriodEnd: record.currentPeriodEnd,
      checkedAt: now(),
      stale: false,
      error: null,
    };
    store.updateSession(session.id, { snapshot });
    session.snapshot = snapshot;
    return snapshot;
  }

  return {
    loadSnapshot,

    async completeLogin({ tokens, idTokenPayload, sessionCookieId = null }) {
      const displayName = displayNameFromClaims(idTokenPayload);
      let provider = "phalcode";
      try {
        const claim = await oidc.readProvider(tokens.accessToken);
        if (typeof claim === "string" && claim) provider = claim;
      } catch {
        // The provider hint is optional; keep the direct-realm fallback.
      }
      provider = provider.toLowerCase();
      if (!/^[a-z0-9_-]{1,32}$/.test(provider)) provider = "phalcode";

      let snapshot;
      try {
        const record = await fetchSubscription(tokens.accessToken);
        snapshot = {
          entitled: record.entitled,
          currentPeriodStart: record.currentPeriodStart,
          currentPeriodEnd: record.currentPeriodEnd,
          checkedAt: now(),
          stale: false,
          error: null,
        };
      } catch (error) {
        logger.warn(
          "initial subscription lookup failed",
          error instanceof EntitlementError ? error.code : "unknown",
        );
        snapshot = {
          entitled: false,
          currentPeriodStart: null,
          currentPeriodEnd: null,
          checkedAt: null,
          stale: true,
          error: "subscription_unavailable",
        };
      }

      if (sessionCookieId) {
        const previous = store.getSession(sessionCookieId);
        if (previous) {
          if (previous.refreshToken) await oidc.revoke(previous.refreshToken);
          store.deleteSession(sessionCookieId);
        }
      }

      const session = store.createSession({
        displayName,
        provider,
        refreshToken: tokens.refreshToken,
        accessToken: tokens.accessToken,
        accessExpiresAt: now() + tokens.expiresIn * 1000,
        snapshot,
      });

      return { session, snapshot };
    },

    async logout(session) {
      if (!session) return;
      refreshInFlight.delete(session.id);
      if (session.refreshToken) await oidc.revoke(session.refreshToken);
      store.deleteSession(session.id);
    },

    markManualCheck(session) {
      store.updateSession(session.id, { lastManualCheckAt: now() });
    },

    stateFor(session, { error = null } = {}) {
      if (!config.configured) {
        return {
          available: false,
          unavailableReason: "not_configured",
          environment: config.environment,
          linked: false,
          displayName: null,
          entitled: false,
          currentPeriodStart: null,
          currentPeriodEnd: null,
          stale: false,
          lastCheckedAt: null,
          error: null,
          links: config.links,
        };
      }

      if (!session) {
        return {
          available: true,
          unavailableReason: null,
          environment: config.environment,
          linked: false,
          displayName: null,
          entitled: false,
          currentPeriodStart: null,
          currentPeriodEnd: null,
          stale: false,
          lastCheckedAt: null,
          error,
          links: config.links,
        };
      }

      const snapshot = session.snapshot ?? null;
      return {
        available: true,
        unavailableReason: null,
        environment: config.environment,
        linked: true,
        displayName: session.displayName ?? null,
        entitled: Boolean(snapshot?.entitled),
        currentPeriodStart: safeDate(snapshot?.currentPeriodStart),
        currentPeriodEnd: safeDate(snapshot?.currentPeriodEnd),
        stale: Boolean(snapshot?.stale),
        lastCheckedAt:
          typeof snapshot?.checkedAt === "number"
            ? new Date(snapshot.checkedAt).toISOString()
            : null,
        error: error ?? snapshot?.error ?? null,
        links: config.links,
      };
    },
  };
}
