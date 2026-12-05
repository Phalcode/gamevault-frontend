import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getSteamShortcutsEnabled,
  getSteamShortcutsStatus,
  setSteamShortcutsEnabled,
  setSteamShortcutsEntitled,
  syncSteamShortcuts,
} from "@/lib/steamShortcuts";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

beforeEach(() => {
  invokeMock.mockReset();
});

describe("steam shortcuts bridge", () => {
  it("reads the persisted switch", async () => {
    invokeMock.mockResolvedValue(true);

    await expect(getSteamShortcutsEnabled()).resolves.toBe(true);
    expect(invokeMock).toHaveBeenCalledWith(
      "get_steam_shortcuts_enabled",
      undefined,
    );
  });

  it("stores the user switch", async () => {
    invokeMock.mockResolvedValue(undefined);

    await setSteamShortcutsEnabled(true);
    expect(invokeMock).toHaveBeenCalledWith("set_steam_shortcuts_enabled", {
      enabled: true,
    });
  });

  it("reports the subscription entitlement", async () => {
    invokeMock.mockResolvedValue(undefined);

    await setSteamShortcutsEntitled(false);
    expect(invokeMock).toHaveBeenCalledWith("set_steam_shortcuts_entitled", {
      entitled: false,
    });
  });

  it("sends the installed games with the server namespace", async () => {
    invokeMock.mockResolvedValue({ managed: 2 });

    const games = [
      { gameId: 344, title: "while True - learn()", coverMediaId: 7, backgroundMediaId: null },
    ];
    await syncSteamShortcuts("namespace", games);

    expect(invokeMock).toHaveBeenCalledWith("sync_steam_shortcuts", {
      serverNamespace: "namespace",
      games,
    });
  });

  it("reads the live status", async () => {
    const status = {
      available: true,
      enabled: true,
      entitled: true,
      steamRoot: "M:\\Software\\Steam",
      accountId: "366274580",
      managed: 3,
      lastSyncedAt: 1700000000000,
      error: null,
    };
    invokeMock.mockResolvedValue(status);

    await expect(getSteamShortcutsStatus()).resolves.toEqual(status);
    expect(invokeMock).toHaveBeenCalledWith(
      "get_steam_shortcuts_status",
      undefined,
    );
  });
});
