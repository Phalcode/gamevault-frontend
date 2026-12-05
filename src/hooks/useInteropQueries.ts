import { useEffect, useMemo, useRef } from "react";
import { useAuth } from "@/context/AuthContext";
import { useDownloads } from "@/context/DownloadContext";
import { useServerStatus } from "@/hooks/useServerStatus";
import {
  INTEROP_QUERY_EVENT,
  respondInteropQuery,
  type InteropQueryRequest,
} from "@/lib/interop";
import { findInstalledGameById } from "@/utils/installedGames";
import {
  answerInteropQuery,
  base64Utf8,
  type InteropQueryContext,
} from "@/utils/interopQueries";
import { serverIdentifiers } from "@/utils/serverIdentity";
import { isTauriApp } from "@/utils/tauri";

/**
 * Answers named-pipe queries from the GameVault client APIs with the app's
 * current state (installs, downloads, auth, server). Mounted once with the
 * deep-link handler, so queries also work before the user signed in.
 */
export function useInteropQueries(): void {
  const { auth, authFetch, serverUrl } = useAuth();
  const { info: serverInfo } = useServerStatus();
  const { downloads } = useDownloads();

  const identities = useMemo(
    () => serverIdentifiers(serverUrl, serverInfo?.server_uuid),
    [serverUrl, serverInfo?.server_uuid],
  );

  const contextRef = useRef<InteropQueryContext | null>(null);
  const base = (serverUrl ?? "").replace(/\/+$/, "");

  contextRef.current = {
    loggedIn: Boolean(auth),
    serverUrl: serverUrl ?? null,
    appVersion: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "",
    findInstalled: (gameId) =>
      findInstalledGameById(gameId, identities).catch(() => null),
    isDownloaded: (gameId) => Boolean((downloads as Record<number, unknown>)[gameId]),
    fetchGameTitle: async (gameId) => {
      if (!base || !authFetch) return null;
      try {
        const response = await authFetch(`${base}/api/games/${gameId}`);
        if (!response.ok) return null;
        const data = await response.json();
        const title = data?.metadata?.title ?? data?.title;
        return typeof title === "string" && title.trim() ? title.trim() : null;
      } catch {
        return null;
      }
    },
    fetchAllGamesBase64: async () => {
      if (!base || !authFetch) return null;
      try {
        const response = await authFetch(`${base}/api/games?limit=-1`);
        if (!response.ok) return null;
        return base64Utf8(await response.text());
      } catch {
        return null;
      }
    },
  };

  useEffect(() => {
    if (!isTauriApp()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const stop = await listen<InteropQueryRequest>(
          INTEROP_QUERY_EVENT,
          async (event) => {
            const request = event.payload;
            if (
              !request ||
              typeof request.id !== "number" ||
              typeof request.query !== "string"
            ) {
              return;
            }

            let value = "error: invalid query";
            try {
              const context = contextRef.current;
              if (context) {
                value = await answerInteropQuery(
                  { query: request.query, gameId: request.gameId ?? null },
                  context,
                );
              }
            } catch {
              value = "error: unavailable";
            }
            try {
              await respondInteropQuery(request.id, value);
            } catch {
              // The native side already timed out; nothing else to do.
            }
          },
        );
        if (disposed) stop();
        else unlisten = stop;
      } catch (error) {
        console.warn("Interop query bridge unavailable:", error);
      }
    })();

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}
