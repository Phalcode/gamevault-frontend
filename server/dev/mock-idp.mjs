#!/usr/bin/env node
/**
 * Development-only fake Phalcode identity provider.
 *
 * Usage:
 *   pnpm dev:mock-idp
 *
 * Point `.env.plus` at:
 *   GV_PLUS_ISSUER=http://127.0.0.1:4010/realms/test
 *   GV_PLUS_SUBSCRIPTION_URL=http://127.0.0.1:4010/subscription
 *   GV_PLUS_CLIENT_ID=gamevault-web
 *   GV_PLUS_CLIENT_SECRET=test-secret
 *   GV_PLUS_COOKIE_SECURE=false
 *
 * This process is never started by the BFF and refuses to run in production.
 */

import { startFakeIdp } from "../testing/fake-idp.mjs";

if (process.env.NODE_ENV === "production") {
  console.error(
    "[gamevault-plus] the fake identity provider must never run in production",
  );
  process.exit(1);
}

const port = Number(process.env.GV_PLUS_MOCK_IDP_PORT || 4010);
const idp = await startFakeIdp({ port, interactive: true });

console.log(`[gamevault-plus] fake IdP listening on ${idp.url}`);
console.log(`[gamevault-plus] issuer: ${idp.issuer}`);
console.log(`[gamevault-plus] subscription URL: ${idp.subscriptionUrl}`);
console.log(
  "[gamevault-plus] development only. This is not the Phalcode sign-in page.",
);

function shutdown() {
  void idp.close().finally(() => process.exit(0));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
