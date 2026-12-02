import { describe, expect, it } from "vitest";
import {
  PLUS_PAGE_PATH,
  getGameVaultPlusNav,
  isActiveSubscription,
  plusErrorCopy,
} from "@/lib/plus/config";
import type { PlusState } from "@/lib/plus/types";

const baseState: PlusState = {
  available: true,
  unavailableReason: null,
  environment: "production",
  linked: true,
  displayName: "Demo",
  entitled: true,
  currentPeriodStart: null,
  currentPeriodEnd: null,
  stale: false,
  lastCheckedAt: null,
  error: null,
  links: {
    account: "https://phalco.de/account",
    checkout: "https://phalco.de/products/gamevault-plus/checkout",
    checkoutWithPaywall: "https://phalco.de/products/gamevault-plus/checkout",
    learnMore: "https://gamevau.lt/docs/gamevault-plus/introduction",
  },
};

describe("plus config", () => {
  it("uses the in-app route on the web and the external link in Tauri", () => {
    expect(getGameVaultPlusNav(false)).toEqual({
      href: PLUS_PAGE_PATH,
      external: false,
    });
    const tauri = getGameVaultPlusNav(true);
    expect(tauri.external).toBe(true);
    expect(tauri.href).toMatch(/^https:\/\//);
  });

  it("requires available, linked and entitled for active features", () => {
    expect(isActiveSubscription(baseState)).toBe(true);
    expect(isActiveSubscription({ ...baseState, linked: false })).toBe(false);
    expect(isActiveSubscription({ ...baseState, entitled: false })).toBe(false);
    expect(isActiveSubscription({ ...baseState, available: false })).toBe(
      false,
    );
    expect(isActiveSubscription(null)).toBe(false);
  });

  it("maps errors to user copy", () => {
    expect(plusErrorCopy("session_expired")).toContain("cached GameVault+ license");
    expect(plusErrorCopy("subscription_unavailable")).toContain(
      "Couldn't reach Phalcode",
    );
    expect(plusErrorCopy("something_else")).toContain("Something went wrong");
    expect(plusErrorCopy(null)).toBeNull();
  });
});

