// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDeepLinks } from "@/hooks/useDeepLinks";

const mocks = vi.hoisted(() => ({
  auth: null as null | { access_token: string },
  bootstrapping: false,
  serverUrl: "https://server.test",
  takePendingInteropLinks: vi.fn(async (): Promise<string[]> => []),
  findInstalledGameById: vi.fn(async (): Promise<unknown> => null),
  launchInstalledGameById: vi.fn(async () => {}),
  waitForPlusEntitlement: vi.fn(),
  openExternalUrl: vi.fn(async () => {}),
  trackEvent: vi.fn(),
  listener: null as null | (() => void),
  unlisten: vi.fn(),
}));

vi.mock("@/utils/tauri", () => ({
  isTauriApp: () => true,
  isTauriDesktop: () => true,
  openExternalUrl: mocks.openExternalUrl,
}));

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    auth: mocks.auth,
    bootstrapping: mocks.bootstrapping,
    serverUrl: mocks.serverUrl,
  }),
}));

vi.mock("@/hooks/useServerStatus", () => ({
  useServerStatus: () => ({ info: null, loading: false }),
}));

vi.mock("@/lib/interop", () => ({
  INTEROP_WAKE_EVENT: "interop-link-available",
  takePendingInteropLinks: mocks.takePendingInteropLinks,
  respondInteropQuery: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: async () => [],
  onOpenUrl: async () => () => {},
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async (_event: string, handler: () => void) => {
    mocks.listener = handler;
    return mocks.unlisten;
  },
}));

vi.mock("@/utils/installedGames", () => ({
  findInstalledGameById: mocks.findInstalledGameById,
}));

vi.mock("@/utils/launchInstalledGame", () => ({
  launchInstalledGameById: mocks.launchInstalledGameById,
}));

vi.mock("@/utils/analytics", () => ({
  trackEvent: mocks.trackEvent,
}));

vi.mock("@/utils/plusEntitlement", () => ({
  waitForPlusEntitlement: mocks.waitForPlusEntitlement,
}));

function Probe() {
  useDeepLinks();
  const location = useLocation();
  return (
    <div>
      <span data-testid="path">{location.pathname}</span>
      <span data-testid="state">{JSON.stringify(location.state)}</span>
    </div>
  );
}

function renderProbe() {
  return render(
    <MemoryRouter initialEntries={["/library"]}>
      <Probe />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  sessionStorage.clear();
  mocks.auth = { access_token: "token" };
  mocks.bootstrapping = false;
  mocks.takePendingInteropLinks.mockReset();
  mocks.takePendingInteropLinks.mockResolvedValue([]);
  mocks.findInstalledGameById.mockReset();
  mocks.findInstalledGameById.mockResolvedValue(null);
  mocks.launchInstalledGameById.mockClear();
  mocks.waitForPlusEntitlement.mockReset();
  mocks.waitForPlusEntitlement.mockResolvedValue({
    known: true,
    active: true,
    checkoutUrl: "https://checkout.test",
  });
  mocks.openExternalUrl.mockClear();
  mocks.trackEvent.mockClear();
  mocks.listener = null;
});

afterEach(() => {
  sessionStorage.clear();
});

describe("useDeepLinks", () => {
  it("applies an install link handed over by the client API queue", async () => {
    mocks.takePendingInteropLinks
      .mockResolvedValueOnce(["gamevault://install?gameid=7&versionid=9"])
      .mockResolvedValue([]);

    renderProbe();
    await waitFor(() =>
      expect(screen.getByTestId("path").textContent).toBe("/library/7"),
    );
    expect(JSON.parse(screen.getByTestId("state").textContent || "{}")).toEqual({
      fromDeepLink: true,
      autoInstall: { versionId: 9 },
    });
  });

  it("launches an installed game for start links without navigating", async () => {
    mocks.findInstalledGameById.mockResolvedValue({ gameId: 7 });
    mocks.takePendingInteropLinks
      .mockResolvedValueOnce(["gamevault://start?gameid=7"])
      .mockResolvedValue([]);

    renderProbe();
    await waitFor(() =>
      expect(mocks.launchInstalledGameById).toHaveBeenCalledWith(7, [
        "https://server.test",
      ]),
    );
    expect(screen.getByTestId("path").textContent).toBe("/library");
  });

  it("opens the plus checkout instead of installing without a subscription", async () => {
    mocks.waitForPlusEntitlement.mockResolvedValue({
      known: true,
      active: false,
      checkoutUrl: "https://checkout.test",
    });
    mocks.takePendingInteropLinks
      .mockResolvedValueOnce(["gamevault://install?gameid=7&versionid=9"])
      .mockResolvedValue([]);

    renderProbe();
    await waitFor(() =>
      expect(mocks.openExternalUrl).toHaveBeenCalledWith(
        "https://checkout.test",
      ),
    );
    expect(screen.getByTestId("path").textContent).toBe("/library");
  });

  it("opens the plus checkout instead of uninstalling without a subscription", async () => {
    mocks.waitForPlusEntitlement.mockResolvedValue({
      known: true,
      active: false,
      checkoutUrl: "https://checkout.test",
    });
    mocks.findInstalledGameById.mockResolvedValue({ gameId: 7 });
    mocks.takePendingInteropLinks
      .mockResolvedValueOnce(["gamevault://uninstall?gameid=7"])
      .mockResolvedValue([]);

    renderProbe();
    await waitFor(() =>
      expect(mocks.openExternalUrl).toHaveBeenCalledWith(
        "https://checkout.test",
      ),
    );
    expect(screen.getByTestId("path").textContent).toBe("/library");
  });

  it("shows the game page instead of auto-installing without a subscription", async () => {
    mocks.waitForPlusEntitlement.mockResolvedValue({
      known: true,
      active: false,
      checkoutUrl: "https://checkout.test",
    });
    mocks.takePendingInteropLinks
      .mockResolvedValueOnce(["gamevault://start?gameid=7"])
      .mockResolvedValue([]);

    renderProbe();
    await waitFor(() =>
      expect(screen.getByTestId("path").textContent).toBe("/library/7"),
    );
    expect(
      JSON.parse(screen.getByTestId("state").textContent || "{}"),
    ).toEqual({ fromDeepLink: true });
    expect(mocks.openExternalUrl).not.toHaveBeenCalled();
  });

  it("auto-installs a missing game for start when subscribed", async () => {
    mocks.takePendingInteropLinks
      .mockResolvedValueOnce(["gamevault://start?gameid=7"])
      .mockResolvedValue([]);

    renderProbe();
    await waitFor(() =>
      expect(screen.getByTestId("path").textContent).toBe("/library/7"),
    );
    expect(
      JSON.parse(screen.getByTestId("state").textContent || "{}"),
    ).toEqual({
      fromDeepLink: true,
      autoInstall: { versionId: null },
    });
  });

  it("opens the game page when start has autoinstall disabled", async () => {
    mocks.takePendingInteropLinks
      .mockResolvedValueOnce([
        "gamevault://start?gameid=7&autoinstall=false",
      ])
      .mockResolvedValue([]);

    renderProbe();
    await waitFor(() =>
      expect(screen.getByTestId("path").textContent).toBe("/library/7"),
    );
    expect(
      JSON.parse(screen.getByTestId("state").textContent || "{}"),
    ).toEqual({ fromDeepLink: true });
  });

  it("opens the settings with the uninstall request", async () => {
    mocks.findInstalledGameById.mockResolvedValue({ gameId: 7 });
    mocks.takePendingInteropLinks
      .mockResolvedValueOnce(["gamevault://uninstall?gameid=7"])
      .mockResolvedValue([]);

    renderProbe();
    await waitFor(() =>
      expect(screen.getByTestId("path").textContent).toBe("/library/7"),
    );
    expect(
      JSON.parse(screen.getByTestId("state").textContent || "{}"),
    ).toEqual({
      fromDeepLink: true,
      openSettings: true,
      autoUninstall: true,
    });
  });

  it("parks an action while signed out and applies it after login", async () => {
    mocks.auth = null;
    mocks.takePendingInteropLinks
      .mockResolvedValueOnce(["gamevault://install?gameid=7&versionid=9"])
      .mockResolvedValue([]);

    const { rerender } = renderProbe();
    await waitFor(() =>
      expect(sessionStorage.getItem("gv_pending_deeplink")).toContain(
        "\"install\"",
      ),
    );
    expect(screen.getByTestId("path").textContent).toBe("/library");

    mocks.auth = { access_token: "token" };
    rerender(
      <MemoryRouter initialEntries={["/library"]}>
        <Probe />
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("path").textContent).toBe("/library/7"),
    );
  });

  it("drains new links when the native side wakes the webview", async () => {
    renderProbe();
    await waitFor(() => expect(mocks.listener).not.toBeNull());

    mocks.takePendingInteropLinks
      .mockResolvedValueOnce(["gamevault://install?gameid=7&versionid=9"])
      .mockResolvedValue([]);
    mocks.listener?.();

    await waitFor(() =>
      expect(screen.getByTestId("path").textContent).toBe("/library/7"),
    );
  });
});
