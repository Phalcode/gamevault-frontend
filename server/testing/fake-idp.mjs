/**
 * Test / development identity provider.
 *
 * Signs real RSA JWTs and implements just enough of Keycloak's OIDC surface for
 * the BFF integration tests and the manual dev flow. Never used in production;
 * the manual launcher refuses to run with NODE_ENV=production.
 */

import crypto from "node:crypto";
import http from "node:http";
import { SignJWT, decodeJwt } from "jose";

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("body_too_large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function html(body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Fake Phalcode sign-in</title><style>
  body{font-family:Inter,system-ui,sans-serif;background:#11101e;color:#f5f6fa;display:grid;place-items:center;min-height:100vh;margin:0}
  main{max-width:32rem;padding:2rem;border:1px solid #2f2d45;border-radius:1rem;background:#1b1a27}
  .warn{color:#f1c56c;font-weight:600}.muted{color:#b2b4c7;line-height:1.6}
  a.button{display:inline-block;margin:.35rem .5rem .35rem 0;padding:.6rem .9rem;border-radius:.6rem;background:#6459df;color:white;text-decoration:none;font-weight:600}
  a.secondary{background:#232230;border:1px solid #3a3852}
  </style></head><body><main>${body}</main></body></html>`;
}

export async function startFakeIdp({
  port = 0,
  interactive = false,
  subscriptionMode = "active",
  clientId = "gamevault-web",
  clientSecret = "test-secret",
  provider = "discord",
} = {}) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const publicJwk = {
    ...publicKey.export({ format: "jwk" }),
    kid: "fake-key",
    alg: "RS256",
    use: "sig",
  };

  const codes = new Map();
  const pending = new Map();
  const refreshTokens = new Map();
  const tokenRequests = [];
  const revocations = [];
  const authorizationRequests = [];
  let refreshValid = true;
  let subscriptionError = false;
  let baseUrl = "";
  let issuer = "";

  function expiration() {
    return Math.floor(Date.now() / 1000) + 300;
  }

  async function issueTokens({ codeChallenge, nonce, mode }) {
    const accessExpiry = expiration();
    const idToken = await new SignJWT({
      nonce,
      name: "Demo User",
      preferred_username: "demo",
      email: "demo@example.invalid",
      azp: clientId,
    })
      .setProtectedHeader({ alg: "RS256", kid: "fake-key" })
      .setIssuer(issuer)
      .setSubject("fake-user")
      .setAudience(clientId)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(privateKey);

    const accessToken = await new SignJWT({
      azp: clientId,
      identity_provider: provider,
      scope: "openid profile email",
      subscription_mode: mode,
    })
      .setProtectedHeader({ alg: "RS256", kid: "fake-key" })
      .setIssuer(issuer)
      .setSubject("fake-user")
      .setAudience("account")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    const refreshToken = `refresh-${crypto.randomUUID()}`;
    refreshTokens.set(refreshToken, { mode, valid: true });

    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      id_token: idToken,
      token_type: "Bearer",
      expires_in: accessExpiry - Math.floor(Date.now() / 1000),
      code_challenge: codeChallenge,
    };
  }

  function redirectTo(res, location) {
    res.writeHead(302, { Location: location, "Cache-Control": "no-store" });
    res.end();
  }

  function subscriptionForMode(mode) {
    const now = Date.now();
    if (mode === "none") return [];
    if (mode === "expired") {
      return [
        {
          current_period_start: new Date(
            now - 60 * 24 * 60 * 60 * 1000,
          ).toISOString(),
          current_period_end: new Date(now - 24 * 60 * 60 * 1000).toISOString(),
          status: "canceled",
          stripe_subscription_id: "sub_test_expired",
        },
      ];
    }
    return [
      {
        current_period_start: new Date(
          now - 30 * 24 * 60 * 60 * 1000,
        ).toISOString(),
        current_period_end: new Date(
          now + 30 * 24 * 60 * 60 * 1000,
        ).toISOString(),
        status: "active",
        stripe_subscription_id: "sub_test_active",
      },
    ];
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", baseUrl || "http://127.0.0.1");
    const path = url.pathname;

    try {
      if (path === "/realms/test/.well-known/openid-configuration") {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        res.end(
          JSON.stringify({
            issuer,
            authorization_endpoint: `${issuer}/protocol/openid-connect/auth`,
            token_endpoint: `${issuer}/protocol/openid-connect/token`,
            jwks_uri: `${issuer}/protocol/openid-connect/certs`,
            revocation_endpoint: `${issuer}/protocol/openid-connect/revoke`,
            code_challenge_methods_supported: ["S256"],
            token_endpoint_auth_methods_supported: ["client_secret_post"],
          }),
        );
        return;
      }

      if (path === "/realms/test/protocol/openid-connect/certs") {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify({ keys: [publicJwk] }));
        return;
      }

      if (path === "/realms/test/protocol/openid-connect/auth") {
        const params = url.searchParams;
        const redirectUri = params.get("redirect_uri");
        const state = params.get("state");
        const nonce = params.get("nonce");
        const challenge = params.get("code_challenge");
        if (!redirectUri || !state || !nonce || !challenge) {
          res.writeHead(400, { "Content-Type": "text/plain" });
          res.end("missing authorization parameters");
          return;
        }
        authorizationRequests.push({
          redirectUri,
          state,
          nonce,
          providerHint: params.get("kc_idp_hint"),
          clientId: params.get("client_id"),
        });

        if (!interactive) {
          const code = `code-${crypto.randomUUID()}`;
          codes.set(code, {
            nonce,
            codeChallenge: challenge,
            redirectUri,
            mode: subscriptionMode,
            used: false,
          });
          const target = new URL(redirectUri);
          target.searchParams.set("code", code);
          target.searchParams.set("state", state);
          target.searchParams.set("iss", issuer);
          redirectTo(res, target.toString());
          return;
        }

        const pendingId = crypto.randomUUID();
        pending.set(pendingId, {
          nonce,
          challenge,
          redirectUri,
          state,
          mode: subscriptionMode,
        });
        const link = (mode) =>
          `/realms/test/authorize/complete?id=${encodeURIComponent(pendingId)}&mode=${mode}`;
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(
          html(`<p class="warn">Development sign-in — this is not Phalcode.</p>
<p class="muted">Fake identity provider for GameVault+ development. Choose the subscription state you want to test.</p>
<p><a class="button" href="${link("active")}">Sign in with active subscription</a>
<a class="button secondary" href="${link("none")}">Sign in without subscription</a>
<a class="button secondary" href="${link("expired")}">Sign in with expired subscription</a></p>
<p><a class="button secondary" href="${link("cancel")}">Cancel sign-in</a></p>`),
        );
        return;
      }

      if (path === "/realms/test/authorize/complete") {
        const pendingId = url.searchParams.get("id");
        const mode = url.searchParams.get("mode") || "active";
        const request = pending.get(pendingId);
        pending.delete(pendingId);
        if (!request) {
          res.writeHead(400, { "Content-Type": "text/plain" });
          res.end("unknown sign-in request");
          return;
        }
        const target = new URL(request.redirectUri);
        if (mode === "cancel") {
          target.searchParams.set("error", "access_denied");
          target.searchParams.set("state", request.state);
          target.searchParams.set("iss", issuer);
          redirectTo(res, target.toString());
          return;
        }
        const code = `code-${crypto.randomUUID()}`;
        codes.set(code, {
          nonce: request.nonce,
          codeChallenge: request.challenge,
          redirectUri: request.redirectUri,
          mode,
          used: false,
        });
        target.searchParams.set("code", code);
        target.searchParams.set("state", request.state);
        target.searchParams.set("iss", issuer);
        redirectTo(res, target.toString());
        return;
      }

      if (path === "/realms/test/protocol/openid-connect/token") {
        const body = await readBody(req);
        const params = new URLSearchParams(body);
        const grantType = params.get("grant_type");
        tokenRequests.push(Object.fromEntries(params.entries()));

        if (
          params.get("client_id") !== clientId ||
          params.get("client_secret") !== clientSecret
        ) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "invalid_client" }));
          return;
        }

        if (grantType === "authorization_code") {
          const code = params.get("code");
          const entry = code ? codes.get(code) : null;
          if (!entry || entry.used) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "invalid_grant" }));
            return;
          }
          entry.used = true;
          const verifier = params.get("code_verifier") || "";
          const challenge = crypto
            .createHash("sha256")
            .update(verifier)
            .digest("base64url");
          if (challenge !== entry.codeChallenge) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "invalid_grant" }));
            return;
          }
          if (params.get("redirect_uri") !== entry.redirectUri) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "invalid_grant" }));
            return;
          }
          const tokens = await issueTokens({
            codeChallenge: entry.codeChallenge,
            nonce: entry.nonce,
            mode: entry.mode,
          });
          delete tokens.code_challenge;
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          });
          res.end(JSON.stringify(tokens));
          return;
        }

        if (grantType === "refresh_token") {
          const refreshToken = params.get("refresh_token");
          const entry = refreshToken ? refreshTokens.get(refreshToken) : null;
          if (!refreshValid || !entry || !entry.valid) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "invalid_grant" }));
            return;
          }
          const tokens = await issueTokens({
            codeChallenge: "",
            nonce: "",
            mode: entry.mode,
          });
          delete tokens.code_challenge;
          delete tokens.id_token;
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          });
          res.end(JSON.stringify(tokens));
          return;
        }

        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "unsupported_grant_type" }));
        return;
      }

      if (path === "/realms/test/protocol/openid-connect/revoke") {
        const body = await readBody(req);
        revocations.push(
          Object.fromEntries(new URLSearchParams(body).entries()),
        );
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end("{}");
        return;
      }

      if (path === "/subscription") {
        const authorization = req.headers.authorization || "";
        if (!authorization.startsWith("Bearer ")) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end("{}");
          return;
        }
        if (subscriptionError) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end("{}");
          return;
        }
        let mode = subscriptionMode;
        try {
          const payload = decodeJwt(authorization.slice("Bearer ".length));
          if (typeof payload.subscription_mode === "string") {
            mode = payload.subscription_mode;
          }
        } catch {
          /* use default mode */
        }
        if (mode === "error") {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end("{}");
          return;
        }
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify(subscriptionForMode(mode)));
        return;
      }

      if (path === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ok" }));
        return;
      }

      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("not found");
    } catch (error) {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end(`fake idp error: ${error?.message ?? "unknown"}`);
    }
  });

  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const address = server.address();
  const actualPort =
    typeof address === "object" && address ? address.port : port;
  baseUrl = `http://127.0.0.1:${actualPort}`;
  issuer = `${baseUrl}/realms/test`;

  return {
    url: baseUrl,
    issuer,
    clientId,
    clientSecret,
    get subscriptionUrl() {
      return `${baseUrl}/subscription`;
    },
    tokenRequests,
    revocations,
    authorizationRequests,
    setSubscriptionMode(mode) {
      subscriptionMode = mode;
    },
    setSubscriptionError(value) {
      subscriptionError = Boolean(value);
    },
    async signIdToken({ nonce = "", audience = clientId } = {}) {
      return new SignJWT({
        nonce,
        name: "Demo User",
        preferred_username: "demo",
        azp: clientId,
      })
        .setProtectedHeader({ alg: "RS256", kid: "fake-key" })
        .setIssuer(issuer)
        .setSubject("fake-user")
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime("10m")
        .sign(privateKey);
    },
    setRefreshValid(valid) {
      refreshValid = valid;
    },
    expireRefreshTokens() {
      for (const entry of refreshTokens.values()) entry.valid = false;
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
