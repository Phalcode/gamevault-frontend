import { describe, expect, it } from "vitest";
import type { InstalledGameInfo } from "@/hooks/useInstalledGames";
import { buildSteamShortcutGames } from "@/utils/steamShortcuts";

const IDENTIFIERS = ["https://server.test", "uuid-1"];

function installed(overrides: Partial<InstalledGameInfo>): InstalledGameInfo {
  return {
    gameId: 1,
    gameTitle: "Folder Name",
    gameMetadata: null,
    cachedMetadata: null,
    gameType: null,
    versionId: 1,
    versionName: "1.0",
    installationDirectory: "",
    versionDirectory: "v1",
    owners: [],
    installedAt: 100,
    lastPlayedAt: 0,
    ...overrides,
  };
}

function owner(gameId: number, identifiers = IDENTIFIERS) {
  return { serverUrl: identifiers[0], identifiers, gameId };
}

describe("buildSteamShortcutGames", () => {
  it("only includes installs owned by the current server", () => {
    const games = buildSteamShortcutGames({
      installedGames: [
        installed({ gameId: 344, owners: [owner(344)] }),
        installed({
          gameId: 14,
          owners: [{ ...owner(14), identifiers: ["https://other.test"] }],
        }),
        installed({ gameId: 99, owners: [] }),
      ],
      serverIdentifiers: IDENTIFIERS,
    });

    expect(games.map((game) => game.gameId)).toEqual([344]);
  });

  it("collapses multiple installed versions to the newest install", () => {
    const games = buildSteamShortcutGames({
      installedGames: [
        installed({
          gameId: 344,
          owners: [owner(344)],
          installedAt: 100,
          versionDirectory: "v1",
        }),
        installed({
          gameId: 344,
          owners: [owner(344)],
          installedAt: 500,
          versionDirectory: "v2",
        }),
      ],
      serverIdentifiers: IDENTIFIERS,
    });

    expect(games).toHaveLength(1);
    expect(games[0].gameId).toBe(344);
  });

  it("prefers the server game id over the install's local id", () => {
    const games = buildSteamShortcutGames({
      installedGames: [
        installed({
          gameId: 42,
          owners: [{ ...owner(344), serverUrl: "https://server.test", identifiers: IDENTIFIERS }],
        }),
      ],
      serverIdentifiers: IDENTIFIERS,
    });

    expect(games[0].gameId).toBe(344);
  });

  it("uses the metadata title and media ids when available", () => {
    const games = buildSteamShortcutGames({
      installedGames: [
        installed({
          gameId: 344,
          owners: [owner(344)],
          gameTitle: "while True - learn()",
          cachedMetadata: {
            metadata: {
              title: "while True: learn()",
              cover: { id: 7 },
              background: { id: 9 },
            },
          },
        }),
      ],
      serverIdentifiers: IDENTIFIERS,
    });

    expect(games[0]).toEqual({
      gameId: 344,
      title: "while True: learn()",
      coverMediaId: 7,
      backgroundMediaId: 9,
    });
  });

  it("falls back to the folder title and drops unusable media ids", () => {
    const games = buildSteamShortcutGames({
      installedGames: [
        installed({
          gameId: 344,
          owners: [owner(344)],
          gameTitle: "while True - learn()",
          gameMetadata: {
            metadata: { title: "  ", cover: { id: "not-a-number" } },
          },
        }),
      ],
      serverIdentifiers: IDENTIFIERS,
    });

    expect(games[0]).toEqual({
      gameId: 344,
      title: "while True - learn()",
      coverMediaId: null,
      backgroundMediaId: null,
    });
  });

  it("is sorted by game id for a stable sync signature", () => {
    const games = buildSteamShortcutGames({
      installedGames: [
        installed({ gameId: 900, owners: [owner(900)] }),
        installed({ gameId: 12, owners: [owner(12)] }),
        installed({ gameId: 344, owners: [owner(344)] }),
      ],
      serverIdentifiers: IDENTIFIERS,
    });

    expect(games.map((game) => game.gameId)).toEqual([12, 344, 900]);
  });
});
