import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getDiscordPresenceEnabled,
  getDiscordPresenceStatus,
  setDiscordPresenceEnabled,
  setDiscordPresenceEntitled,
} from "@/lib/discordPresence";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

beforeEach(() => {
  invokeMock.mockReset();
});

describe("discord presence bridge", () => {
  it("reads the persisted switch", async () => {
    invokeMock.mockResolvedValue(true);

    await expect(getDiscordPresenceEnabled()).resolves.toBe(true);
    expect(invokeMock).toHaveBeenCalledWith(
      "get_discord_presence_enabled",
      undefined,
    );
  });

  it("stores the user switch", async () => {
    invokeMock.mockResolvedValue(undefined);

    await setDiscordPresenceEnabled(true);
    expect(invokeMock).toHaveBeenCalledWith("set_discord_presence_enabled", {
      enabled: true,
    });

    await setDiscordPresenceEnabled(false);
    expect(invokeMock).toHaveBeenLastCalledWith(
      "set_discord_presence_enabled",
      { enabled: false },
    );
  });

  it("reports the subscription entitlement", async () => {
    invokeMock.mockResolvedValue(undefined);

    await setDiscordPresenceEntitled(true);
    expect(invokeMock).toHaveBeenCalledWith("set_discord_presence_entitled", {
      entitled: true,
    });
  });

  it("reads the live status", async () => {
    const status = {
      enabled: true,
      entitled: true,
      connected: true,
      published: "Battlefield 2",
      lastError: null,
    };
    invokeMock.mockResolvedValue(status);

    await expect(getDiscordPresenceStatus()).resolves.toEqual(status);
    expect(invokeMock).toHaveBeenCalledWith(
      "get_discord_presence_status",
      undefined,
    );
  });
});
