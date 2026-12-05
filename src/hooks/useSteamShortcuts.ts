import { useCallback, useEffect, useRef, useState } from "react";
import { trackEvent } from "@/utils/analytics";
import { isTauriApp } from "@/utils/tauri";
import {
  getSteamShortcutsEnabled,
  getSteamShortcutsStatus,
  setSteamShortcutsEnabled,
  type SteamShortcutsStatus,
} from "@/lib/steamShortcuts";

export interface SteamShortcutsController {
  /** Whether the native switch exists at all (desktop app only). */
  available: boolean;
  /** The persisted value has been read; the switch may be shown. */
  loaded: boolean;
  enabled: boolean;
  /** What the native side is currently doing, polled while the card is open. */
  status: SteamShortcutsStatus | null;
  toggle: (enabled: boolean) => void;
}

/**
 * Owns the Steam sync switch for the GameVault+ card.
 *
 * The GameVault+ subscription itself is not checked here: the native side
 * refuses to write shortcuts until the plus provider reports an active
 * subscription, so a stored "on" is safe while the page shows it as locked.
 */
export function useSteamShortcuts(): SteamShortcutsController {
  const available = isTauriApp();
  const [loaded, setLoaded] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState<SteamShortcutsStatus | null>(null);
  // The stored value must be read before the sync effect may write, exactly
  // like the other desktop switches.
  const loadedRef = useRef(false);

  useEffect(() => {
    if (!available) return;
    let cancelled = false;
    (async () => {
      try {
        const stored = await getSteamShortcutsEnabled();
        if (!cancelled) setEnabled(stored);
      } catch (error) {
        console.error("Failed to load the Steam sync preference:", error);
      } finally {
        if (!cancelled) {
          loadedRef.current = true;
          setLoaded(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [available]);

  useEffect(() => {
    if (!available || !loadedRef.current) return;
    (async () => {
      try {
        await setSteamShortcutsEnabled(enabled);
      } catch (error) {
        console.error("Failed to save the Steam sync preference:", error);
      }
    })();
  }, [available, enabled]);

  useEffect(() => {
    if (!available) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const next = await getSteamShortcutsStatus();
        if (!cancelled) setStatus(next);
      } catch {
        if (!cancelled) setStatus(null);
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [available]);

  const toggle = useCallback((next: boolean) => {
    setEnabled(next);
    trackEvent("steam_shortcuts_toggled", { enabled: next });
  }, []);

  return { available, loaded, enabled, status, toggle };
}
