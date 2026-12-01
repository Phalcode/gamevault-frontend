# GameVault+ web service

> The web tab always renders and does not use this service as a feature switch.
> This service supplies Phalcode sign-in and entitlement; a missing or
> misconfigured service breaks sign-in but does not disable or hide the tab.

Same-origin backend for the GameVault+ tab in the web app. It runs the Phalcode
OAuth flow, keeps the tokens on the server and hands the browser only a
token-free subscription state.

## Why this exists

The desktop app signs in with `client_id=gamevault-app` and the loopback
redirect `http://127.0.0.1:11121/gamevault`. Keycloak rejects every other
redirect URI for that client, and the subscription backend blocks browser
origins with CORS. A browser-only implementation therefore cannot meet the
requirement and must not try to bypass either restriction.

This service:

- receives a registered redirect on the web app origin,
- exchanges the authorization code server-side with PKCE and a confidential
  client secret,
- calls the subscription backend server-side, where CORS does not apply,
- stores the Phalcode tokens in process memory behind an opaque HttpOnly
  session cookie.

The browser never receives an access token, refresh token or ID token.

## Flow

```
Browser                     GameVault+ service              Phalcode
  |  GET /api/plus/auth/start      |                            |
  |------------------------------->| create state/nonce/PKCE    |
  |  302 to Keycloak               | store transaction, set tx  |
  |<-------------------------------| cookie                     |
  |  sign-in in a popup            |                            |
  |-------------------------------------------------------------->|
  |  302 back to /api/plus/auth/callback?code=...&state=...      |
  |------------------------------->| verify state/iss           |
  |                                | exchange code (+secret)    |
  |                                |---------------------------->|
  |                                | verify ID token (JWKS)     |
  |                                | fetch subscription         |
  |  200 tiny handoff page         |---------------------------->|
  |<-------------------------------| create session, set sid    |
  |  postMessage(result) + close   |                            |
  |  GET /api/plus/session         |                            |
  |------------------------------->| return token-free state    |
```

If `window.opener` is gone, the callback page redirects the window to
`/gamevault-plus?plus=connected`, and the app reads the HttpOnly session cookie
normally. That also covers a blocked popup.

## Endpoints

| Method | Path                      | Notes                                                                |
| ------ | ------------------------- | -------------------------------------------------------------------- |
| GET    | `/api/plus/session`       | Public state; 60 s snapshot cache                                    |
| GET    | `/api/plus/auth/start`    | 302 to Keycloak; sets a one-use transaction cookie                   |
| GET    | `/api/plus/auth/callback` | Code exchange, ID token verification, session creation               |
| POST   | `/api/plus/recheck`       | Forces a fresh subscription lookup; 5 s per-session cooldown         |
| POST   | `/api/plus/logout`        | Best-effort refresh-token revocation, session deletion, cookie clear |
| GET    | `/api/plus/health`        | `{status, configured}`                                               |

POSTs require an exact `Origin` match **and** `X-GV-Plus: 1`. There are no CORS
headers.

The state payload is documented in `src/lib/plus/types.ts`. It contains no
tokens, no Stripe identifiers and no upstream error text.

## Cookies

| Cookie        | Flags                                                              | Contents                                 |
| ------------- | ------------------------------------------------------------------ | ---------------------------------------- |
| `gv_plus_sid` | HttpOnly, Secure (prod), SameSite=Strict, Path=/api/plus, 30 d     | random session id                        |
| `gv_plus_tx`  | HttpOnly, Secure (prod), SameSite=Lax, Path=/api/plus/auth, 10 min | random transaction id                    |
| `gv_plus_idp` | HttpOnly, Secure (prod), SameSite=Lax, Path=/api/plus/auth, 1 y    | provider hint (`discord`, `google`, ...) |

The values are opaque lookup keys into an in-memory store. The access token,
refresh token and display name live only in the process. `SameSite=Lax` is
required for the transaction cookie because the return from Keycloak is a
cross-site top-level navigation; the session cookie never needs to survive that
navigation and stays `Strict`.

## Configuration

Copy `.env.plus.example` to `.env.plus` (ignored by Git) and set:

| Variable                        | Required | Meaning                                                           |
| ------------------------------- | -------- | ----------------------------------------------------------------- |
| `GV_PLUS_PUBLIC_ORIGIN`         | yes      | Web app origin, no path, no trailing slash                        |
| `GV_PLUS_REDIRECT_URI`          | yes      | Must be `<origin>/api/plus/auth/callback`                         |
| `GV_PLUS_CLIENT_ID`             | yes      | Registered web client id                                          |
| `GV_PLUS_CLIENT_SECRET`         | yes*     | Confidential client secret; never commit or log it                |
| `GV_PLUS_PUBLIC_CLIENT`         | no       | `true` for a public PKCE-only client; no secret is used           |
| `GV_PLUS_ISSUER`                | no       | Default `https://auth.platform.phalco.de/realms/phalcode`         |
| `GV_PLUS_SCOPE`                 | no       | Default `openid profile email`                                    |
| `GV_PLUS_ENV`                   | no       | `production` (default) or `test`; switches customer URL and links |
| `GV_PLUS_SUBSCRIPTION_URL`      | no       | Override for tests or a proxy                                     |
| `GV_PLUS_PORT` / `GV_PLUS_HOST` | no       | Default `3001` / `127.0.0.1`                                      |
| `GV_PLUS_COOKIE_SECURE`         | no       | Default `true`; `false` only for local HTTP dev                   |
| `GV_PLUS_ALLOWED_ORIGINS`       | no       | Extra accepted origins for CSRF checks                            |
| `GV_PLUS_ID_TOKEN_ALGS`         | no       | Default `RS256`                                                   |
| `GV_PLUS_LOG_LEVEL`             | no       | `error`, `warn`, `info`, `debug`, `silent`                        |

\* Not required when `GV_PLUS_PUBLIC_CLIENT=true`. The reference desktop client
`gamevault-app` is public; a dedicated web client should stay confidential.

No client settings at all means "unavailable mode": the service starts, the tab
shows a setup notice and no login is attempted. A partially configured or
insecure production configuration refuses to start.

## Keycloak client setup (Phalcode)

Register a **new** client; the desktop `gamevault-app` client cannot be reused.

1. Client ID, e.g. `gamevault-web`; client authentication **on**; client secret.
2. Standard flow **on**; direct access grants, implicit flow and service
   accounts **off**.
3. Advanced settings → Proof Key for Code Exchange Code Challenge Method:
   `S256`.
4. Valid redirect URI: `<deployment-origin>/api/plus/auth/callback` exactly.
5. The customer backend must accept tokens issued to this client for the
   GameVault+ product. If it validates an audience, add the audience mapper or
   client scope there too.
6. One deployment origin per client. Do not use wildcard redirect URIs and do
   not share one confidential secret between deployments. A central broker is
   the correct future solution for arbitrary self-hosted origins; this service
   intentionally does not pretend to have one.

Web origins for CORS are not needed: the token exchange runs server-side.

## Deployment

The service must share the web app origin so the cookies are first-party.
Typical setup:

```
nginx / reverse proxy
  location /                -> static web app (SPA fallback)
  location /api/plus/       -> http://127.0.0.1:3001
```

`deployment/plus.nginx.conf.example` has a starting point. Keep the app's
security-header block inside the static `location` so it does not add a second
CSP to the callback page (the callback page sets its own nonce CSP).

Run it with Node 22+:

```bash
pnpm install --prod --frozen-lockfile
pnpm start:plus
```

Set `GV_PLUS_HOST=0.0.0.0` when the reverse proxy runs in another container;
the default `127.0.0.1` keeps the service local to the machine.

HTTPS must terminate before this service; production mode refuses an `http`
origin and refuses to disable Secure cookies.

**Sessions are in memory.** Restarting the service signs every browser out (the
UI simply returns to signed-out); plan for that on deploys. Running more than
one instance needs sticky sessions or a shared store, which is not implemented.
Tokens are never written to disk.

## Development without a registered client

A fake identity provider is included for manual and automated testing. It signs
real RS256 JWTs, implements the OIDC endpoints and offers subscription states
for the UI.

```bash
pnpm dev:mock-idp   # 127.0.0.1:4010
pnpm dev:plus       # BFF on 127.0.0.1:3001
pnpm dev            # Vite on localhost:5173
```

Use these values in `.env.plus`:

```env
GV_PLUS_PUBLIC_ORIGIN=http://localhost:5173
GV_PLUS_REDIRECT_URI=http://localhost:5173/api/plus/auth/callback
GV_PLUS_CLIENT_ID=gamevault-web
GV_PLUS_CLIENT_SECRET=test-secret
GV_PLUS_ISSUER=http://127.0.0.1:4010/realms/test
GV_PLUS_SUBSCRIPTION_URL=http://127.0.0.1:4010/subscription
GV_PLUS_ENV=test
GV_PLUS_COOKIE_SECURE=false
GV_PLUS_PORT=3001
```

Open `http://localhost:5173/gamevault-plus` and use the fake sign-in page's
"active", "none", "expired" and "cancel" buttons. The fake provider refuses to
start with `NODE_ENV=production`.

## Verification checklist

1. Fresh browser: the tab shows signed out; no Phalcode request happens before
   an explicit sign-in.
2. Sign-in opens a separate window; the main window never navigates.
3. Successful sign-in shows "Logged in as ..." and the subscription state.
4. Cancel, blocked popup, wrong state and expired session all show a useful
   message and do not create a session.
5. No token appears in `localStorage`, `sessionStorage`, URLs, page source or
   any `/api/plus/*` response. Only `gv_plus_*` HttpOnly cookies exist.
6. Recheck updates the state; repeated clicks are rate limited.
7. Subscription service down: last known state is shown with a stale notice.
8. Logout deletes the session, clears cookies and revokes the refresh token.
9. Restarting the BFF signs the browser out gracefully.
10. A deployment without the BFF shows the availability notice, not a broken
    login.

## Troubleshooting

- **Redirect URI error from Keycloak**: the registered URI differs from
  `GV_PLUS_REDIRECT_URI`, including scheme, host, port or path.
- **Cookies not sticking**: the app and the service are on different origins,
  or `GV_PLUS_PUBLIC_ORIGIN` does not match the browser URL exactly.
- **`Invalid parameter: redirect_uri` for `gamevault-app`**: expected. Use the
  new web client.
- **`session_expired` right after a successful login**: the session store was
  restarted between the callback and the next request, or the Keycloak SSO
  session expired. Sign in again.
- **Subscription fetch returns 401/403**: the new client's tokens are not
  accepted by the customer backend yet.
