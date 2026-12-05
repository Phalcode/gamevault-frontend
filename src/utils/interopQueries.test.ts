import { describe, expect, it, vi } from "vitest";
import type { InstalledGameInfo } from "@/hooks/useInstalledGames";
import {
  answerInteropQuery,
  base64Utf8,
  type InteropQueryContext,
} from "./interopQueries";

const INSTALLED: InstalledGameInfo = {
  gameId: 42,
  gameTitle: "Installed Folder Name",
  gameMetadata: null,
  cachedMetadata: null,
  gameType: "WINDOWS_PORTABLE",
  versionId: 1,
  versionName: "1.0",
  installationDirectory: "/games/Game/1.0",
  versionDirectory: "1.0",
  owners: [],
  installedAt: 100,
  lastPlayedAt: 0,
};

function context(
  overrides: Partial<InteropQueryContext> = {},
): InteropQueryContext {
  return {
    loggedIn: true,
    serverUrl: "https://server.test",
    appVersion: "17.3.0",
    findInstalled: vi.fn(async (gameId: number) =>
      gameId === 42 ? INSTALLED : null,
    ),
    isDownloaded: vi.fn(() => false),
    fetchGameTitle: vi.fn(async (gameId: number) =>
      gameId === 42 ? "Server Title" : null,
    ),
    fetchAllGamesBase64: vi.fn(async () => "W10="),
    ...overrides,
  };
}

describe("answerInteropQuery", () => {
  it("reports installed games", async () => {
    await expect(
      answerInteropQuery({ query: "Installed", gameId: 42 }, context()),
    ).resolves.toBe("True");
    await expect(
      answerInteropQuery({ query: "installed", gameId: 7 }, context()),
    ).resolves.toBe("False");
  });

  it("treats an installed game as downloaded", async () => {
    await expect(
      answerInteropQuery({ query: "downloaded", gameId: 42 }, context()),
    ).resolves.toBe("True");
  });

  it("counts a download card as downloaded", async () => {
    const isDownloaded = vi.fn((gameId: number) => gameId === 7);
    await expect(
      answerInteropQuery({ query: "downloaded", gameId: 7 }, context({ isDownloaded })),
    ).resolves.toBe("True");
    await expect(
      answerInteropQuery({ query: "downloaded", gameId: 8 }, context({ isDownloaded })),
    ).resolves.toBe("False");
  });

  it("reports existence from installs or the server", async () => {
    await expect(
      answerInteropQuery({ query: "exists", gameId: 42 }, context()),
    ).resolves.toBe("True");
    await expect(
      answerInteropQuery({ query: "exists", gameId: 7 }, context()),
    ).resolves.toBe("False");
  });

  it("prefers the server title for getname", async () => {
    await expect(
      answerInteropQuery({ query: "getname", gameId: 42 }, context()),
    ).resolves.toBe("Server Title");
  });

  it("falls back to the installed title when the server is unreachable", async () => {
    await expect(
      answerInteropQuery(
        { query: "getname", gameId: 42 },
        context({ fetchGameTitle: async () => null }),
      ),
    ).resolves.toBe("Installed Folder Name");
  });

  it("reports missing games", async () => {
    await expect(
      answerInteropQuery({ query: "getname", gameId: 7 }, context()),
    ).resolves.toBe("error: game not found");
  });

  it("returns the install directory", async () => {
    await expect(
      answerInteropQuery(
        { query: "getinstalldirectory", gameId: 42 },
        context(),
      ),
    ).resolves.toBe("/games/Game/1.0");
    await expect(
      answerInteropQuery(
        { query: "getinstalldirectory", gameId: 7 },
        context(),
      ),
    ).resolves.toBe("");
  });

  it("answers the environment queries", async () => {
    await expect(
      answerInteropQuery({ query: "getappversion", gameId: null }, context()),
    ).resolves.toBe("17.3.0");
    await expect(
      answerInteropQuery({ query: "getserverurl", gameId: null }, context()),
    ).resolves.toBe("https://server.test");
    await expect(
      answerInteropQuery({ query: "isloggedin", gameId: null }, context()),
    ).resolves.toBe("True");
    await expect(
      answerInteropQuery(
        { query: "isloggedin", gameId: null },
        context({ loggedIn: false }),
      ),
    ).resolves.toBe("False");
  });

  it("returns the base64 game list", async () => {
    await expect(
      answerInteropQuery({ query: "getallgames", gameId: null }, context()),
    ).resolves.toBe("W10=");
    await expect(
      answerInteropQuery(
        { query: "getallgames", gameId: null },
        context({ fetchAllGamesBase64: async () => null }),
      ),
    ).resolves.toBe("");
  });

  it("rejects invalid and id-less game queries", async () => {
    await expect(
      answerInteropQuery({ query: "nonsense", gameId: null }, context()),
    ).resolves.toBe("error: invalid query");
    await expect(
      answerInteropQuery({ query: "installed", gameId: null }, context()),
    ).resolves.toBe("error: no game id");
  });
});

describe("base64Utf8", () => {
  it("encodes UTF-8 text", () => {
    expect(base64Utf8("[]")).toBe("W10=");
    expect(base64Utf8("ümlaut")).toBe("w7xtbGF1dA==");
  });
});
