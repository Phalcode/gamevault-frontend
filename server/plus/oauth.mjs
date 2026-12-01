/**
 * OIDC authorization-code + PKCE client used by the BFF.
 *
 * The browser only ever sees an authorization code, and only once. Token
 * exchange, refresh, revocation, ID token verification and the provider claim
 * all happen server-side.
 */

import crypto from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { timingSafeEqualText } from "./http.mjs";
import { ALLOWED_PROVIDERS } from "./constants.mjs";

export class OAuthError extends Error {
  constructor(code, { upstreamCode, cause } = {}) {
    super(code, { cause });
    this.name = "OAuthError";
    this.code = code;
    this.upstreamCode = upstreamCode ?? null;
  }
}

function base64UrlSha256(value) {
  return crypto.createHash("sha256").update(value).digest("base64url");
}

function fallbackEndpoints(issuer) {
  return {
    issuer,
    authorization_endpoint: `${issuer}/protocol/openid-connect/auth`,
    token_endpoint: `${issuer}/protocol/openid-connect/token`,
    jwks_uri: `${issuer}/protocol/openid-connect/certs`,
    revocation_endpoint: `${issuer}/protocol/openid-connect/revoke`,
  };
}

export function createOidcClient({
  config,
  logger,
  fetchImpl = fetch,
  now = Date.now,
}) {
  let discoveryCache = null;
  let discoveryPromise = null;
  const jwksCache = new Map();

  async function loadDiscovery() {
    const url = `${config.issuer}/.well-known/openid-configuration`;
    try {
      const response = await fetchImpl(url, {
        headers: { Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        throw new OAuthError("idp_unavailable", {
          upstreamCode: `http_${response.status}`,
        });
      }
      const data = await response.json();
      if (typeof data?.issuer !== "string" || data.issuer !== config.issuer) {
        throw new OAuthError("idp_issuer_mismatch");
      }
      if (
        typeof data.authorization_endpoint !== "string" ||
        typeof data.token_endpoint !== "string" ||
        typeof data.jwks_uri !== "string"
      ) {
        throw new OAuthError("idp_discovery_invalid");
      }
      return {
        issuer: data.issuer,
        authorization_endpoint: data.authorization_endpoint,
        token_endpoint: data.token_endpoint,
        jwks_uri: data.jwks_uri,
        revocation_endpoint:
          typeof data.revocation_endpoint === "string"
            ? data.revocation_endpoint
            : fallbackEndpoints(config.issuer).revocation_endpoint,
      };
    } catch (error) {
      logger.warn(
        "discovery failed, using standard Keycloak paths",
        error instanceof OAuthError ? error.code : "network_error",
      );
      return fallbackEndpoints(config.issuer);
    }
  }

  async function getDiscovery() {
    if (discoveryCache && now() - discoveryCache.at < 60 * 60 * 1000) {
      return discoveryCache.value;
    }
    if (discoveryPromise) return discoveryPromise;
    discoveryPromise = loadDiscovery()
      .then((value) => {
        discoveryCache = { value, at: now() };
        return value;
      })
      .finally(() => {
        discoveryPromise = null;
      });
    return discoveryPromise;
  }

  function getJwks(uri) {
    let jwks = jwksCache.get(uri);
    if (!jwks) {
      jwks = createRemoteJWKSet(new URL(uri), {
        timeoutDuration: 5_000,
        cooldownDuration: 30_000,
      });
      jwksCache.set(uri, jwks);
    }
    return jwks;
  }

  async function tokenRequest(parameters) {
    const endpoints = await getDiscovery();
    const fields = {
      client_id: config.clientId,
      ...parameters,
    };
    if (config.clientSecret) fields.client_secret = config.clientSecret;
    const body = new URLSearchParams(fields);

    let response;
    try {
      response = await fetchImpl(endpoints.token_endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new OAuthError("idp_unavailable");
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      /* handled below */
    }

    if (!response.ok) {
      throw new OAuthError("token_exchange_failed", {
        upstreamCode:
          typeof data?.error === "string"
            ? data.error
            : `http_${response.status}`,
      });
    }
    if (!data || typeof data.access_token !== "string") {
      throw new OAuthError("token_exchange_failed");
    }

    return {
      accessToken: data.access_token,
      refreshToken:
        typeof data.refresh_token === "string" ? data.refresh_token : null,
      idToken: typeof data.id_token === "string" ? data.id_token : null,
      expiresIn:
        Number.isFinite(data.expires_in) && data.expires_in > 0
          ? Number(data.expires_in)
          : 300,
    };
  }

  return {
    async createAuthorizationRequest({ providerHint } = {}) {
      const endpoints = await getDiscovery();
      const state = crypto.randomBytes(32).toString("base64url");
      const nonce = crypto.randomBytes(32).toString("base64url");
      // 32 random bytes -> 43 base64url characters, inside RFC 7636's 43..128.
      const verifier = crypto.randomBytes(32).toString("base64url");
      const challenge = base64UrlSha256(verifier);

      const url = new URL(endpoints.authorization_endpoint);
      url.searchParams.set("client_id", config.clientId);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", config.scope);
      url.searchParams.set("redirect_uri", config.redirectUri);
      url.searchParams.set("state", state);
      url.searchParams.set("nonce", nonce);
      url.searchParams.set("code_challenge", challenge);
      url.searchParams.set("code_challenge_method", "S256");
      if (providerHint && ALLOWED_PROVIDERS.has(providerHint)) {
        url.searchParams.set("kc_idp_hint", providerHint);
      }

      return {
        url: url.toString(),
        transaction: { state, nonce, verifier },
      };
    },

    async exchangeCode({ code, verifier }) {
      const tokens = await tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: config.redirectUri,
        code_verifier: verifier,
      });
      if (!tokens.idToken) throw new OAuthError("id_token_missing");
      return tokens;
    },

    async refresh(refreshToken) {
      const tokens = await tokenRequest({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      });
      return tokens;
    },

    async revoke(refreshToken) {
      const endpoints = await getDiscovery();
      const fields = {
        token: refreshToken,
        token_type_hint: "refresh_token",
        client_id: config.clientId,
      };
      if (config.clientSecret) fields.client_secret = config.clientSecret;
      const body = new URLSearchParams(fields);
      try {
        await fetchImpl(endpoints.revocation_endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          body,
          redirect: "error",
          signal: AbortSignal.timeout(5_000),
        });
      } catch {
        logger.warn("token revocation failed");
      }
    },

    async verifyIdToken(idToken, { nonce }) {
      const endpoints = await getDiscovery();
      let payload;
      try {
        ({ payload } = await jwtVerify(idToken, getJwks(endpoints.jwks_uri), {
          issuer: config.issuer,
          audience: config.clientId,
          algorithms: config.algorithms,
          clockTolerance: 30,
          requiredClaims: ["sub", "exp", "iat"],
        }));
      } catch (error) {
        throw new OAuthError("id_token_invalid", {
          upstreamCode: error?.code ?? "verification_failed",
          cause: error,
        });
      }
      if (!timingSafeEqualText(String(payload.nonce ?? ""), nonce)) {
        throw new OAuthError("id_token_nonce_mismatch");
      }
      if (typeof payload.azp === "string" && payload.azp !== config.clientId) {
        throw new OAuthError("id_token_azp_mismatch");
      }
      return payload;
    },

    /**
     * Reads the IdP that authenticated the user. Best effort: the hint is not
     * a credential, so a failed verification falls back to "phalcode" rather
     * than blocking a valid login.
     */
    async readProvider(accessToken) {
      try {
        const endpoints = await getDiscovery();
        const { payload } = await jwtVerify(
          accessToken,
          getJwks(endpoints.jwks_uri),
          {
            issuer: config.issuer,
            algorithms: config.algorithms,
            clockTolerance: 30,
          },
        );
        const claim = payload.identity_provider;
        if (typeof claim === "string") return claim;
        if (Array.isArray(claim) && typeof claim[0] === "string")
          return claim[0];
        return null;
      } catch (error) {
        logger.debug(
          "access token provider claim unverified",
          error?.code ?? "unknown",
        );
        return null;
      }
    },
  };
}
