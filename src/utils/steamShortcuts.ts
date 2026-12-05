import type { InstalledGameInfo } from "@/hooks/useInstalledGames";
import type { SteamShortcutGame } from "@/lib/steamShortcuts";
import { installedGameOwnerForServer } from "@/utils/installedGames";

/**
 * Turns the installed-game list into the games Steam should show.
 *
 * Only installations owned by the current server are included: the launch
 * shortcut carries a game id and nothing else, so a game installed from
 * another server would open the wrong entry. Multiple installed versions of
 * the same game collapse into one shortcut, preferring the newest install.
 */
export function buildSteamShortcutGames({
  installedGames,
  serverIdentifiers,
}: {
  installedGames: InstalledGameInfo[];
  serverIdentifiers: string[];
}): SteamShortcutGame[] {
  const newestByGameId = new Map<
    number,
    { game: InstalledGameInfo; gameId: number }
  >();

  for (const game of installedGames) {
    const owner = installedGameOwnerForServer(game, serverIdentifiers);
    if (!owner || owner.gameId <= 0) continue;

    const previous = newestByGameId.get(owner.gameId);
    if (!previous || (game.installedAt ?? 0) > (previous.game.installedAt ?? 0)) {
      newestByGameId.set(owner.gameId, { game, gameId: owner.gameId });
    }
  }

  return [...newestByGameId.values()]
    .map(({ game, gameId }) => {
      const metadata =
        game.cachedMetadata?.metadata ?? game.gameMetadata?.metadata ?? null;
      const metadataTitle =
        typeof metadata?.title === "string" ? metadata.title.trim() : "";
      const title = metadataTitle || game.gameTitle?.trim() || `Game ${gameId}`;

      return {
        gameId,
        title,
        coverMediaId: positiveId(metadata?.cover?.id),
        backgroundMediaId: positiveId(metadata?.background?.id),
      };
    })
    .sort((left, right) => left.gameId - right.gameId);
}

function positiveId(value: unknown): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
