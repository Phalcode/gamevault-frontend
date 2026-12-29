import type { InstalledGameInfo } from "@/hooks/useInstalledGames";
import { getRootPaths } from "@/utils/rootPaths";
import { serverUrlForIdentifier } from "@/utils/serverIdentity";

/** One server that owns a local installation, with its game id there. */
export interface InstalledGameOwner {
  /** Canonical server URL when known. */
  serverUrl: string | null;
  /** URL/UUID identifiers that refer to this server. */
  identifiers: string[];
  gameId: number;
}

function normalizeOwner(raw: any): InstalledGameOwner {
  return {
    serverUrl: raw?.serverUrl ?? raw?.server_url ?? null,
    identifiers: Array.isArray(raw?.identifiers)
      ? raw.identifiers.map((value: unknown) => String(value))
      : [],
    gameId: Number(raw?.gameId ?? raw?.game_id ?? 0),
  };
}

/**
 * Normalize a raw `list_installed_games` result (which may use either
 * camelCase or snake_case keys) into a consistent `InstalledGameInfo`.
 */
export function normalizeInstalledGame(raw: any): InstalledGameInfo {
  return {
    gameId: raw.gameId ?? raw.game_id ?? 0,
    gameTitle: raw.gameTitle ?? raw.game_title ?? "",
    gameMetadata: raw.gameMetadata ?? raw.game_metadata ?? null,
    cachedMetadata: raw.cachedMetadata ?? raw.cached_metadata ?? null,
    gameType: raw.gameType ?? raw.game_type ?? null,
    versionId: raw.versionId ?? raw.version_id ?? 0,
    versionName: raw.versionName ?? raw.version_name ?? "",
    installationDirectory:
      raw.installationDirectory ?? raw.installation_directory ?? "",
    versionDirectory: raw.versionDirectory ?? raw.version_directory ?? "",
    owners: Array.isArray(raw.owners) ? raw.owners.map(normalizeOwner) : [],
    installedAt: Number(raw.installedAt ?? raw.installed_at ?? 0),
    lastPlayedAt: 0,
  };
}

function ownerMatchesServer(
  owner: InstalledGameOwner,
  serverIdentifiers: string[],
): boolean {
  return serverIdentifiers.some((identifier) =>
    owner.identifiers.includes(identifier),
  );
}

/** The ownership record of an install on the current server, if any. */
export function installedGameOwnerForServer(
  game: Pick<InstalledGameInfo, "owners">,
  serverIdentifiers: string[],
): InstalledGameOwner | undefined {
  if (!serverIdentifiers.length) return undefined;
  return (game.owners ?? []).find((owner) =>
    ownerMatchesServer(owner, serverIdentifiers),
  );
}

/** The best ownership record for display when the current server has none. */
export function installedGamePrimaryOwner(
  game: Pick<InstalledGameInfo, "owners">,
): InstalledGameOwner | undefined {
  const owners = game.owners ?? [];
  return owners.find((owner) => !!owner.serverUrl) ?? owners[0];
}

/** Ownership record used to display an installed game on this server. */
export function installedGameDisplayOwner(
  game: Pick<InstalledGameInfo, "owners">,
  serverIdentifiers: string[],
): InstalledGameOwner | undefined {
  return (
    installedGameOwnerForServer(game, serverIdentifiers) ??
    installedGamePrimaryOwner(game)
  );
}

/** Real URL of the server that owns an installation, when it can be resolved. */
export function installedGameOriginServerUrl(
  game: Pick<InstalledGameInfo, "owners">,
  serverIdentifiers: string[],
): string | null {
  const owner = installedGameDisplayOwner(game, serverIdentifiers);
  if (!owner) return null;
  return (
    owner.serverUrl ??
    owner.identifiers.map(serverUrlForIdentifier).find(Boolean) ??
    null
  );
}

/** Stable React/filter key for an install, independent of the current server. */
export function installedGameKey(
  game: Pick<InstalledGameInfo, "owners" | "gameId" | "versionDirectory">,
): string {
  const owner = installedGamePrimaryOwner(game);
  const gameId = owner && owner.gameId > 0 ? owner.gameId : game.gameId;
  return `${owner?.serverUrl ?? owner?.identifiers[0] ?? "unknown"}:${gameId}:${
    game.versionDirectory
  }`;
}

/** Normalize raw results and deduplicate by `gameId:versionDirectory`. */
export function normalizeAndDedupeInstalledGames(
  rawResults: any[],
): InstalledGameInfo[] {
  const seen = new Set<string>();
  const out: InstalledGameInfo[] = [];
  for (const raw of rawResults) {
    const info = normalizeInstalledGame(raw);
    const key = `${info.gameId}:${info.versionDirectory}`;
    if (info.gameId > 0 && !seen.has(key)) {
      seen.add(key);
      out.push(info);
    }
  }
  return out;
}

/**
 * All installed versions of one game that belong to the given server, newest
 * first. Entries without usable directories are skipped and duplicates (for
 * example from overlapping root paths) are removed.
 */
export function filterInstalledGameVersionsForServer(
  installedGames: readonly InstalledGameInfo[],
  gameId: number,
  serverIdentifiers: string[],
): InstalledGameInfo[] {
  const seen = new Set<string>();
  const matches: InstalledGameInfo[] = [];

  for (const info of installedGames) {
    const owner = installedGameOwnerForServer(info, serverIdentifiers);
    if (!owner || owner.gameId !== gameId) continue;
    if (!info.installationDirectory.trim() || !info.versionDirectory.trim()) {
      continue;
    }

    const key = `${owner.gameId}:${info.versionDirectory}`;
    if (seen.has(key)) continue;
    seen.add(key);
    matches.push({ ...info, gameId: owner.gameId });
  }

  return matches.sort((a, b) => Number(b.versionId) - Number(a.versionId));
}

/** The installed version the client treats as current: the highest version id. */
export function getCurrentInstalledVersion<
  T extends Pick<InstalledGameInfo, "versionId">,
>(versions: readonly T[]): T | null {
  if (versions.length === 0) return null;
  return versions.reduce((current, candidate) =>
    Number(candidate.versionId) > Number(current.versionId)
      ? candidate
      : current,
  );
}

/** Whether two installation records point at the same installed version. */
export function isSameInstalledVersion(
  a: Pick<InstalledGameInfo, "versionId" | "versionDirectory">,
  b: Pick<InstalledGameInfo, "versionId" | "versionDirectory">,
): boolean {
  const aDirectory = a.versionDirectory.trim();
  const bDirectory = b.versionDirectory.trim();
  if (aDirectory && bDirectory) return aDirectory === bDirectory;
  return Number(a.versionId) === Number(b.versionId);
}

/** Every installed version except the current one; safe to offer for deletion. */
export function getOtherInstalledVersions<
  T extends Pick<InstalledGameInfo, "versionId" | "versionDirectory">,
>(
  versions: readonly T[],
  current: Pick<InstalledGameInfo, "versionId" | "versionDirectory"> | null,
): T[] {
  if (!current) return [];
  return versions.filter(
    (version) => !isSameInstalledVersion(version, current),
  );
}

/** Display name of an installed version, falling back to its folder name. */
export function installedVersionLabel(
  version: Pick<InstalledGameInfo, "versionName" | "versionDirectory">,
): string {
  const name = version.versionName.trim();
  if (name) return name;

  const directory = version.versionDirectory.replace(/[\\/]+$/, "");
  const parts = directory.split(/[\\/]/);
  return parts[parts.length - 1] || version.versionDirectory;
}

/**
 * Finds an installed game by id across all configured root paths, restricted
 * to the current server.
 *
 * Used by deep links, which have no library state to look the game up in.
 * Roots are scanned in order and the first match wins; an unreadable root is
 * skipped rather than failing the whole lookup.
 */
export async function findInstalledGameById(
  gameId: number,
  serverIdentifiers: string[],
): Promise<InstalledGameInfo | null> {
  if (!Number.isSafeInteger(gameId) || gameId <= 0) return null;

  const roots = getRootPaths();
  if (roots.length === 0) return null;

  const { invoke } = await import("@tauri-apps/api/core");

  for (const root of roots) {
    const rawResults = await invoke<any[]>("list_installed_games", {
      selectedRoot: root.path,
    }).catch(() => [] as any[]);

    if (!Array.isArray(rawResults)) continue;

    for (const raw of rawResults) {
      const info = normalizeInstalledGame(raw);
      const owner = installedGameOwnerForServer(info, serverIdentifiers);
      if (!owner || owner.gameId !== gameId) continue;
      if (!info.installationDirectory || !info.versionDirectory) continue;
      return { ...info, gameId: owner.gameId };
    }
  }

  return null;
}
