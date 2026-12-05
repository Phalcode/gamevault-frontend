/**
 * Discord Rich Presence bridge (desktop only).
 *
 * The native side publishes whatever the playtime tracker sees running. The UI
 * only owns two inputs: the persisted user switch and whether GameVault+ is
 * active. The presence itself never contacts a server.
 */

async function invokeCommand<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

/** Whether the user enabled the presence switch (persisted by the app). */
export function getDiscordPresenceEnabled(): Promise<boolean> {
  return invokeCommand<boolean>("get_discord_presence_enabled");
}

/** Stores the user switch and applies it immediately. */
export function setDiscordPresenceEnabled(enabled: boolean): Promise<void> {
  return invokeCommand<void>("set_discord_presence_enabled", { enabled });
}

/**
 * Reports whether the current server has an active GameVault+ subscription.
 *
 * Native code only keeps the presence running while this and the user switch
 * are both true; the value is not persisted because it is re-checked on every
 * launch.
 */
export function setDiscordPresenceEntitled(entitled: boolean): Promise<void> {
  return invokeCommand<void>("set_discord_presence_entitled", { entitled });
}

/** Snapshot shown under the settings switch. */
export interface DiscordPresenceStatus {
  enabled: boolean;
  entitled: boolean;
  connected: boolean;
  /** Game currently advertised to Discord, if any. */
  published: string | null;
  lastError: string | null;
}

/** What the native side is currently doing, for the settings status line. */
export function getDiscordPresenceStatus(): Promise<DiscordPresenceStatus> {
  return invokeCommand<DiscordPresenceStatus>("get_discord_presence_status");
}
