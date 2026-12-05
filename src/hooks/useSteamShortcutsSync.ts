import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useGameVaultPlus } from "@/context/GameVaultPlusContext";
import { useInstalledGames } from "@/hooks/useInstalledGames";
import { isActiveSubscription } from "@/lib/plus/config";
import { syncSteamShortcuts } from "@/lib/steamShortcuts";
import { buildSteamShortcutGames } from "@/utils/steamShortcuts";
import { isTauriApp } from "@/utils/tauri";

/** Coalesces the burst of updates that follows an install or a server load. */
const SYNC_DEBOUNCE_MS = 1500;

/**
 * Keeps Steam's non-Steam games list in sync with the installed games.
 *
 * Runs for the whole dashboard (not only while the GameVault+ page is open) so
 * installs and uninstalls sync automatically. The native side decides whether
 * anything is written: it owns the persisted switch and the GameVault+
 * entitlement gate.
 */
export function useSteamShortcutsSync(): void {
  const available = isTauriApp();
  const { state, loading: plusLoading } = useGameVaultPlus();
  const entitled = isActiveSubscription(state);
  const {
    installedGames,
    loading: gamesLoading,
    serverIdentifiers,
    serverNamespace,
  } = useInstalledGames();

  const games = useMemo(
    () => buildSteamShortcutGames({ installedGames, serverIdentifiers }),
    [installedGames, serverIdentifiers],
  );
  const signature = useMemo(() => JSON.stringify(games), [games]);

  // The debounced callback reads the latest values without re-creating the
  // timer on every list identity change.
  const gamesRef = useRef(games);
  gamesRef.current = games;
  const namespaceRef = useRef(serverNamespace);
  namespaceRef.current = serverNamespace;

  const [requestToken, setRequestToken] = useState(0);
  const requestSync = useCallback(
    () => setRequestToken((token) => token + 1),
    [],
  );

  // One sync at a time, always with the newest game list.
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const runSync = useCallback(() => {
    chainRef.current = chainRef.current
      .catch(() => undefined)
      .then(async () => {
        const namespace = namespaceRef.current;
        if (!namespace) return;
        try {
          await syncSteamShortcuts(namespace, gamesRef.current);
        } catch (error) {
          // Best effort: the plus card surfaces native sync errors.
          console.error("Steam shortcut sync failed:", error);
        }
      });
    return chainRef.current;
  }, []);

  useEffect(() => {
    // The first empty list while loading must never wipe Steam entries.
    if (!available || plusLoading || gamesLoading) return;
    const timer = window.setTimeout(() => void runSync(), SYNC_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [
    available,
    plusLoading,
    gamesLoading,
    signature,
    entitled,
    requestToken,
    runSync,
  ]);

  // The native side asks for a sync when the switch or the entitlement turns
  // on, because neither changes this hook's inputs on its own.
  useEffect(() => {
    if (!available) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const stop = await listen("steam-shortcuts-changed", () => {
          if (!cancelled) requestSync();
        });
        if (cancelled) stop();
        else unlisten = stop;
      } catch {
        /* not fatal: the next input change still syncs */
      }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [available, requestSync]);
}
