// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getPlusEntitlement,
  publishPlusEntitlement,
  resetPlusEntitlementForTests,
  waitForPlusEntitlement,
} from "./plusEntitlement";

beforeEach(() => {
  resetPlusEntitlementForTests();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("plus entitlement store", () => {
  it("starts unknown", () => {
    expect(getPlusEntitlement().known).toBe(false);
    expect(getPlusEntitlement().active).toBe(false);
  });

  it("stores a published snapshot", () => {
    publishPlusEntitlement({
      known: true,
      active: true,
      checkoutUrl: "https://checkout.test",
    });

    expect(getPlusEntitlement()).toEqual({
      known: true,
      active: true,
      checkoutUrl: "https://checkout.test",
    });
  });

  it("resolves a waiter as soon as the provider reports", async () => {
    const pending = waitForPlusEntitlement();
    publishPlusEntitlement({
      known: true,
      active: true,
      checkoutUrl: "https://checkout.test",
    });

    await expect(pending).resolves.toEqual({
      known: true,
      active: true,
      checkoutUrl: "https://checkout.test",
    });
  });

  it("returns the unknown snapshot after the timeout", async () => {
    vi.useFakeTimers();
    const pending = waitForPlusEntitlement(500);
    await vi.advanceTimersByTimeAsync(501);

    await expect(pending).resolves.toMatchObject({ known: false });
  });

  it("forgets the state on reset (provider unmounted)", () => {
    publishPlusEntitlement({
      known: true,
      active: true,
      checkoutUrl: "https://checkout.test",
    });
    resetPlusEntitlementForTests();
    expect(getPlusEntitlement().known).toBe(false);
  });
});
