#!/usr/bin/env node
/**
 * GameVault+ web service entry point.
 *
 * Run beside the static web app and reverse-proxy `/api/plus/` to this port.
 * HTTPS terminates at the proxy; cookies are marked Secure unless explicitly
 * disabled for local HTTP development.
 */

import http from "node:http";
import { createPlusApp } from "./app.mjs";
import { ConfigError, readConfig } from "./plus/config.mjs";
import { createLogger } from "./plus/log.mjs";

let config;
try {
  config = readConfig(process.env);
} catch (error) {
  const message =
    error instanceof ConfigError ? error.message : "invalid configuration";
  console.error(`[gamevault-plus] error: ${message}`);
  process.exit(1);
}

const logger = createLogger(config.logLevel);
const { handleRequest, store } = createPlusApp({ config, logger });

if (!config.configured) {
  logger.warn(
    "GameVault+ client is not configured; the web tab will show an availability notice",
  );
}

const server = http.createServer((req, res) => {
  void handleRequest(req, res);
});

const sweepTimer = setInterval(() => store.sweep(), 60 * 60 * 1000);
sweepTimer.unref();

server.on("error", (error) => {
  logger.error("server error", error?.code ?? "unknown");
  process.exitCode = 1;
});

server.listen(config.port, config.host, () => {
  logger.info(
    `listening on http://${config.host}:${config.port} (environment: ${config.environment}, configured: ${config.configured})`,
  );
});

function shutdown(signal) {
  logger.info(`shutting down (${signal})`);
  clearInterval(sweepTimer);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5_000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
