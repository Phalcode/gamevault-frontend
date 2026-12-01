/**
 * Wires the GameVault+ web service together. Kept separate from the entry point
 * so tests can start the same router on an ephemeral port with a fake IdP.
 */

import { randomToken } from "./plus/http.mjs";
import { createRouter } from "./plus/router.mjs";
import { createMemoryStore } from "./plus/store.mjs";
import { createOidcClient } from "./plus/oauth.mjs";
import { createEntitlements } from "./plus/entitlements.mjs";
import { createPlusService } from "./plus/service.mjs";
import { createLogger } from "./plus/log.mjs";

export function createPlusApp({
  config,
  logger = createLogger(config?.logLevel ?? "silent"),
  now = Date.now,
  fetchImpl = fetch,
  randomId = () => randomToken(32),
} = {}) {
  if (!config) throw new Error("createPlusApp requires a config");

  const store = createMemoryStore({
    now,
    sessionTtlMs: config.sessionTtlMs,
    randomId,
  });
  const oidc = createOidcClient({ config, logger, fetchImpl, now });
  const entitlements = createEntitlements({ config, logger, fetchImpl, now });
  const service = createPlusService({
    config,
    store,
    oidc,
    entitlements,
    logger,
    now,
  });
  const handleRequest = createRouter({
    config,
    store,
    oidc,
    service,
    logger,
    now,
  });

  return { handleRequest, store, oidc, service };
}
