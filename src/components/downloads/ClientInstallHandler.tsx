import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { GamevaultGame } from "@/api/models/GamevaultGame";
import type { GameVersion } from "@/api/models/GameVersion";
import { RootPathSelectDialog } from "@/components/RootPathSelectDialog";
import { useAlertDialog } from "@/context/AlertDialogContext";
import { useAuth } from "@/context/AuthContext";
import { useDownloads } from "@/context/DownloadContext";
import { useOnlineStatus } from "@/context/OfflineContext";
import { useServerStatus } from "@/hooks/useServerStatus";
import {
  takeClientInstallRequest,
  subscribeClientInstall,
  type ClientInstallRequest,
} from "@/utils/clientInstall";
import { findInstalledGameById } from "@/utils/installedGames";
import { getRootPaths, type RootPathEntry } from "@/utils/rootPaths";
import { serverIdentifiers } from "@/utils/serverIdentity";
import { isTauriApp } from "@/utils/tauri";

type RootDialogState = {
  gameTitle: string;
  rootPaths: RootPathEntry[];
};

/**
 * Turns client API installs into regular Downloads cards.
 *
 * Mounted globally so a request survives the route change to Downloads and
 * so several queued requests are processed one at a time. The root selector
 * remains usable because this component renders it outside the Downloads page.
 */
export function ClientInstallHandler() {
  const { auth, authFetch, serverUrl } = useAuth();
  const { downloads, startDownload } = useDownloads();
  const { showAlert } = useAlertDialog();
  const { isOnline } = useOnlineStatus();
  const { info: serverInfo } = useServerStatus();
  const navigate = useNavigate();
  const [rootDialog, setRootDialog] = useState<RootDialogState | null>(null);
  const rootResolverRef = useRef<((path: string | null) => void) | null>(null);
  const processingRef = useRef(false);
  const mountedRef = useRef(true);
  const downloadsRef = useRef(downloads);

  useEffect(() => {
    downloadsRef.current = downloads;
  }, [downloads]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      rootResolverRef.current?.(null);
      rootResolverRef.current = null;
    };
  }, []);

  const identities = useMemo(
    () => serverIdentifiers(serverUrl, serverInfo?.server_uuid),
    [serverUrl, serverInfo?.server_uuid],
  );

  const chooseRootPath = useCallback(
    (gameTitle: string, rootPaths: RootPathEntry[]): Promise<string | null> =>
      new Promise((resolve) => {
        rootResolverRef.current = resolve;
        setRootDialog({ gameTitle, rootPaths });
      }),
    [],
  );

  const resolveRootPath = useCallback((path: string | null) => {
    const resolve = rootResolverRef.current;
    rootResolverRef.current = null;
    setRootDialog(null);
    resolve?.(path);
  }, []);

  const handleRequest = useCallback(
    async (request: ClientInstallRequest): Promise<void> => {
      if (!auth || !serverUrl || !isTauriApp()) return;
      if (downloadsRef.current[request.gameId]) return;

      const alreadyInstalled = await findInstalledGameById(
        request.gameId,
        identities,
      ).catch(() => null);
      if (alreadyInstalled || !mountedRef.current) return;

      if (!isOnline) {
        await showAlert({
          title: "You are offline",
          description: "Connect to the internet before downloading this game.",
        });
        return;
      }

      let game: GamevaultGame;
      try {
        const base = serverUrl.replace(/\/+$/, "");
        const response = await authFetch(
          `${base}/api/games/${request.gameId}`,
          {
            method: "GET",
          },
        );
        if (!response.ok) {
          throw new Error(`The game could not be loaded (${response.status}).`);
        }
        game = (await response.json()) as GamevaultGame;
      } catch (error) {
        if (!mountedRef.current) return;
        await showAlert({
          title: "Couldn't start the download",
          description:
            error instanceof Error
              ? error.message
              : "The game details could not be loaded.",
        });
        return;
      }
      if (!mountedRef.current) return;
      if (downloadsRef.current[request.gameId]) return;

      const versions = Array.isArray(game.versions) ? game.versions : [];
      if (versions.length === 0) {
        await showAlert({
          title: "No downloadable version found",
          description:
            "This game currently has no available version to download.",
        });
        return;
      }

      const version: GameVersion =
        (request.versionId !== null
          ? versions.find((candidate) => candidate.id === request.versionId)
          : undefined) ?? versions[0];

      const rootPaths = getRootPaths();
      if (rootPaths.length === 0) {
        const openSettings = await showAlert({
          title: "No download location configured",
          description:
            "A download location is required before games can be downloaded. Configure one in Settings.",
          affirmativeText: "Open Settings",
          negativeText: "Cancel",
        });
        if (openSettings) navigate("/settings?section=downloads");
        return;
      }

      let rootPath = rootPaths[0].path;
      if (rootPaths.length > 1) {
        const selected = await chooseRootPath(
          game.metadata?.title || game.title || `Game ${game.id}`,
          rootPaths,
        );
        if (selected === null) return;
        rootPath = selected;
      }

      if (!mountedRef.current) return;
      if (downloadsRef.current[request.gameId]) return;

      const gameTitle = game.metadata?.title || game.title || `Game ${game.id}`;
      const filenameFallback = version.file_path
        ? version.file_path.split(/[/\\]/).pop()
        : undefined;
      startDownload({
        gameId: game.id,
        versionId: version.id,
        versionName: version.version,
        gameTitle,
        gameMetadata: game.metadata,
        gameType: (version.type || game.type) as any,
        filename: filenameFallback?.trim() || `${gameTitle}.zip`,
        downloadRootPath: rootPath,
      });
    },
    [
      auth,
      authFetch,
      chooseRootPath,
      identities,
      isOnline,
      navigate,
      serverUrl,
      showAlert,
      startDownload,
    ],
  );

  const processQueue = useCallback(async () => {
    if (processingRef.current || !auth || !serverUrl || !isTauriApp()) return;
    processingRef.current = true;
    try {
      while (mountedRef.current) {
        const request = takeClientInstallRequest();
        if (!request) break;
        try {
          await handleRequest(request);
        } catch (error) {
          console.error("Client install request failed:", error);
          if (!mountedRef.current) break;
          await showAlert({
            title: "Couldn't start the download",
            description:
              error instanceof Error
                ? error.message
                : "The download request could not be completed.",
          });
        }
      }
    } finally {
      processingRef.current = false;
    }
  }, [auth, handleRequest, serverUrl]);

  useEffect(() => {
    void processQueue();
    const unsubscribe = subscribeClientInstall(() => {
      void processQueue();
    });
    return unsubscribe;
  }, [processQueue]);

  return (
    <RootPathSelectDialog
      open={rootDialog !== null}
      gameTitle={rootDialog?.gameTitle ?? "Game"}
      rootPaths={rootDialog?.rootPaths ?? []}
      onSelect={resolveRootPath}
      onClose={() => resolveRootPath(null)}
      onGoToSettings={() => {
        resolveRootPath(null);
        navigate("/settings?section=downloads");
      }}
    />
  );
}
