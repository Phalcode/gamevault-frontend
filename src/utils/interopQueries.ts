import type { InstalledGameInfo } from "@/hooks/useInstalledGames";

/**
 * Answers the named-pipe queries of the GameVault client APIs.
 *
 * The values mirror GameVault 1's pipe API: booleans are `True`/`False`, a
 * missing install directory is an empty string and failures use the legacy
 * `error: …` strings. `downloaded` means "installed or a download card
 * exists", the sensible GameVault 2 equivalent of the old Downloads view.
 */
export interface InteropQueryRequestLike {
  query: string;
  gameId: number | null;
}

export interface InteropQueryContext {
  loggedIn: boolean;
  serverUrl: string | null;
  appVersion: string;
  /** Installed game for the current server, if it is installed. */
  findInstalled: (gameId: number) => Promise<InstalledGameInfo | null>;
  /** Whether a download card exists for the game. */
  isDownloaded: (gameId: number) => boolean;
  /** Title from the server, or null when it cannot be loaded. */
  fetchGameTitle: (gameId: number) => Promise<string | null>;
  /** Base64 of the raw `/api/games?limit=-1` JSON, or null on failure. */
  fetchAllGamesBase64: () => Promise<string | null>;
}

function bool(value: boolean): string {
  return value ? "True" : "False";
}

export async function answerInteropQuery(
  request: InteropQueryRequestLike,
  context: InteropQueryContext,
): Promise<string> {
  const query = request.query.trim().toLowerCase();
  const gameId = request.gameId;

  const requiresGame = () => {
    if (!gameId) return "error: no game id";
    return null;
  };

  switch (query) {
    case "installed": {
      const missing = requiresGame();
      if (missing) return missing;
      return bool(Boolean(await context.findInstalled(gameId!)));
    }
    case "downloaded": {
      const missing = requiresGame();
      if (missing) return missing;
      const installed = await context.findInstalled(gameId!);
      return bool(Boolean(installed) || context.isDownloaded(gameId!));
    }
    case "exists": {
      const missing = requiresGame();
      if (missing) return missing;
      if (await context.findInstalled(gameId!)) return "True";
      return bool((await context.fetchGameTitle(gameId!)) !== null);
    }
    case "getname": {
      const missing = requiresGame();
      if (missing) return missing;
      const installed = await context.findInstalled(gameId!);
      const fetchedTitle = await context.fetchGameTitle(gameId!);
      const title =
        fetchedTitle ??
        (installed
          ? installed.cachedMetadata?.metadata?.title ||
            installed.gameTitle ||
            null
          : null);
      return title || "error: game not found";
    }
    case "getinstalldirectory": {
      const missing = requiresGame();
      if (missing) return missing;
      const installed = await context.findInstalled(gameId!);
      return installed?.installationDirectory ?? "";
    }
    case "getappversion":
      return context.appVersion;
    case "getserverurl":
      return context.serverUrl ?? "";
    case "isloggedin":
      return bool(context.loggedIn);
    case "getallgames":
      return (await context.fetchAllGamesBase64()) ?? "";
    default:
      return "error: invalid query";
  }
}

/** Base64 of a UTF-8 string (chunked so large game lists stay safe). */
export function base64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(index, index + chunkSize),
    );
  }
  return btoa(binary);
}
