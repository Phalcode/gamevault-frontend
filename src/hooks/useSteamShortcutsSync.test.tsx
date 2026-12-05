// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSteamShortcutsSync } from "@/hooks/useSteamShortcutsSync";

const mocks = vi.hoisted(() => ({
  isTauri: true,
  plusLoading: false,
  gamesLoading: false,
  syncSteamShortcuts: vi.fn(),
  listen: vi.fn(),
  listener: null as null | (() => void),
  unlisten: vi.fn(),
  installedGames: [
    {
      gameId: 344,
      gameTitle: "while True - learn()",
      gameMetadata: null,
      cachedMetadata: null,
      gameType: null,
      versionId: 1,
      versionName: "1.0",
      installationDirectory: "",
      versionDirectory: "v1",
      owners: [
        {
          serverUrl: "https://server.test",
          identifiers: ["https://server.test"],
          gameId: 344,
        },
      ],
      installedAt: 100,
      lastPlayedAt: 0,
    },
  ],
}));

vi.mock("@/utils/tauri", () => ({
  isTauriApp: () => mocks.isTauri,
}));

vi.mock("@/context/GameVaultPlusContext", () => ({
  useGameVaultPlus: () => ({
    state: { available: true, status: "active" },
    loading: mocks.plusLoading,
  }),
}));

vi.mock("@/lib/plus/config", () => ({
  isActiveSubscription: () => true,
}));

vi.mock("@/hooks/useInstalledGames", () => ({
  useInstalledGames: () => ({
    installedGames: mocks.installedGames,
    loading: mocks.gamesLoading,
    serverIdentifiers: ["https://server.test"],
    serverNamespace: "namespace-1",
  }),
}));

vi.mock("@/lib/steamShortcuts", () => ({
  syncSteamShortcuts: mocks.syncSteamShortcuts,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: mocks.listen,
}));

beforeEach(() => {
  vi.useFakeTimers();
  mocks.isTauri = true;
  mocks.plusLoading = false;
  mocks.gamesLoading = false;
  mocks.syncSteamShortcuts.mockReset();
  mocks.syncSteamShortcuts.mockResolvedValue({ managed: 1 });
  mocks.listener = null;
  mocks.unlisten.mockReset();
  mocks.listen.mockReset();
  mocks.listen.mockImplementation(async (_event: string, handler: () => void) => {
    mocks.listener = handler;
    return mocks.unlisten;
  });
});

afterEach(() => {
  vi.useRealTimers();
});

async function flushDebounce() {
  await act(async () => {
    vi.advanceTimersByTime(1500);
  });
  // Let the queued sync promise settle before asserting.
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("useSteamShortcutsSync", () => {
  it("syncs the current-server games after the debounce", async () => {
    const { unmount } = renderHook(() => useSteamShortcutsSync());
    await flushDebounce();

    expect(mocks.syncSteamShortcuts).toHaveBeenCalledWith("namespace-1", [
      {
        gameId: 344,
        title: "while True - learn()",
        coverMediaId: null,
        backgroundMediaId: null,
      },
    ]);
    unmount();
  });

  it("waits for the installed games and the plus state to load", async () => {
    mocks.gamesLoading = true;
    mocks.plusLoading = true;
    const { rerender, unmount } = renderHook(() => useSteamShortcutsSync());
    await flushDebounce();
    expect(mocks.syncSteamShortcuts).not.toHaveBeenCalled();

    mocks.gamesLoading = false;
    mocks.plusLoading = false;
    rerender();
    await flushDebounce();
    expect(mocks.syncSteamShortcuts).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("syncs again when the native side asks for it", async () => {
    const { unmount } = renderHook(() => useSteamShortcutsSync());
    await flushDebounce();
    expect(mocks.syncSteamShortcuts).toHaveBeenCalledTimes(1);

    await act(async () => {
      mocks.listener?.();
    });
    await flushDebounce();
    expect(mocks.syncSteamShortcuts).toHaveBeenCalledTimes(2);
    unmount();
  });

  it("does nothing on the web build", async () => {
    mocks.isTauri = false;
    const { unmount } = renderHook(() => useSteamShortcutsSync());
    await flushDebounce();

    expect(mocks.syncSteamShortcuts).not.toHaveBeenCalled();
    expect(mocks.listen).not.toHaveBeenCalled();
    unmount();
  });
});
