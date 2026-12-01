/**
 * GameVault+ web service configuration.
 *
 * One module owns every Phalcode URL and product id. Operators set environment
 * variables; nothing is hard-coded at the call sites. The service starts in an
 * "unavailable" mode when no client is configured so a normal GameVault web
 * deployment still serves the app and shows a clear notice on the tab.
 */

export const DEFAULT_ISSUER = "https://auth.platform.phalco.de/realms/phalcode";

const PRODUCTION = {
  environment: "production",
  subscriptionUrl:
    "https://customer-backend.platform.phalco.de/api/v1/customers/me/subscriptions/prod_PEZqFd8bFRNg6R",
  accountUrl: "https://phalco.de/account",
  checkoutUrl: "https://phalco.de/products/gamevault-plus/checkout",
};

const TEST = {
  environment: "test",
  subscriptionUrl:
    "https://customer-backend-test.platform.phalco.de/api/v1/customers/me/subscriptions/prod_PuyurQTh7H5uZe",
  accountUrl: "https://test.phalco.de/account",
  checkoutUrl: "https://test.phalco.de/products/gamevault-plus/checkout",
};

const LEARN_MORE_URL = "https://gamevau.lt/docs/gamevault-plus/introduction";

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "ConfigError";
  }
}

function envValue(env, key) {
  const value = env[key];
  return typeof value === "string" ? value.trim() : "";
}

function normalizeOrigin(value, key) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(`${key} must be an absolute URL`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ConfigError(`${key} must use http or https`);
  }
  if (url.origin !== value.replace(/\/+$/, "")) {
    throw new ConfigError(`${key} must be a bare origin, without a path`);
  }
  return url.origin;
}

function parseOrigins(value, key) {
  if (!value) return [];
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => normalizeOrigin(entry, key));
}

function parseAlgorithms(value) {
  const algorithms = (value || "RS256")
    .split(",")
    .map((entry) => entry.trim().toUpperCase())
    .filter(Boolean);
  if (algorithms.length === 0) {
    throw new ConfigError(
      "GV_PLUS_ID_TOKEN_ALGS must name at least one algorithm",
    );
  }
  const allowed = new Set([
    "RS256",
    "RS384",
    "RS512",
    "PS256",
    "PS384",
    "PS512",
    "ES256",
    "ES384",
    "ES512",
    "EdDSA",
  ]);
  for (const algorithm of algorithms) {
    if (!allowed.has(algorithm)) {
      throw new ConfigError(
        `GV_PLUS_ID_TOKEN_ALGS contains an unsupported algorithm: ${algorithm}`,
      );
    }
  }
  return algorithms;
}

function parsePort(value) {
  if (!value) return 3001;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError("GV_PLUS_PORT must be a valid TCP port");
  }
  return port;
}

function parsePositiveInt(value, key, fallback) {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new ConfigError(`${key} must be a positive integer`);
  }
  return parsed;
}

function baseLinks(environment) {
  const env = environment === "test" ? TEST : PRODUCTION;
  return {
    account: env.accountUrl,
    checkout: env.checkoutUrl,
    checkoutWithPaywall: `${env.checkoutUrl}?hit_paywall=true`,
    learnMore: LEARN_MORE_URL,
  };
}

/**
 * Reads and validates configuration.
 *
 * - No client variables at all: returns `{configured:false}` so the tab can
 *   explain that this deployment has no GameVault+ service.
 * - Some but not all client variables: throws, because a half-configured
 *   login must never go live.
 */
export function readConfig(env = process.env) {
  const environmentValue = envValue(env, "GV_PLUS_ENV").toLowerCase();
  if (
    environmentValue &&
    environmentValue !== "test" &&
    environmentValue !== "production"
  ) {
    throw new ConfigError("GV_PLUS_ENV must be production or test");
  }
  const environment = environmentValue === "test" ? "test" : "production";
  const campaign = environment === "test" ? TEST : PRODUCTION;

  const publicOriginRaw = envValue(env, "GV_PLUS_PUBLIC_ORIGIN");
  const redirectUriRaw = envValue(env, "GV_PLUS_REDIRECT_URI");
  const clientId = envValue(env, "GV_PLUS_CLIENT_ID");
  const clientSecret = envValue(env, "GV_PLUS_CLIENT_SECRET");
  const publicClient = ["true", "1", "yes"].includes(
    envValue(env, "GV_PLUS_PUBLIC_CLIENT").toLowerCase(),
  );

  const hasAnyClientValue = Boolean(
    publicOriginRaw || redirectUriRaw || clientId || clientSecret,
  );

  const port = parsePort(envValue(env, "GV_PLUS_PORT"));
  const host = envValue(env, "GV_PLUS_HOST") || "127.0.0.1";
  const logLevel = (envValue(env, "GV_PLUS_LOG_LEVEL") || "info").toLowerCase();
  const secure = envValue(env, "GV_PLUS_COOKIE_SECURE") !== "false";
  const links = baseLinks(environment);
  const algorithms = parseAlgorithms(envValue(env, "GV_PLUS_ID_TOKEN_ALGS"));
  const sessionTtlMs = parsePositiveInt(
    envValue(env, "GV_PLUS_SESSION_TTL_MS"),
    "GV_PLUS_SESSION_TTL_MS",
    30 * 24 * 60 * 60 * 1000,
  );

  if (!hasAnyClientValue) {
    return {
      configured: false,
      environment,
      port,
      host,
      logLevel,
      secure,
      links,
      sessionTtlMs,
      publicOrigin: null,
      redirectUri: null,
      clientId: null,
      clientSecret: null,
      publicClient: false,
      issuer: DEFAULT_ISSUER,
      scope: "openid profile email",
      subscriptionUrl: campaign.subscriptionUrl,
      allowedOrigins: new Set(),
      algorithms,
    };
  }

  const missing = [];
  if (!publicOriginRaw) missing.push("GV_PLUS_PUBLIC_ORIGIN");
  if (!redirectUriRaw) missing.push("GV_PLUS_REDIRECT_URI");
  if (!clientId) missing.push("GV_PLUS_CLIENT_ID");
  if (!clientSecret && !publicClient) missing.push("GV_PLUS_CLIENT_SECRET");
  if (missing.length > 0) {
    throw new ConfigError(
      `GameVault+ is partially configured. Missing: ${missing.join(", ")}`,
    );
  }

  const publicOrigin = normalizeOrigin(
    publicOriginRaw,
    "GV_PLUS_PUBLIC_ORIGIN",
  );

  let redirectUrl;
  try {
    redirectUrl = new URL(redirectUriRaw);
  } catch {
    throw new ConfigError("GV_PLUS_REDIRECT_URI must be an absolute URL");
  }
  if (redirectUrl.origin !== publicOrigin) {
    throw new ConfigError(
      "GV_PLUS_REDIRECT_URI must live on GV_PLUS_PUBLIC_ORIGIN",
    );
  }
  if (redirectUrl.pathname !== "/api/plus/auth/callback") {
    throw new ConfigError(
      "GV_PLUS_REDIRECT_URI must point at /api/plus/auth/callback",
    );
  }
  if (redirectUrl.search || redirectUrl.hash) {
    throw new ConfigError(
      "GV_PLUS_REDIRECT_URI must not contain a query or hash",
    );
  }

  const issuer = envValue(env, "GV_PLUS_ISSUER") || DEFAULT_ISSUER;
  let issuerUrl;
  try {
    issuerUrl = new URL(issuer);
  } catch {
    throw new ConfigError("GV_PLUS_ISSUER must be an absolute URL");
  }
  if (issuerUrl.protocol !== "https:" && issuerUrl.protocol !== "http:") {
    throw new ConfigError("GV_PLUS_ISSUER must use http or https");
  }

  const subscriptionUrl =
    envValue(env, "GV_PLUS_SUBSCRIPTION_URL") || campaign.subscriptionUrl;
  let subscription;
  try {
    subscription = new URL(subscriptionUrl);
  } catch {
    throw new ConfigError("GV_PLUS_SUBSCRIPTION_URL must be an absolute URL");
  }
  if (subscription.protocol !== "https:" && subscription.protocol !== "http:") {
    throw new ConfigError("GV_PLUS_SUBSCRIPTION_URL must use http or https");
  }

  if (environment === "production" && !secure) {
    throw new ConfigError(
      "GV_PLUS_COOKIE_SECURE=false is not allowed in production",
    );
  }
  if (environment === "production" && publicOrigin.startsWith("http:")) {
    throw new ConfigError("GV_PLUS_PUBLIC_ORIGIN must use https in production");
  }
  if (environment === "production" && issuerUrl.protocol !== "https:") {
    throw new ConfigError("GV_PLUS_ISSUER must use https in production");
  }
  if (environment === "production" && subscription.protocol !== "https:") {
    throw new ConfigError(
      "GV_PLUS_SUBSCRIPTION_URL must use https in production",
    );
  }

  const allowedOrigins = new Set([
    publicOrigin,
    ...parseOrigins(
      envValue(env, "GV_PLUS_ALLOWED_ORIGINS"),
      "GV_PLUS_ALLOWED_ORIGINS",
    ),
  ]);

  return {
    configured: true,
    environment,
    port,
    host,
    logLevel,
    secure,
    links,
    sessionTtlMs,
    publicOrigin,
    redirectUri: redirectUrl.toString(),
    clientId,
    clientSecret: publicClient ? "" : clientSecret,
    publicClient,
    issuer: issuer.replace(/\/+$/, ""),
    scope: envValue(env, "GV_PLUS_SCOPE") || "openid profile email",
    subscriptionUrl: subscription.toString(),
    allowedOrigins,
    algorithms,
  };
}

/** Public, token-free state links for a deployment, also used when unconfigured. */
export function linksForEnvironment(environment) {
  return baseLinks(environment);
}
