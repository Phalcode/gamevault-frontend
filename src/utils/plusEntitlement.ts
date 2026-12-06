import { FALLBACK_PLUS_LINKS } from "@/lib/plus/config";

/**
 * Global GameVault+ entitlement snapshot.
 *
 * The plus provider owns the subscription state but only exists on the
 * dashboard routes, while the client API handler is mounted app-wide. This
 * small store lets the handler check entitlement (and wait for the first
 * check) without importing the provider.
 */
export interface PlusEntitlementSnapshot {
  /** The provider completed a plus check; `active` can be trusted. */
  known: boolean;
  active: boolean;
  /** Where to send users without a subscription. */
  checkoutUrl: string;
}

/** How long a client API call waits for the plus state before denying it. */
const WAIT_TIMEOUT_MS = 10_000;

let snapshot: PlusEntitlementSnapshot = {
  known: false,
  active: false,
  checkoutUrl: FALLBACK_PLUS_LINKS.checkoutWithPaywall,
};
const listeners = new Set<(next: PlusEntitlementSnapshot) => void>();

function publish(next: PlusEntitlementSnapshot): void {
  snapshot = next;
  for (const listener of listeners) listener(snapshot);
}

/** Sets the current entitlement (called by the plus provider). */
export function publishPlusEntitlement(next: {
  known: boolean;
  active: boolean;
  checkoutUrl?: string | null;
}): void {
  publish({
    known: next.known,
    active: next.active,
    checkoutUrl: next.checkoutUrl || FALLBACK_PLUS_LINKS.checkoutWithPaywall,
  });
}

/** Forgets the last check (provider unmounted, e.g. on logout). */
export function resetPlusEntitlement(): void {
  publish({
    known: false,
    active: false,
    checkoutUrl: FALLBACK_PLUS_LINKS.checkoutWithPaywall,
  });
}

export function getPlusEntitlement(): PlusEntitlementSnapshot {
  return snapshot;
}

/**
 * Subscribes to entitlement changes. The listener is called for every update,
 * including the brief "unknown" snapshots while a plus check is starting.
 */
export function subscribePlusEntitlement(
  listener: (next: PlusEntitlementSnapshot) => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Resolves once the plus provider reported a definitive state, or with the
 * current (unknown) snapshot after the timeout so a broken plus service does
 * not block client API calls forever.
 */
export function waitForPlusEntitlement(
  timeoutMs = WAIT_TIMEOUT_MS,
): Promise<PlusEntitlementSnapshot> {
  if (snapshot.known) return Promise.resolve(snapshot);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: PlusEntitlementSnapshot) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      listeners.delete(listener);
      resolve(value);
    };
    const listener = (next: PlusEntitlementSnapshot) => {
      if (next.known) finish(next);
    };
    const timer = window.setTimeout(() => finish(snapshot), timeoutMs);
    listeners.add(listener);
  });
}

/** Test helper: resets the store between tests. */
export function resetPlusEntitlementForTests(): void {
  snapshot = {
    known: false,
    active: false,
    checkoutUrl: FALLBACK_PLUS_LINKS.checkoutWithPaywall,
  };
  listeners.clear();
}
