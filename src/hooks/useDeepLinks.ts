import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useAuth } from "@/context/AuthContext";
import { useServerStatus } from "@/hooks/useServerStatus";
import { INTEROP_WAKE_EVENT, takePendingInteropLinks } from "@/lib/interop";
import { parseDeepLink, type DeepLinkAction } from "@/utils/deepLink";
import type { GameDeepLinkState } from "@/utils/deepLinkState";
import { findInstalledGameById } from "@/utils/installedGames";
import { launchInstalledGameById } from "@/utils/launchInstalledGame";
import { waitForPlusEntitlement } from "@/utils/plusEntitlement";
import { serverIdentifiers } from "@/utils/serverIdentity";
import { enqueueClientInstall } from "@/utils/clientInstall";
import {
  consumePendingDeepLink,
  setPendingDeepLink,
} from "@/utils/pendingRoute";
import { isTauriDesktop, openExternalUrl } from "@/utils/tauri";
import { trackEvent } from "@/utils/analytics";

/**
 * Handles `gamevault://` links for the desktop app.
 *
 * Three delivery paths feed the same queue:
 *
 * - **Cold start / second instance**: the URL is a command line argument. The
 *   Rust side (deep-link + single-instance plugins) emits a
 *   `deep-link://new-url` event; a URL that arrived before the webview existed
 *   is read with `getCurrent()`.
 * - **Running app**: `onOpenUrl` fires while the window is open.
 * - **Client APIs**: CLI verbs (`gamevault.exe start --gameid=…`), `--uridata`
 *   and the named pipe are normalised by Rust into `gamevault://` URLs; they
 *   are drained from the native queue here on mount and on the wake event.
 *
 * Links received before the session is restored are parked (see
 * `pendingRoute`) and applied once the user is authenticated.
 */

/** URLs that started this webview session, so a reload does not re-open them. */
const SEEN_URLS_KEY = "gv_deeplink_seen";
const SEEN_URLS_LIMIT = 20;

/** Same URL reported by `getCurrent` and `onOpenUrl` back to back. */
const DUPLICATE_WINDOW_MS = 1_000;

let lastHandled: { url: string; at: number } | null = null;

/**
 * Command of a link we could not parse, for the `deep_link_invalid` event.
 * Only the command is reported, never the URL or the game id.
 */
function deepLinkKind(raw: string): string {
  const match = /^gamevault:\/*([a-z]+)/i.exec(raw.trim());
  return match ? match[1].toLowerCase() : "unknown";
}

/** Records a URL from `getCurrent`; returns true when it was already handled. */
function markSeen(url: string): boolean {
  try {
    const raw = sessionStorage.getItem(SEEN_URLS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    const seen = Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === "string")
      : [];

    if (seen.includes(url)) return true;

    seen.push(url);
    sessionStorage.setItem(
      SEEN_URLS_KEY,
      JSON.stringify(seen.slice(-SEEN_URLS_LIMIT)),
    );
    return false;
  } catch {
    return false;
  }
}

export function useDeepLinks(): void {
  const navigate = useNavigate();
  const location = useLocation();
  const { auth, bootstrapping, serverUrl } = useAuth();
  const { info: serverInfo } = useServerStatus();
  const [urls, setUrls] = useState<string[]>([]);

  const identityKey = serverIdentifiers(
    serverUrl,
    serverInfo?.server_uuid,
  ).join("\n");
  const identities = useMemo(
    () => (identityKey ? identityKey.split("\n") : []),
    [identityKey],
  );

  const enqueue = useCallback(
    (incoming: readonly string[], fromInitialRead: boolean) => {
      const fresh = fromInitialRead
        ? incoming.filter((url) => !markSeen(url))
        : [...incoming];
      if (fresh.length === 0) return;
      setUrls((previous) => [...previous, ...fresh]);
    },
    [],
  );

  // ── Deep-link plugin: links that started the app or arrived while running ──
  useEffect(() => {
    if (!isTauriDesktop()) return;

    let disposed = false;
    let unlisten: (() => void) | undefined;

    void (async () => {
      let deepLink: typeof import("@tauri-apps/plugin-deep-link");
      try {
        deepLink = await import("@tauri-apps/plugin-deep-link");
      } catch (error) {
        console.warn("Deep link plugin unavailable:", error);
        return;
      }

      try {
        // A link that started the app is emitted before the webview exists,
        // so the event is gone by now — read the stored value instead.
        const current = await deepLink.getCurrent();
        if (!disposed && current?.length) enqueue(current, true);
      } catch (error) {
        console.warn(
          "Failed to read the deep link that started the app:",
          error,
        );
      }

      try {
        const stop = await deepLink.onOpenUrl((incoming) =>
          enqueue(incoming, false),
        );
        if (disposed) stop();
        else unlisten = stop;
      } catch (error) {
        console.warn("Failed to subscribe to deep links:", error);
      }
    })();

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [enqueue]);

  // ── Client APIs: drain the native queue (CLI verbs, --uridata, pipe) ──────
  const drainState = useRef({ running: false, again: false });
  const drainLinks = useCallback(async () => {
    if (!isTauriDesktop()) return;
    if (drainState.current.running) {
      drainState.current.again = true;
      return;
    }
    drainState.current.running = true;
    try {
      do {
        drainState.current.again = false;
        let links: string[] = [];
        try {
          links = await takePendingInteropLinks();
        } catch {
          break;
        }
        if (links.length) enqueue(links, false);
      } while (drainState.current.again);
    } finally {
      drainState.current.running = false;
    }
  }, [enqueue]);

  useEffect(() => {
    if (!isTauriDesktop()) return;
    void drainLinks();

    let disposed = false;
    let unlisten: (() => void) | undefined;
    void (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const stop = await listen(INTEROP_WAKE_EVENT, () => {
          void drainLinks();
        });
        if (disposed) stop();
        else unlisten = stop;
      } catch (error) {
        console.warn("Interop link bridge unavailable:", error);
      }
    })();

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [drainLinks]);

  // ── Action application ────────────────────────────────────────────────────
  const openGame = useCallback(
    (gameId: number, extra?: Partial<GameDeepLinkState>) => {
      navigate(`/library/${gameId}`, {
        replace: location.pathname === "/",
        state: { fromDeepLink: true, ...extra },
      });
    },
    [location.pathname, navigate],
  );

  const openDownloads = useCallback(() => {
    navigate("/downloads", {
      replace: location.pathname === "/",
      state: { fromDeepLink: true },
    });
  }, [location.pathname, navigate]);

  /**
   * Install and uninstall calls are a GameVault+ feature (like in GameVault 1):
   * without an active subscription the checkout opens instead. Wait for the
   * plus provider's first check so a link that arrives before the dashboard
   * mounted is not wrongly rejected.
   */
  const requirePlusForClientCall = useCallback(async (): Promise<boolean> => {
    const access = await waitForPlusEntitlement();
    if (access.active) return true;
    void openExternalUrl(access.checkoutUrl);
    return false;
  }, []);

  const applyAction = useCallback(
    async (action: DeepLinkAction) => {
      switch (action.kind) {
        case "query":
          // Queries are answered through the named pipe; an OS-delivered
          // query has no channel to return to (same as GameVault 1).
          return;
        case "focus":
          // Native code already raised the window.
          return;
        case "show": {
          if (location.pathname === action.route) return;
          navigate(action.route, {
            // At the login screen the entry is replaced so Back does not
            // return to the login form; elsewhere a normal push keeps Back
            // working.
            replace: location.pathname === "/",
            state: { fromDeepLink: true },
          });
          return;
        }
        case "start": {
          const installed = await findInstalledGameById(
            action.gameId,
            identities,
          ).catch(() => null);
          if (installed) {
            // Launch silently; the game page is not opened (same as before).
            void launchInstalledGameById(action.gameId, identities);
            return;
          }
          if (action.autoInstall !== false) {
            // Auto-install is a GameVault+ call. The download is started from
            // the Downloads tab; without GameVault+ the game page is shown.
            const access = await waitForPlusEntitlement();
            if (access.active) {
              enqueueClientInstall({
                gameId: action.gameId,
                versionId: null,
              });
              openDownloads();
            } else {
              openGame(action.gameId);
            }
          } else {
            openGame(action.gameId);
          }
          return;
        }
        case "install": {
          if (!(await requirePlusForClientCall())) return;
          const installed = await findInstalledGameById(
            action.gameId,
            identities,
          ).catch(() => null);
          if (installed) {
            openGame(action.gameId);
            return;
          }
          enqueueClientInstall({
            gameId: action.gameId,
            versionId: action.versionId,
          });
          openDownloads();
          return;
        }
        case "uninstall": {
          if (!(await requirePlusForClientCall())) return;
          const installed = await findInstalledGameById(
            action.gameId,
            identities,
          ).catch(() => null);
          if (!installed) {
            openGame(action.gameId);
            return;
          }
          openGame(action.gameId, {
            openSettings: true,
            autoUninstall: true,
          });
          return;
        }
      }
    },
    [
      identities,
      location.pathname,
      navigate,
      openDownloads,
      openGame,
      requirePlusForClientCall,
    ],
  );

  // Apply links in order once the session state is known.
  useEffect(() => {
    if (bootstrapping || urls.length === 0) return;

    const [next, ...rest] = urls;
    setUrls(rest);

    const action = parseDeepLink(next);
    if (!action) {
      // Unknown command or malformed id: ignore it, keep the current screen.
      console.warn("Ignoring unsupported deep link:", next);
      trackEvent("deep_link_invalid", { path: deepLinkKind(next) });
      return;
    }
    trackEvent("deep_link_received", {
      kind: action.kind,
      authenticated: Boolean(auth),
    });

    if (action.kind === "query" || action.kind === "focus") {
      void applyAction(action);
      return;
    }

    if (!auth) {
      // Sign-in required: remember the action instead of dropping it. The
      // bootstrapping/location effect below applies it after login.
      setPendingDeepLink(action);
      return;
    }

    // The login entry is wrapped in `RedirectIfAuth`, which replaces "/" with
    // /library as soon as a stored session is restored. Applying the action
    // right now would be overwritten by that redirect — a cold-start CLI/URI
    // link then lands on the library instead of the requested game. Park it
    // until the app left the login entry; the pending effect below applies it.
    if (location.pathname === "/") {
      setPendingDeepLink(action);
      return;
    }

    if (action.kind === "show") {
      const now = Date.now();
      if (
        lastHandled?.url === next &&
        now - lastHandled.at < DUPLICATE_WINDOW_MS
      ) {
        return;
      }
      lastHandled = { url: next, at: now };
    }

    void applyAction(action);
  }, [applyAction, auth, bootstrapping, urls]);

  // Apply a link that was parked before login.
  useEffect(() => {
    if (bootstrapping || !auth) return;
    // Stay put while the login screen is still the current page: `Login` and
    // `RedirectIfAuth` navigate to /library right after authentication and
    // would otherwise overwrite the deep link target.
    if (location.pathname === "/") return;

    const action = consumePendingDeepLink();
    if (!action) return;

    trackEvent("deep_link_received", {
      kind: action.kind,
      authenticated: true,
    });
    void applyAction(action);
  }, [applyAction, auth, bootstrapping, location.pathname]);
}
