/** Public GameVault+ state shared with the BFF. Never contains tokens. */

export interface PlusLinks {
  account: string;
  checkout: string;
  checkoutWithPaywall: string;
  learnMore: string;
}

export type PlusEnvironment = "production" | "test";

export interface PlusState {
  available: boolean;
  unavailableReason: string | null;
  environment: PlusEnvironment;
  linked: boolean;
  displayName: string | null;
  entitled: boolean;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  stale: boolean;
  lastCheckedAt: string | null;
  error: string | null;
  links: PlusLinks;
}

export type PlusBusyAction = "login" | "logout" | "recheck" | null;

/**
 * Logout clears the local server link and, when available, carries the
 * Keycloak end-session URL the browser must follow to end the SSO session.
 */
export interface PlusLogoutResponse {
  state: PlusState;
  logoutUrl: string | null;
}
