// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import GameVaultPlus from "@/pages/GameVaultPlus";
import type { PlusState } from "@/lib/plus/types";

const mocks = vi.hoisted(() => ({
  value: null as unknown as Record<string, unknown>,
  trackEvent: vi.fn(),
  discord: {
    getDiscordPresenceEnabled: vi.fn(async () => true),
    getDiscordPresenceStatus: vi.fn(async () => ({
      enabled: true,
      entitled: true,
      connected: true,
      published: "Demo Game" as string | null,
      lastError: null,
    })),
    setDiscordPresenceEnabled: vi.fn(async () => {}),
    setDiscordPresenceEntitled: vi.fn(async () => {}),
  },
  steam: {
    getSteamShortcutsEnabled: vi.fn(async () => true),
    getSteamShortcutsStatus: vi.fn(async () => ({
      available: true,
      enabled: true,
      entitled: true,
      steamRoot: "M:\\Software\\Steam",
      accountId: "366274580",
      managed: 3,
      lastSyncedAt: 1_700_000_000_000,
      error: null as string | null,
    })),
    setSteamShortcutsEnabled: vi.fn(async () => {}),
    setSteamShortcutsEntitled: vi.fn(async () => {}),
    syncSteamShortcuts: vi.fn(async () => ({ managed: 3 })),
  },
}));

vi.mock("@/context/GameVaultPlusContext", () => ({
  useGameVaultPlus: () => mocks.value,
}));

vi.mock("@/utils/analytics", () => ({
  trackEvent: mocks.trackEvent,
}));

vi.mock("@/lib/discordPresence", () => mocks.discord);

vi.mock("@/lib/steamShortcuts", () => mocks.steam);

const links = {
  account: "https://phalco.de/account",
  checkout: "https://phalco.de/products/gamevault-plus/checkout",
  checkoutWithPaywall:
    "https://phalco.de/products/gamevault-plus/checkout?hit_paywall=true",
  learnMore: "https://gamevau.lt/docs/gamevault-plus/introduction",
};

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
  links,
};

const linked: PlusState = {
  ...signedOut,
  linked: true,
  displayName: "Demo User",
  entitled: true,
  currentPeriodStart: "2026-01-01T00:00:00.000Z",
  currentPeriodEnd: "2027-01-01T00:00:00.000Z",
};

function setValue(overrides: Record<string, unknown> = {}) {
  mocks.value = {
    state: signedOut,
    loading: false,
    busy: null,
    actionError: null,
    notice: null,
    popupBlocked: false,
    refresh: vi.fn(async () => {}),
    login: vi.fn(async () => {}),
    logout: vi.fn(async () => {}),
    recheck: vi.fn(async () => {}),
    startInThisWindow: vi.fn(),
    clearNotice: vi.fn(),
    ...overrides,
  };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <GameVaultPlus />
    </MemoryRouter>,
  );
}

afterEach(() => {
  mocks.trackEvent.mockClear();
  mocks.discord.getDiscordPresenceEnabled.mockClear();
  mocks.discord.setDiscordPresenceEnabled.mockClear();
  mocks.discord.getDiscordPresenceStatus.mockClear();
  mocks.steam.getSteamShortcutsEnabled.mockClear();
  mocks.steam.setSteamShortcutsEnabled.mockClear();
  mocks.steam.getSteamShortcutsStatus.mockClear();
  vi.restoreAllMocks();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

function enterDesktop() {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
}

describe("GameVaultPlus page", () => {
  it("shows the Phalcode login for a signed-out user", () => {
    setValue();
    renderPage();
    expect(
      screen.getByText("Upgrade to GameVault+ for a premium subscription", {
        exact: false,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("You are not logged in")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /login or register/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Please link your Phalcode Account or create a new one to use GameVault+",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "These features unlock with an active GameVault+ subscription.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("list")).toHaveAttribute("aria-disabled", "true");
  });

  it("shows linked but not subscribed", () => {
    setValue({ state: { ...linked, entitled: false } });
    renderPage();
    expect(screen.getByText(/Logged in as/)).toBeInTheDocument();
    expect(screen.getByText("Demo User")).toBeInTheDocument();
    expect(
      screen.getByText("You are not subscribed to GameVault+"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /subscribe to gamevault\+/i }),
    ).toHaveAttribute("href", links.checkoutWithPaywall);
    expect(screen.getByRole("button", { name: /logout/i })).toBeInTheDocument();
    expect(screen.queryByText("Renewal Date:")).not.toBeInTheDocument();
  });

  it("shows the subscribed state with dates and billing", () => {
    setValue({ state: linked });
    renderPage();
    expect(screen.getByText("Awesome!")).toBeInTheDocument();
    expect(
      screen.getByText(/You are subscribed to GameVault\+/),
    ).toBeInTheDocument();
    expect(screen.getByText("Subscribed since:")).toBeInTheDocument();
    expect(screen.getByText("Renewal Date:")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /manage billing/i }),
    ).toHaveAttribute("href", links.account);
    expect(
      screen.getByRole("button", { name: /recheck license/i }),
    ).toBeInTheDocument();
    const list = screen.getByRole("list");
    expect(list.getAttribute("aria-disabled")).not.toBe("true");
    expect(list.className).not.toContain("opacity-60");
  });

  it("never hides the page when the GameVault+ service is unavailable", () => {
    setValue({
      state: {
        ...signedOut,
        available: false,
        unavailableReason: "not_configured",
      },
      actionError: "Couldn't reach the GameVault+ service.",
    });
    renderPage();
    expect(screen.getByText("You are not logged in")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /login or register/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Couldn't reach the GameVault+ service."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        /isn't available|isn't configured|not set up|disabled/i,
      ),
    ).not.toBeInTheDocument();
  });

  it("wires login, recheck and logout", () => {
    const login = vi.fn(async () => {});
    setValue({ login });
    const { rerender } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: /login or register/i }));
    expect(login).toHaveBeenCalled();

    const recheck = vi.fn(async () => {});
    setValue({ state: linked, recheck });
    rerender(
      <MemoryRouter>
        <GameVaultPlus />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: /recheck license/i }));
    expect(recheck).toHaveBeenCalled();

    const logout = vi.fn(async () => {});
    setValue({ state: linked, logout });
    rerender(
      <MemoryRouter>
        <GameVaultPlus />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: /logout/i }));
    expect(logout).toHaveBeenCalled();
  });

  it("offers the full-window fallback when the popup is blocked", () => {
    const startInThisWindow = vi.fn();
    setValue({ popupBlocked: true, startInThisWindow });
    renderPage();
    fireEvent.click(
      screen.getByRole("button", { name: /continue in this window/i }),
    );
    expect(startInThisWindow).toHaveBeenCalled();
  });

  it("shows and dismisses notices", () => {
    const clearNotice = vi.fn();
    setValue({ notice: "Signed out of Phalcode.", clearNotice });
    renderPage();
    expect(screen.getByText("Signed out of Phalcode.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /dismiss message/i }));
    expect(clearNotice).toHaveBeenCalled();
  });

  it("opens external links safely", () => {
    setValue();
    renderPage();
    const learn = screen.getByRole("link", {
      name: /click here to learn more/i,
    });
    expect(learn).toHaveAttribute("target", "_blank");
    expect(learn).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("offers the Discord sync switch on the card in the desktop app", async () => {
    enterDesktop();
    setValue({ state: linked });
    renderPage();

    const toggle = await screen.findByRole("switch", {
      name: /discord rich presence sync/i,
    });
    await waitFor(() => expect(toggle).toBeChecked());
    expect(
      await screen.findByText(/Sharing “Demo Game” with Discord/),
    ).toBeInTheDocument();

    fireEvent.click(toggle);
    await waitFor(() =>
      expect(mocks.discord.setDiscordPresenceEnabled).toHaveBeenCalledWith(
        false,
      ),
    );
  });

  it("keeps the Discord sync switch locked without an active subscription", async () => {
    enterDesktop();
    setValue({ state: signedOut });
    renderPage();

    const toggle = await screen.findByRole("switch", {
      name: /discord rich presence sync/i,
    });
    await waitFor(() => expect(toggle).toBeDisabled());
  });

  it("hides the Discord sync switch on the web build", () => {
    setValue({ state: linked });
    renderPage();
    expect(
      screen.queryByRole("switch", { name: /discord rich presence sync/i }),
    ).not.toBeInTheDocument();
  });

  it("offers the Steam sync switch on the card in the desktop app", async () => {
    enterDesktop();
    setValue({ state: linked });
    renderPage();

    const toggle = await screen.findByRole("switch", {
      name: /steam library sync/i,
    });
    await waitFor(() => expect(toggle).toBeChecked());
    expect(
      await screen.findByText(/games synced to Steam\. Restart Steam/),
    ).toBeInTheDocument();

    fireEvent.click(toggle);
    await waitFor(() =>
      expect(mocks.steam.setSteamShortcutsEnabled).toHaveBeenCalledWith(false),
    );
  });

  it("keeps the Steam sync switch locked without an active subscription", async () => {
    enterDesktop();
    setValue({ state: signedOut });
    renderPage();

    const toggle = await screen.findByRole("switch", {
      name: /steam library sync/i,
    });
    await waitFor(() => expect(toggle).toBeDisabled());
  });

  it("hides the Steam sync switch on the web build", () => {
    setValue({ state: linked });
    renderPage();
    expect(
      screen.queryByRole("switch", { name: /steam library sync/i }),
    ).not.toBeInTheDocument();
  });
});
