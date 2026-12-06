// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import {
  GameVaultPlusProvider,
  useGameVaultPlus,
} from "@/context/GameVaultPlusContext";
import type { PlusState } from "@/lib/plus/types";

const mocks = vi.hoisted(() => ({
  showAlert: vi.fn(async () => true),
  trackEvent: vi.fn(),
  navigateTo: vi.fn(),
  serverUrl: "https://server.test",
  requestPlus: vi.fn(),
  loginPlus: vi.fn(),
  endPlusSession: vi.fn(async () => {}),
  setDiscordPresenceEntitled: vi.fn(async () => {}),
  setSteamShortcutsEntitled: vi.fn(async () => {}),
  publishPlusEntitlement: vi.fn(),
  resetPlusEntitlement: vi.fn(),
}));

vi.mock("@/context/AlertDialogContext", () => ({
  useAlertDialog: () => ({ showAlert: mocks.showAlert }),
}));

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ serverUrl: mocks.serverUrl }),
}));

vi.mock("@/utils/analytics", () => ({
  trackEvent: mocks.trackEvent,
}));

vi.mock("@/lib/plus/navigation", () => ({
  navigateTo: mocks.navigateTo,
}));

vi.mock("@/lib/plus/desktop", () => ({
  requestPlus: mocks.requestPlus,
  loginPlus: mocks.loginPlus,
  endPlusSession: mocks.endPlusSession,
}));

vi.mock("@/lib/discordPresence", () => ({
  setDiscordPresenceEntitled: mocks.setDiscordPresenceEntitled,
}));

vi.mock("@/lib/steamShortcuts", () => ({
  setSteamShortcutsEntitled: mocks.setSteamShortcutsEntitled,
}));

vi.mock("@/utils/plusEntitlement", () => ({
  publishPlusEntitlement: mocks.publishPlusEntitlement,
  resetPlusEntitlement: mocks.resetPlusEntitlement,
}));

const signedOut: PlusState = {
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

const linked: PlusState = {
  ...signedOut,
  linked: true,
  displayName: "Demo User",
  entitled: true,
  currentPeriodStart: "2026-01-01T00:00:00.000Z",
  currentPeriodEnd: "2027-01-01T00:00:00.000Z",
};

function json(body: unknown, status = 200, contentType = "application/json") {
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

function renderProvider(initialEntry = "/gamevault-plus") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <GameVaultPlusProvider>
        <Probe />
      </GameVaultPlusProvider>
    </MemoryRouter>,
  );
}

function Probe() {
  const c = useGameVaultPlus();
  return (
    <div>
      <span data-testid="available">{String(c.state.available)}</span>
      <span data-testid="linked">{String(c.state.linked)}</span>
      <span data-testid="reason">{c.state.unavailableReason ?? ""}</span>
      <span data-testid="displayName">{c.state.displayName ?? ""}</span>
      <span data-testid="busy">{c.busy ?? "none"}</span>
      <span data-testid="notice">{c.notice ?? ""}</span>
      <span data-testid="error">{c.actionError ?? ""}</span>
      <span data-testid="popupBlocked">{String(c.popupBlocked)}</span>
      <button onClick={() => void c.login()}>login</button>
      <button onClick={() => void c.logout()}>logout</button>
      <button onClick={() => void c.recheck()}>recheck</button>
    </div>
  );
}

function fakePopup() {
  return {
    closed: false,
    focus: vi.fn(),
    close: vi.fn(),
  } as unknown as Window;
}

function authMessage(ok: boolean, reason?: string, source?: Window) {
  return new MessageEvent("message", {
    data: { type: "gamevault:plus:auth", version: 1, ok, reason },
    origin: window.location.origin,
    source: source as unknown as MessageEventSource,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  mocks.showAlert.mockClear();
  mocks.showAlert.mockResolvedValue(true);
  mocks.trackEvent.mockClear();
  mocks.navigateTo.mockClear();
  mocks.requestPlus.mockReset();
  mocks.loginPlus.mockReset();
  mocks.endPlusSession.mockClear();
  mocks.serverUrl = "https://server.test";
  mocks.setDiscordPresenceEntitled.mockClear();
  mocks.setSteamShortcutsEntitled.mockClear();
  mocks.publishPlusEntitlement.mockClear();
  mocks.resetPlusEntitlement.mockClear();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  localStorage.clear();
});

function enterDesktop() {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
}

describe("GameVaultPlusProvider", () => {
  it("loads the state and shows signed out", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(signedOut)),
    );
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("available").textContent).toBe("true"),
    );
    expect(screen.getByTestId("linked").textContent).toBe("false");
  });

  it("marks unsupported deployments as unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json("<html></html>", 200, "text/html")),
    );
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("reason").textContent).toBe(
        "unsupported_deployment",
      ),
    );
    expect(screen.getByTestId("available").textContent).toBe("false");
  });

  it("reports an unreachable service without crashing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("offline");
      }),
    );
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("reason").textContent).toBe("unreachable"),
    );
    expect(screen.getByTestId("error").textContent).toContain(
      "Couldn't reach the GameVault+ service",
    );
  });

  it("logs in through the popup and refreshes the state", async () => {
    let sessionCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/session")) {
          sessionCalls += 1;
          return json(sessionCalls === 1 ? signedOut : linked);
        }
        return json(signedOut);
      }),
    );
    const popup = fakePopup();
    vi.spyOn(window, "open").mockReturnValue(popup);

    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("available").textContent).toBe("true"),
    );

    fireEvent.click(screen.getByText("login"));
    window.dispatchEvent(authMessage(true, "connected", popup));

    await waitFor(() =>
      expect(screen.getByTestId("linked").textContent).toBe("true"),
    );
    expect(screen.getByTestId("notice").textContent).toBe(
      "Connected to Phalcode.",
    );
    expect(screen.getByTestId("busy").textContent).toBe("none");
  });

  it("reports a blocked popup so the page can offer a fallback", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(signedOut)),
    );
    vi.spyOn(window, "open").mockReturnValue(null);
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("available").textContent).toBe("true"),
    );

    fireEvent.click(screen.getByText("login"));
    await waitFor(() =>
      expect(screen.getByTestId("popupBlocked").textContent).toBe("true"),
    );
  });

  it("shows a neutral notice when the popup is cancelled", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(signedOut)),
    );
    const popup = fakePopup();
    vi.spyOn(window, "open").mockReturnValue(popup);
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("available").textContent).toBe("true"),
    );

    fireEvent.click(screen.getByText("login"));
    window.dispatchEvent(authMessage(false, "cancelled", popup));

    await waitFor(() =>
      expect(screen.getByTestId("notice").textContent).toContain(
        "Sign-in was cancelled",
      ),
    );
    expect(screen.getByTestId("linked").textContent).toBe("false");
  });

  it("confirms and performs logout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/logout")) {
          return json({
            state: signedOut,
            logoutUrl: "https://auth.example/logout",
          });
        }
        return json(linked);
      }),
    );
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("linked").textContent).toBe("true"),
    );

    fireEvent.click(screen.getByText("logout"));
    await waitFor(() => expect(mocks.showAlert).toHaveBeenCalled());
    expect(mocks.showAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Log out of Phalcode?",
        description: expect.stringContaining(
          "signs you out of your Phalcode account",
        ),
        affirmativeText: "Log out",
        negativeText: "Cancel",
      }),
    );
    await waitFor(() =>
      expect(mocks.navigateTo).toHaveBeenCalledWith(
        "https://auth.example/logout",
      ),
    );
    expect(screen.getByTestId("linked").textContent).toBe("false");
  });

  it("consumes the logged_out query parameter", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(signedOut)),
    );
    renderProvider("/gamevault-plus?plus=logged_out");
    await waitFor(() =>
      expect(screen.getByTestId("notice").textContent).toBe(
        "Logged out of Phalcode.",
      ),
    );
  });

  it("rechecks the license", async () => {
    let rechecked = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/recheck")) {
          rechecked = true;
          return json({ ...linked, displayName: "Rechecked User" });
        }
        return json(linked);
      }),
    );
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("linked").textContent).toBe("true"),
    );

    fireEvent.click(screen.getByText("recheck"));
    await waitFor(() => expect(rechecked).toBe(true));
    await waitFor(() =>
      expect(screen.getByTestId("displayName").textContent).toBe(
        "Rechecked User",
      ),
    );
    expect(screen.getByTestId("notice").textContent).toBe("License rechecked.");
  });

  it("consumes the plus query parameter from the full-window fallback", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(linked)),
    );
    renderProvider("/gamevault-plus?plus=connected");
    await waitFor(() =>
      expect(screen.getByTestId("notice").textContent).toBe(
        "Connected to Phalcode.",
      ),
    );
  });

  it("loads the state through the native client in the desktop app", async () => {
    enterDesktop();
    mocks.requestPlus.mockResolvedValue({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(linked),
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId("linked").textContent).toBe("true"),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.requestPlus).toHaveBeenCalledWith(
      "https://server.test",
      "GET",
      "/session",
    );
  });

  it("signs in through the native client in the desktop app", async () => {
    enterDesktop();
    let sessionCalls = 0;
    mocks.requestPlus.mockImplementation(async () => {
      sessionCalls += 1;
      return {
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(sessionCalls === 1 ? signedOut : linked),
      };
    });
    mocks.loginPlus.mockResolvedValue({ status: "success", reason: null });

    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("linked").textContent).toBe("false"),
    );

    fireEvent.click(screen.getByText("login"));
    await waitFor(() =>
      expect(mocks.loginPlus).toHaveBeenCalledWith("https://server.test"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("linked").textContent).toBe("true"),
    );
    expect(screen.getByTestId("notice").textContent).toBe(
      "Connected to Phalcode.",
    );
  });

  it("keeps the licence after a cancelled native sign-in", async () => {
    enterDesktop();
    mocks.requestPlus.mockResolvedValue({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(signedOut),
    });
    mocks.loginPlus.mockResolvedValue({ status: "cancelled", reason: null });

    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("available").textContent).toBe("true"),
    );

    fireEvent.click(screen.getByText("login"));
    await waitFor(() =>
      expect(screen.getByTestId("notice").textContent).toContain(
        "Sign-in was cancelled",
      ),
    );
    expect(screen.getByTestId("linked").textContent).toBe("false");
  });

  it("ends the Phalcode session in the desktop app after logout", async () => {
    enterDesktop();
    mocks.requestPlus.mockImplementation(async (_server, method, path) => ({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        path === "/logout"
          ? { state: signedOut, logoutUrl: "https://auth.example/logout" }
          : linked,
      ),
    }));

    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("linked").textContent).toBe("true"),
    );

    fireEvent.click(screen.getByText("logout"));
    await waitFor(() =>
      expect(mocks.endPlusSession).toHaveBeenCalledWith(
        "https://server.test",
        "https://auth.example/logout",
      ),
    );
    expect(mocks.navigateTo).not.toHaveBeenCalled();
    expect(screen.getByTestId("linked").textContent).toBe("false");
  });

  it("reports an active subscription to the Discord presence", async () => {
    enterDesktop();
    mocks.requestPlus.mockResolvedValue({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(linked),
    });

    renderProvider();
    await waitFor(() =>
      expect(mocks.setDiscordPresenceEntitled).toHaveBeenLastCalledWith(true),
    );
  });

  it("reports an inactive subscription to the Discord presence", async () => {
    enterDesktop();
    mocks.requestPlus.mockResolvedValue({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(signedOut),
    });

    renderProvider();
    await waitFor(() =>
      expect(mocks.setDiscordPresenceEntitled).toHaveBeenCalledWith(false),
    );
    expect(mocks.setDiscordPresenceEntitled).not.toHaveBeenCalledWith(true);
  });

  it("reports the subscription to the Steam sync", async () => {
    enterDesktop();
    mocks.requestPlus.mockResolvedValue({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(linked),
    });

    renderProvider();
    await waitFor(() =>
      expect(mocks.setSteamShortcutsEntitled).toHaveBeenLastCalledWith(true),
    );
  });

  it("does not report a pre-load inactive state to the Steam sync", async () => {
    enterDesktop();
    let resolvePlus: (value: unknown) => void = () => {};
    mocks.requestPlus.mockReturnValue(
      new Promise((resolve) => {
        resolvePlus = resolve;
      }),
    );

    renderProvider();
    // Before the session request resolves, nothing may be reported: an early
    // "inactive" would delete the user's Steam shortcuts on every start.
    expect(mocks.setSteamShortcutsEntitled).not.toHaveBeenCalled();

    resolvePlus({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(linked),
    });
    await waitFor(() =>
      expect(mocks.setSteamShortcutsEntitled).toHaveBeenCalledWith(true),
    );
  });

  it("leaves the Steam sync alone on the web build", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(linked)),
    );

    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("linked").textContent).toBe("true"),
    );
    expect(mocks.setSteamShortcutsEntitled).not.toHaveBeenCalled();
  });

  it("publishes the subscription for the client API gate", async () => {
    enterDesktop();
    mocks.requestPlus.mockResolvedValue({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(linked),
    });

    const view = renderProvider();
    await waitFor(() =>
      expect(mocks.publishPlusEntitlement).toHaveBeenLastCalledWith(
        expect.objectContaining({ known: true, active: true }),
      ),
    );

    view.unmount();
    expect(mocks.resetPlusEntitlement).toHaveBeenCalled();
  });

  it("does not report a definitive inactive state before the server is known", async () => {
    enterDesktop();
    mocks.serverUrl = "";
    renderProvider();

    await waitFor(() =>
      expect(mocks.publishPlusEntitlement).toHaveBeenCalled(),
    );
    for (const [snapshot] of mocks.publishPlusEntitlement.mock.calls) {
      expect(snapshot.known).toBe(false);
    }
  });

  it("leaves the Discord presence alone on the web build", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(linked)),
    );

    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("linked").textContent).toBe("true"),
    );
    expect(mocks.setDiscordPresenceEntitled).not.toHaveBeenCalled();
  });
});

