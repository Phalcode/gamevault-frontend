/**
 * Custom URI scheme handled by the desktop client.
 *
 * Registered in `src-tauri/tauri.conf.json > plugins.deep-link` so the
 * installers (Windows NSIS, Linux .desktop, macOS Info.plist) associate
 * `gamevault://` links with the app. The same actions are produced by the
 * desktop CLI and named pipe (see the GameVault client API docs).
 */
export const DEEP_LINK_SCHEME = "gamevault";

const GAME_ROUTE_PREFIX = "/library";

/** Something a `gamevault://` link asks the app to do. */
export type DeepLinkAction =
  | { kind: "focus" }
  | { kind: "show"; route: string }
  | { kind: "start"; gameId: number; autoInstall?: boolean }
  | { kind: "install"; gameId: number; versionId: number | null }
  | { kind: "uninstall"; gameId: number }
  | { kind: "query"; query: string; gameId: number | null };

interface ParsedLink {
  action: string;
  params: URLSearchParams;
}

/**
 * Translates a `gamevault://` URL into the action it should perform.
 *
 * Accepted shapes mirror GameVault 1 (the command is the URL host because
 * custom schemes have no standard path; path forms and the scheme-less legacy
 * form are accepted too):
 *
 *     gamevault://show?gameid=123          ->  open /library/123
 *     gamevault://show                    ->  bring the app forward
 *     gamevault://start?gameid=123        ->  launch (install if needed)
 *     gamevault://install?gameid=123&versionid=9
 *     gamevault://uninstall?gameid=123
 *     gamevault://query?query=installed&gameid=123
 *
 * Returns `null` for anything we do not handle (wrong scheme, unknown
 * command, missing or invalid id) so callers can ignore it silently.
 */
export function parseDeepLink(raw: string): DeepLinkAction | null {
  const link = parseLink(raw);
  if (!link) return null;

  const gameId = parseGameId(link.params);
  switch (link.action) {
    case "show": {
      if (param(link.params, "gameid") !== null) {
        // A malformed id is a broken link, not a request to focus the app.
        return gameId === null
          ? null
          : { kind: "show", route: `${GAME_ROUTE_PREFIX}/${gameId}` };
      }
      return { kind: "focus" };
    }
    case "start": {
      if (gameId === null) return null;
      return {
        kind: "start",
        gameId,
        autoInstall: parseAutoInstall(link.params),
      };
    }
    case "install": {
      if (gameId === null) return null;
      return {
        kind: "install",
        gameId,
        versionId: parsePositiveId(link.params, "versionid"),
      };
    }
    case "uninstall": {
      return gameId === null ? null : { kind: "uninstall", gameId };
    }
    case "query": {
      const query = param(link.params, "query")?.trim().toLowerCase() ?? "";
      if (!query) return null;
      return { kind: "query", query, gameId };
    }
    default:
      return null;
  }
}

/** Shape check for actions read back from storage. */
export function isDeepLinkAction(value: unknown): value is DeepLinkAction {
  if (!value || typeof value !== "object") return false;

  const action = value as Record<string, unknown>;
  switch (action.kind) {
    case "focus":
      return true;
    case "show":
      return isInternalRoute(action.route);
    case "start":
      return (
        isPositiveGameId(action.gameId) &&
        (action.autoInstall === undefined ||
          typeof action.autoInstall === "boolean")
      );
    case "install":
      return (
        isPositiveGameId(action.gameId) &&
        (action.versionId === null ||
          action.versionId === undefined ||
          isPositiveGameId(action.versionId))
      );
    case "uninstall":
      return isPositiveGameId(action.gameId);
    case "query":
      return (
        typeof action.query === "string" &&
        action.query.trim().length > 0 &&
        (action.gameId === null ||
          action.gameId === undefined ||
          isPositiveGameId(action.gameId))
      );
    default:
      return false;
  }
}

/**
 * Splits a `gamevault:` URI into command and parameters.
 *
 * Written by hand instead of `new URL` because custom schemes without a host
 * (`gamevault:start?…`) and the legacy "many slashes" forms are valid inputs
 * and must not be rejected by URL normalisation.
 */
function parseLink(raw: string): ParsedLink | null {
  const trimmed = raw.trim();
  if (!/^gamevault:/i.test(trimmed)) return null;

  let rest = trimmed.slice("gamevault:".length).replace(/^\/+/, "");
  const questionIndex = rest.indexOf("?");
  const commandPart = questionIndex >= 0 ? rest.slice(0, questionIndex) : rest;
  const queryPart = questionIndex >= 0 ? rest.slice(questionIndex + 1) : "";
  rest = commandPart.replace(/\/+$/, "");
  const action = rest.split("/")[0]?.trim().toLowerCase() ?? "";
  if (!action) return null;

  try {
    return { action, params: new URLSearchParams(queryPart) };
  } catch {
    return null;
  }
}

/** Case-insensitive parameter lookup (`gameID`, `versionID`, …). */
function param(params: URLSearchParams, name: string): string | null {
  const key = name.toLowerCase();
  for (const [candidate, value] of params) {
    if (candidate.toLowerCase() === key) return value;
  }
  return null;
}

/** Positive, safe integer game id from `gameid` (or the legacy `gameID`). */
function parseGameId(params: URLSearchParams): number | null {
  const value = param(params, "gameid");
  if (value === null) return null;

  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;

  const id = Number(trimmed);
  return isPositiveGameId(id) ? id : null;
}

function parsePositiveId(
  params: URLSearchParams,
  name: string,
): number | null {
  const value = param(params, name);
  if (value === null) return null;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const id = Number(trimmed);
  return isPositiveGameId(id) ? id : null;
}

/** `autoinstall` defaults to true, like GameVault 1's `start` action. */
function parseAutoInstall(params: URLSearchParams): boolean {
  const value = param(params, "autoinstall")?.trim().toLowerCase();
  return value !== "false" && value !== "0" && value !== "no";
}

/** Only internal, absolute paths: a link must never redirect off-origin. */
function isInternalRoute(route: unknown): route is string {
  return (
    typeof route === "string" &&
    route.startsWith("/") &&
    !route.startsWith("//")
  );
}

function isPositiveGameId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
