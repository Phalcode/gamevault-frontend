/**
 * Standalone HTML pages served by the auth endpoints.
 *
 * These pages are the only place the popup hands control back to the app.
 * They contain no user data, no upstream error text and no token. The inline
 * script is protected by a per-response CSP nonce.
 */

import { randomToken } from "./http.mjs";

const TITLES = {
  connected: "GameVault+ connected",
  cancelled: "Sign-in cancelled",
  error: "Sign-in failed",
  unavailable: "GameVault+ unavailable",
};

const MESSAGES = {
  connected: "Your Phalcode account is connected. This window closes itself.",
  cancelled:
    "Sign-in was cancelled. You can close this window and try again whenever you are ready.",
  error:
    "Sign-in could not be completed. Close this window and try again, or check the server logs if it keeps happening.",
  unavailable:
    "GameVault+ sign-in is not configured on this deployment. Ask the server operator to set up the GameVault+ web service.",
};

export function createPageNonce() {
  return randomToken(16);
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function handoffPage({ nonce, appOrigin, status }) {
  const reason = status === "connected" ? "connected" : status;
  const ok = status === "connected";
  const returnUrl = `${appOrigin}/gamevault-plus`;
  const script = `(function () {
  try { window.history.replaceState({}, "", window.location.pathname); } catch (error) {}
  var result = { type: "gamevault:plus:auth", version: 1, ok: ${ok ? "true" : "false"}, reason: ${JSON.stringify(reason)} };
  var origin = ${JSON.stringify(appOrigin)};
  if (window.opener) {
    try { window.opener.postMessage(result, origin); } catch (error) {}
    window.setTimeout(function () { try { window.close(); } catch (error) {} }, 60);
  } else {
    window.location.replace(origin + "/gamevault-plus?plus=" + ${JSON.stringify(ok ? "connected" : reason)});
  }
})();`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(TITLES[status] ?? TITLES.error)}</title>
<style nonce="${nonce}">
  :root { color-scheme: light dark; font-family: Inter, system-ui, sans-serif; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #11101e; color: #f5f6fa; }
  main { max-width: 30rem; padding: 2rem; text-align: center; }
  h1 { font-size: 1.25rem; margin: 0 0 .75rem; }
  p { color: #b2b4c7; line-height: 1.6; margin: 0 0 1.5rem; }
  a { color: #8d84ff; }
</style>
</head>
<body>
<main>
<h1>${escapeHtml(TITLES[status] ?? TITLES.error)}</h1>
<p>${escapeHtml(MESSAGES[status] ?? MESSAGES.error)}</p>
<p><a href="${escapeHtml(returnUrl)}">Return to GameVault+</a></p>
</main>
<script nonce="${nonce}">${script}</script>
</body>
</html>`;
}
