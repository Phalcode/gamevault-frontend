// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { openPlusLoginPopup } from "@/lib/plus/authPopup";
import type { PlusState } from "@/lib/plus/types";

const signedOutState = {
  available: true,
  unavailableReason: null,
  environment: "production",
  linked: false,
  displayName: null,
  entitled: false,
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
} satisfies PlusState;

function fakePopup(closed = false) {
  return {
    closed,
    focus: vi.fn(),
    close: vi.fn(),
  } as unknown as Window;
}

function message(
  data: unknown,
  origin = window.location.origin,
  source: Window,
) {
  return new MessageEvent("message", {
    data,
    origin,
    source: source as unknown as MessageEventSource,
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("GameVault+ login popup", () => {
  it("reports a blocked popup", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    await expect(
      openPlusLoginPopup({ sessionCheck: async () => signedOutState }),
    ).resolves.toEqual({ status: "blocked" });
  });

  it("resolves on a success message from the callback page", async () => {
    const popup = fakePopup();
    vi.spyOn(window, "open").mockReturnValue(popup);
    const promise = openPlusLoginPopup({
      sessionCheck: async () => signedOutState,
      pollMs: 60_000,
      timeoutMs: 60_000,
    });

    window.dispatchEvent(
      message(
        {
          type: "gamevault:plus:auth",
          version: 1,
          ok: true,
          reason: "connected",
        },
        window.location.origin,
        popup,
      ),
    );

    await expect(promise).resolves.toEqual({ status: "success" });
    expect(popup.close).toHaveBeenCalled();
  });

  it("ignores messages from another origin or source", async () => {
    const popup = fakePopup();
    vi.spyOn(window, "open").mockReturnValue(popup);
    const promise = openPlusLoginPopup({
      sessionCheck: async () => signedOutState,
      pollMs: 60_000,
      timeoutMs: 60_000,
    });

    window.dispatchEvent(
      message(
        { type: "gamevault:plus:auth", version: 1, ok: true },
        "https://evil.example",
        popup,
      ),
    );
    window.dispatchEvent(
      message(
        { type: "gamevault:plus:auth", version: 1, ok: true },
        window.location.origin,
        fakePopup(),
      ),
    );

    window.dispatchEvent(
      message(
        {
          type: "gamevault:plus:auth",
          version: 1,
          ok: false,
          reason: "cancelled",
        },
        window.location.origin,
        popup,
      ),
    );

    await expect(promise).resolves.toEqual({ status: "cancelled" });
  });

  it("recovers success by polling the session after a closed popup", async () => {
    const popup = fakePopup(true);
    vi.spyOn(window, "open").mockReturnValue(popup);
    const sessionCheck = vi.fn(async () => ({
      ...signedOutState,
      linked: true,
    }));
    const promise = openPlusLoginPopup({
      sessionCheck,
      pollMs: 10,
      timeoutMs: 60_000,
    });

    await expect(promise).resolves.toEqual({ status: "success" });
    expect(sessionCheck).toHaveBeenCalled();
  });

  it("opens the callback in popup mode", async () => {
    const popup = fakePopup();
    const open = vi.spyOn(window, "open").mockReturnValue(popup);
    const promise = openPlusLoginPopup({
      sessionCheck: async () => signedOutState,
      pollMs: 60_000,
      timeoutMs: 60_000,
    });

    expect(open.mock.calls[0][0]).toContain("popup=1");
    window.dispatchEvent(
      message(
        { type: "gamevault:plus:auth", version: 1, ok: true },
        window.location.origin,
        popup,
      ),
    );
    await expect(promise).resolves.toEqual({ status: "success" });
  });

  it("recovers success from a same-origin storage signal", async () => {
    const popup = fakePopup();
    vi.spyOn(window, "open").mockReturnValue(popup);
    const promise = openPlusLoginPopup({
      sessionCheck: async () => signedOutState,
      pollMs: 60_000,
      timeoutMs: 60_000,
    });

    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "gamevault-plus-auth",
        newValue: JSON.stringify({
          type: "gamevault:plus:auth",
          version: 1,
          ok: true,
          reason: "connected",
          at: Date.now(),
        }),
      }),
    );

    await expect(promise).resolves.toEqual({ status: "success" });
    expect(popup.close).toHaveBeenCalled();
  });

  it("keeps polling when the popup's closed property is inaccessible", async () => {
    const popup = {
      get closed(): boolean {
        throw new Error("SecurityError");
      },
      focus: vi.fn(),
      close: vi.fn(),
    } as unknown as Window;
    vi.spyOn(window, "open").mockReturnValue(popup);
    const sessionCheck = vi.fn(async () => signedOutState);
    const promise = openPlusLoginPopup({
      sessionCheck,
      pollMs: 10,
      timeoutMs: 60_000,
    });

    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(sessionCheck).toHaveBeenCalled();

    window.dispatchEvent(
      message(
        { type: "gamevault:plus:auth", version: 1, ok: true },
        window.location.origin,
        popup,
      ),
    );
    await expect(promise).resolves.toEqual({ status: "success" });
  });

  it("reports cancellation when the popup closes without a session", async () => {
    const popup = fakePopup(true);
    vi.spyOn(window, "open").mockReturnValue(popup);
    const promise = openPlusLoginPopup({
      sessionCheck: async () => signedOutState,
      pollMs: 10,
      timeoutMs: 60_000,
      closedGraceMs: 0,
    });

    await expect(promise).resolves.toEqual({ status: "cancelled" });
  });

  it("times out and closes the window", async () => {
    vi.useFakeTimers();
    const popup = fakePopup(false);
    vi.spyOn(window, "open").mockReturnValue(popup);
    const promise = openPlusLoginPopup({
      sessionCheck: async () => signedOutState,
      pollMs: 1_000_000,
      timeoutMs: 1_000,
    });

    await vi.advanceTimersByTimeAsync(1_000);
    await expect(promise).resolves.toEqual({ status: "timeout" });
    expect(popup.close).toHaveBeenCalled();
  });
});
