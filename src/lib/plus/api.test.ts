// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchPlusState,
  isPlusState,
  logoutPlus,
  PlusApiError,
  PlusNetworkError,
  PlusUnavailableError,
  recheckPlusState,
} from "@/lib/plus/api";

const desktop = vi.hoisted(() => ({ requestPlus: vi.fn() }));

vi.mock("@/lib/plus/desktop", () => ({
  requestPlus: desktop.requestPlus,
}));

const state = {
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
    checkoutWithPaywall:
      "https://phalco.de/products/gamevault-plus/checkout?hit_paywall=true",
    learnMore: "https://gamevau.lt/docs/gamevault-plus/introduction",
  },
};

function jsonResponse(
  body: unknown,
  status = 200,
  contentType = "application/json",
) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name: string) {
        return name.toLowerCase() === "content-type" ? contentType : null;
      },
    },
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  desktop.requestPlus.mockReset();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

function enterDesktop() {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
}

describe("plus api", () => {
  it("accepts a valid token-free state", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(state));
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchPlusState();
    expect(result).toEqual(state);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("/api/plus/session");
    expect(init.credentials).toBe("same-origin");
    expect(init.cache).toBe("no-store");
  });

  it("treats a non-JSON deployment as unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse("<html>", 200, "text/html")),
    );
    await expect(fetchPlusState()).rejects.toBeInstanceOf(PlusUnavailableError);
  });

  it("distinguishes network failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("failed to fetch");
      }),
    );
    await expect(fetchPlusState()).rejects.toBeInstanceOf(PlusNetworkError);
  });

  it("rejects an unexpected payload shape", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ linked: true })),
    );
    await expect(fetchPlusState()).rejects.toBeInstanceOf(PlusUnavailableError);
  });

  it("maps rate limiting and posts the CSRF header", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ error: "rate_limited", retryAfterMs: 4200 }, 429),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(recheckPlusState()).rejects.toMatchObject({
      status: 429,
      code: "rate_limited",
      retryAfterMs: 4200,
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("/api/plus/recheck");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["X-GV-Plus"]).toBe("1");
  });

  it("posts logout and returns the state plus the end-session URL", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        state,
        logoutUrl: "https://auth.example/realms/test/protocol/openid-connect/logout",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await logoutPlus();
    expect(result.state).toEqual(state);
    expect(result.logoutUrl).toContain("/protocol/openid-connect/logout");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/plus/logout",
      expect.anything(),
    );
  });

  it("validates the state guard", () => {
    expect(isPlusState(state)).toBe(true);
    expect(isPlusState({})).toBe(false);
    expect(isPlusState({ ...state, entitled: "yes" })).toBe(false);
    expect(
      isPlusState({ ...state, links: { ...state.links, account: 42 } }),
    ).toBe(false);
  });

  it("surfaces a session-expired API error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: "session_expired" }, 401)),
    );
    await expect(fetchPlusState()).rejects.toMatchObject({
      status: 401,
      code: "session_expired",
    });
    await expect(fetchPlusState()).rejects.toBeInstanceOf(PlusApiError);
  });

  it("uses the native client in the desktop app", async () => {
    enterDesktop();
    desktop.requestPlus.mockResolvedValue({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(state),
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchPlusState({ serverUrl: "https://server.test" });

    expect(result).toEqual(state);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(desktop.requestPlus).toHaveBeenCalledWith(
      "https://server.test",
      "GET",
      "/session",
    );
  });

  it("maps a native client failure to a network error", async () => {
    enterDesktop();
    desktop.requestPlus.mockRejectedValue("Could not reach the server");

    await expect(
      fetchPlusState({ serverUrl: "https://server.test" }),
    ).rejects.toBeInstanceOf(PlusNetworkError);
  });

  it("requires a server URL for the native client", async () => {
    enterDesktop();

    await expect(fetchPlusState()).rejects.toBeInstanceOf(PlusUnavailableError);
    expect(desktop.requestPlus).not.toHaveBeenCalled();
  });
});
