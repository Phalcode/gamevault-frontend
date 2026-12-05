/**
 * Steam library sync bridge (desktop only).
 *
 * The native side writes installed games into Steam's non-Steam games list.
 * The UI owns the persisted switch, reports the GameVault+ entitlement and
 * hands over the installed games, because the install roots live in the
 * webview's settings.
 */

async function invokeCommand<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

/** One installed game as handed to the native Steam writer. */
export interface SteamShortcutGame {
  gameId: number;
  title: string;
  /** Cached cover media id, if known; the native side copies it to Steam. */
  coverMediaId: number | null;
  /** Cached background media id, if known; used as the Steam hero image. */
  backgroundMediaId: number | null;
}

/** Whether the user enabled the Steam sync switch (persisted by the app). */
export function getSteamShortcutsEnabled(): Promise<boolean> {
  return invokeCommand<boolean>("get_steam_shortcuts_enabled");
}

/** Stores the user switch; turning it off removes the managed shortcuts. */
export function setSteamShortcutsEnabled(enabled: boolean): Promise<void> {
  return invokeCommand<void>("set_steam_shortcuts_enabled", { enabled });
}

/**
 * Reports whether the current server has an active GameVault+ subscription.
 *
 * Native code only writes shortcuts while this and the user switch are both
 * true; the value is not persisted because it is re-checked on every launch.
 */
export function setSteamShortcutsEntitled(entitled: boolean): Promise<void> {
  return invokeCommand<void>("set_steam_shortcuts_entitled", { entitled });
}

/** What the last sync changed, for logging and debugging. */
export interface SteamSyncReport {
  available: boolean;
  steamRoot: string | null;
  accountId: string | null;
  managed: number;
  added: number;
  removed: number;
  artWritten: number;
  lastSyncedAt: number | null;
  error: string | null;
}

/** Writes the given games into Steam's non-Steam games list. */
export function syncSteamShortcuts(
  serverNamespace: string,
  games: SteamShortcutGame[],
): Promise<SteamSyncReport> {
  return invokeCommand<SteamSyncReport>("sync_steam_shortcuts", {
    serverNamespace,
    games,
  });
}

/** Snapshot shown under the plus-card switch. */
export interface SteamShortcutsStatus {
  /** Steam was found and its user config could be resolved. */
  available: boolean;
  enabled: boolean;
  entitled: boolean;
  steamRoot: string | null;
  accountId: string | null;
  /** GameVault shortcuts currently present in Steam's file. */
  managed: number;
  lastSyncedAt: number | null;
  error: string | null;
}

/** What the native side last did, for the plus-card status line. */
export function getSteamShortcutsStatus(): Promise<SteamShortcutsStatus> {
  return invokeCommand<SteamShortcutsStatus>("get_steam_shortcuts_status");
}
