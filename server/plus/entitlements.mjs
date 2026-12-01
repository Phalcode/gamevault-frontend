/**
 * Subscription entitlement lookup.
 *
 * The reference client reads element [0] of the entitlement array and treats
 * `current_period_end > now (UTC)` as active. Keep that rule; ignore status,
 * Stripe ids and every other field so they never reach the browser.
 */

export class EntitlementError extends Error {
  constructor(code) {
    super(code);
    this.name = "EntitlementError";
    this.code = code;
  }
}

const MAX_RESPONSE_BYTES = 1_000_000;

function toIso(value) {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  let date;
  if (typeof value === "number" || /^\d+$/.test(String(value).trim())) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return null;
    // Accept both seconds and milliseconds since the epoch.
    date = new Date(numeric < 1e12 ? numeric * 1000 : numeric);
  } else {
    date = new Date(value);
  }
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function normalizeEntitlements(records, now) {
  if (!Array.isArray(records)) throw new EntitlementError("invalid_response");
  if (records.length === 0) {
    return {
      entitled: false,
      currentPeriodStart: null,
      currentPeriodEnd: null,
    };
  }
  const record = records[0] ?? {};
  const currentPeriodStart = toIso(record.current_period_start);
  const currentPeriodEnd = toIso(record.current_period_end);
  return {
    entitled: Boolean(currentPeriodEnd && Date.parse(currentPeriodEnd) > now),
    currentPeriodStart,
    currentPeriodEnd,
  };
}

export function createEntitlements({
  config,
  logger,
  fetchImpl = fetch,
  now = Date.now,
}) {
  return {
    normalize(records) {
      return normalizeEntitlements(records, now());
    },

    async fetch(accessToken) {
      let response;
      try {
        response = await fetchImpl(config.subscriptionUrl, {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: "application/json",
          },
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        throw new EntitlementError("unavailable");
      }

      if (response.status === 401) {
        throw new EntitlementError("unauthorized");
      }
      if (!response.ok) {
        logger.warn("subscription endpoint returned", response.status);
        throw new EntitlementError("unavailable");
      }

      const declaredLength = Number(
        response.headers.get("content-length") || 0,
      );
      if (declaredLength > MAX_RESPONSE_BYTES) {
        throw new EntitlementError("invalid_response");
      }

      let text;
      try {
        text = await response.text();
      } catch {
        throw new EntitlementError("unavailable");
      }
      if (text.length > MAX_RESPONSE_BYTES) {
        throw new EntitlementError("invalid_response");
      }

      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw new EntitlementError("invalid_response");
      }

      return normalizeEntitlements(data, now());
    },
  };
}
