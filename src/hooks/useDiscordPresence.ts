import { useCallback, useEffect, useRef, useState } from "react";
import { trackEvent } from "@/utils/analytics";
import { isTauriApp } from "@/utils/tauri";
import {
  getDiscordPresenceEnabled,
  getDiscordPresenceStatus,
  setDiscordPresenceEnabled,
  type DiscordPresenceStatus,
} from "@/lib/discordPresence";

export interface DiscordPresenceController {
  /** Whether the native switch exists at all (desktop app only). */
  available: boolean;
  /** The persisted value has been read; the switch may be shown. */
  loaded: boolean;
  enabled: boolean;
  /** What the native side is currently doing, polled while the card is open. */
  status: DiscordPresenceStatus | null;
  toggle: (enabled: boolean) => void;
}

/**
 * Owns the Discord Rich Presence user switch for the GameVault+ card.
 *
 * The GameVault+ subscription itself is not checked here: the native side keeps
 * the presence off until the plus provider reports an active subscription, so
 * a stored "on" is safe while the page is showing it as locked.
 */
export function useDiscordPresence(): DiscordPresenceController {
  const available = isTauriApp();
  const [loaded, setLoaded] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState<DiscordPresenceStatus | null>(null);
  // The stored value must be read before the sync effect may write, exactly
  // like the other desktop switches.
  const loadedRef = useRef(false);

  useEffect(() => {
    if (!available) return;
    let cancelled = false;
    (async () => {
      try {
        const stored = await getDiscordPresenceEnabled();
        if (!cancelled) setEnabled(stored);
      } catch (error) {
        console.error("Failed to load Discord presence preference:", error);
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
        await setDiscordPresenceEnabled(enabled);
      } catch (error) {
        console.error("Failed to sync Discord presence preference:", error);
      }
    })();
  }, [available, enabled]);

  useEffect(() => {
    if (!available) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const next = await getDiscordPresenceStatus();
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
    trackEvent("discord_presence_toggled", { enabled: next });
  }, []);

  return { available, loaded, enabled, status, toggle };
}
