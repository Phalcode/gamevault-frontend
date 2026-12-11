import { GamevaultGame } from "@/api/models/GamevaultGame";
import { Media } from "@/components/Media";
import CoverPlaceholder from "@/components/CoverPlaceholder";
import { useAuth } from "@/context/AuthContext";
import { useAlertDialog } from "@/context/AlertDialogContext";
import { useDownloads } from "@/context/DownloadContext";
import { getGameCoverMediaId } from "@/hooks/useGames";
import { CloudArrowDownIcon } from "@heroicons/react/16/solid";
import {
  StarIcon as StarSolid,
  Cog8ToothIcon,
  ArrowUpCircleIcon,
  ArchiveBoxIcon,
} from "@heroicons/react/24/solid";
import { StarIcon as StarOutline } from "@heroicons/react/24/outline";
import { Button } from "@tw/button";
import { GameSettings } from "@/components/admin/GameSettings";
import { VersionSelectDialog } from "@/components/VersionSelectDialog";
import { RootPathSelectDialog } from "@/components/RootPathSelectDialog";
import { getRootPaths } from "@/utils/rootPaths";
import { isTauriApp } from "@/utils/tauri";
import { trackEvent } from "@/utils/analytics";
import {
  launchInstalledGame,
  launchOutcomeAlert,
} from "@/utils/launchInstalledGame";
import {
  formatGameSize,
  initialGameBookmarked,
  resolveSortMetric,
} from "@/utils/gameCard";
import { isGameUpdateAvailable } from "@/utils/gameUpdate";
import { Alert, AlertTitle } from "@tw/alert";
import {
  Dropdown,
  DropdownButton,
  DropdownItem,
  DropdownLabel,
  DropdownMenu,
} from "@tw/dropdown";
import clsx from "clsx";
import { memo, useCallback, useMemo, useState, useEffect } from "react";
import { Link, useNavigate } from "react-router";
import { GameVersion } from "@/api/models/GameVersion";

const installTypeBadges = new Map([
  [
    "WINDOWS_SETUP",
    { label: "Windows Setup", short: "WS", icon: Cog8ToothIcon },
  ],
  [
    "WINDOWS_PORTABLE",
    { label: "Windows Portable", short: "WP", icon: ArchiveBoxIcon },
  ],
  [
    "LINUX_PORTABLE",
    { label: "Linux Portable", short: "LP", icon: ArchiveBoxIcon },
  ],
]);

const GameCard = memo(function GameCard({
  game,
  sortBy,
  hideInstalledBadge = false,
}: {
  game: GamevaultGame;
  sortBy?: string;
  hideInstalledBadge?: boolean;
}) {
  const { serverUrl, user, authFetch } = useAuth();
  const { showAlert } = useAlertDialog();
  // Detect if this is a locally installed game (set by Library for installed games)
  const installedInfo = (game as any)?._installedInfo as
    | {
        gameId?: number;
        installationDirectory: string;
        versionDirectory: string;
        versionId: number;
        versionName: string;
        gameType?: string | null;
        isCurrentServer?: boolean;
        serverIdentifiers?: string[];
        originServerUrl?: string | null;
      }
    | undefined;
  const onUninstalledCallback = (game as any)?._onUninstalled as
    (() => void) | undefined;
  const isInstalled = !!installedInfo;
  const installedFromOtherServer = installedInfo?.isCurrentServer === false;
  // Derive initial bookmarked state from raw API shape (bookmarked_users or bookmarkedUsers)
  const currentUserId = (user as any)?.id ?? (user as any)?.ID;
  const initialBookmarked = useMemo(
    () => initialGameBookmarked(game, currentUserId),
    [game, currentUserId],
  );
  const [bookmarked, setBookmarked] = useState<boolean>(initialBookmarked);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [localGame, setLocalGame] = useState<GamevaultGame>(game);
  const [versionDialogOpen, setVersionDialogOpen] = useState(false);
  const [selectableVersions, setSelectableVersions] = useState<GameVersion[]>(
    [],
  );
  const [pendingDownloadAction, setPendingDownloadAction] = useState<
    "direct" | "tauri" | "client" | null
  >(null);
  const [rootSelectOpen, setRootSelectOpen] = useState(false);
  const [pendingRootPath, setPendingRootPath] = useState<string | null>(null);
  const navigate = useNavigate();

  const coverId = getGameCoverMediaId(localGame) as number | string | null;

  // A single card may offer several versions with different install types.
  // Don't show the default version's type if it would mislabel other versions.
  const versions = localGame.versions;
  const firstVersionType = versions?.[0]?.type;
  const installType = installedInfo
    ? installedInfo.gameType
    : versions?.length
      ? versions.every((version) => version.type === firstVersionType)
        ? firstVersionType
        : undefined
      : localGame.type;
  const installTypeBadge = installType
    ? installTypeBadges.get(installType)
    : undefined;

  useEffect(() => {
    setLocalGame(game);
  }, [game]);

  // A game only has an update when it is installed locally and the server's
  // current default version tag differs from the installed one.
  const updateAvailable = useMemo(
    () =>
      !installedFromOtherServer &&
      isGameUpdateAvailable(localGame, installedInfo),
    [installedFromOtherServer, localGame, installedInfo],
  );

  const toggleBookmark = useCallback(
    async (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!serverUrl || !currentUserId || bookmarkBusy) return;
      const base = serverUrl.replace(/\/+$/, "");
      const url = `${base}/api/users/me/bookmark/${game.id}`;
      const next = !bookmarked;
      setBookmarked(next); // optimistic
      setBookmarkBusy(true);
      try {
        const res = await authFetch(url, { method: next ? "POST" : "DELETE" });
        if (!res.ok) throw new Error(`Bookmark toggle failed (${res.status})`);
        trackEvent("game_bookmark_toggled", {
          source: "card",
          bookmarked: next,
        });
      } catch (err) {
        trackEvent("game_bookmark_toggled", {
          source: "card",
          bookmarked: !next,
          success: false,
        });
        // Roll back the optimistic state and surface the failure instead of
        // failing silently (e.g. when the game no longer exists on the server).
        setBookmarked(!next);
        showAlert({
          title: "Couldn't update bookmark",
          description:
            "The bookmark couldn't be updated. The game may no longer exist on the server.",
        });
      } finally {
        setBookmarkBusy(false);
      }
    },
    [
      serverUrl,
      currentUserId,
      bookmarkBusy,
      authFetch,
      game.id,
      bookmarked,
      showAlert,
    ],
  );
  const { startDownload } = useDownloads() as any;

  const isTauri = isTauriApp();

  const rawSize = localGame.size;

  const formattedSize = formatGameSize(
    typeof rawSize === "number" ? rawSize : Number(rawSize),
  );

  // Dynamic metric based on current sort
  const sortMetric = useMemo(
    () => resolveSortMetric(sortBy, localGame, formattedSize),
    [sortBy, formattedSize, localGame],
  );

  const resolveVersions = useCallback(async (): Promise<GameVersion[]> => {
    if (Array.isArray(localGame.versions) && localGame.versions.length > 0) {
      return localGame.versions;
    }
    if (!serverUrl) return [];

    const base = serverUrl.replace(/\/+$/, "");
    const res = await authFetch(`${base}/api/games/${game.id}`, {
      method: "GET",
    });
    if (!res.ok) return [];
    const fullGame = (await res.json()) as GamevaultGame;
    const fullVersions = Array.isArray(fullGame.versions)
      ? fullGame.versions
      : [];
    if (fullVersions.length > 0) {
      setLocalGame((prev) => ({ ...prev, versions: fullVersions }));
    }
    return fullVersions;
  }, [localGame.versions, serverUrl, authFetch, game.id]);

  const executeDownloadAction = useCallback(
    (
      action: "direct" | "tauri" | "client",
      selectedVersion: GameVersion,
      rootPath?: string,
    ) => {
      const resolvedTitle = localGame.metadata?.title || localGame.title;
      const filePathFallback = selectedVersion.file_path
        ? selectedVersion.file_path.split(/[/\\]/).pop()
        : undefined;
      const selectedFilename =
        filePathFallback && filePathFallback.trim().length > 0
          ? filePathFallback
          : `${resolvedTitle}.zip`;

      if (action === "client") {
        const url = `gamevault://install?gameid=${game.id}&versionid=${selectedVersion.id}`;
        window.location.href = url;
        return;
      }

      startDownload({
        gameId: game.id,
        versionId: selectedVersion.id,
        versionName: selectedVersion.version,
        gameTitle: resolvedTitle,
        gameMetadata: localGame.metadata,
        gameType: (selectedVersion.type || localGame.type) as any,
        filename: selectedFilename,
        downloadRootPath: rootPath,
      });

      showAlert({
        title: (
          <>
            Added <span translate="no">{resolvedTitle}</span> to the download
            queue
          </>
        ),
      });
    },
    [game.id, localGame, showAlert, startDownload],
  );

  const selectVersionAndRun = useCallback(
    async (action: "direct" | "tauri" | "client", rootPath?: string) => {
      const versions = await resolveVersions();

      if (!versions.length) {
        showAlert({
          title: "No downloadable version found",
          description:
            "This game currently has no available version to download.",
        });
        return;
      }

      if (versions.length === 1) {
        executeDownloadAction(action, versions[0], rootPath);
        return;
      }

      setSelectableVersions(versions);
      setPendingDownloadAction(action);
      setPendingRootPath(rootPath ?? null);
      setVersionDialogOpen(true);
    },
    [resolveVersions, showAlert, executeDownloadAction],
  );

  const handleDirectDownload = useCallback(async () => {
    if (!serverUrl) return;
    await selectVersionAndRun("direct");
  }, [serverUrl, selectVersionAndRun]);

  const handleTauriDownload = useCallback(
    async (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!serverUrl) return;

      console.log("=== handleTauriDownload called ===");
      console.log("Game ID:", game.id);

      try {
        const rootPaths = getRootPaths();
        console.log("Root paths:", rootPaths);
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

        if (rootPaths.length === 1) {
          console.log("Single root path — proceeding directly");
          await selectVersionAndRun("tauri", rootPaths[0].path);
          return;
        }

        console.log("Multiple root paths — showing selection dialog");
        setRootSelectOpen(true);
      } catch (error) {
        console.error("Error starting Tauri download:", error);
      }
    },
    [serverUrl, selectVersionAndRun],
  );

  const handleRootPathSelect = useCallback(
    (rootPath: string) => {
      setRootSelectOpen(false);
      void selectVersionAndRun("tauri", rootPath);
    },
    [selectVersionAndRun],
  );

  const handleGoToSettingsFromRootSelect = useCallback(() => {
    setRootSelectOpen(false);
    navigate("/settings?section=downloads");
  }, [navigate]);

  const handlePlayGame = useCallback(
    async (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!installedInfo) return;

      const outcome = await launchInstalledGame({
        gameId: game.id,
        title: localGame.metadata?.title || localGame.title || "Game",
        versionDirectory: installedInfo.versionDirectory,
        installationDirectory: installedInfo.installationDirectory,
        source: "card",
      });
      const alert = launchOutcomeAlert(outcome);
      if (alert) showAlert(alert);
    },
    [installedInfo, localGame, game.id, showAlert],
  );

  const handleClientDownload = useCallback(async () => {
    await selectVersionAndRun("client");
  }, [selectVersionAndRun]);

  const handleVersionSelect = useCallback(
    (selectedVersion: GameVersion) => {
      if (!pendingDownloadAction) return;
      executeDownloadAction(
        pendingDownloadAction,
        selectedVersion,
        pendingRootPath ?? undefined,
      );
      setVersionDialogOpen(false);
      setPendingDownloadAction(null);
      setPendingRootPath(null);
      setSelectableVersions([]);
    },
    [pendingDownloadAction, pendingRootPath, executeDownloadAction],
  );

  const gameViewUrl = `/library/${game.id}`;

  const handleOpenSettings = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setSettingsOpen(true);
  }, []);

  return (
    <>
      {/* Outer wrapper owns the shadow + lift. Lift uses `transform` (not
          Tailwind's `translate`): will-change + translateZ make it one
          pre-rasterized composited layer, so Chromium moves a texture instead
          of re-rasterizing edges. The shadow NEVER changes on hover — a
          box-shadow swap forces a repaint at the hover instant, flashing the
          1px bottom seam when the card sits on a fractional scroll position. */}
      <div
        data-gamepad-group="game-card"
        className={clsx(
          "group/card relative rounded-3xl shadow-(--shadow-card)",
          "transform-gpu will-change-transform backface-hidden",
          "transition-transform duration-200 ease-out hover:[transform:translateY(-4px)_translateZ(0)]",
          // The library keeps every loaded page mounted, so after deep
          // scrolling hundreds of cards were laid out, painted and promoted to
          // their own composited layer at once. That is what turned returning
          // from a game into a multi-second blank screen. Skipping off-screen
          // cards keeps the cost proportional to what is actually visible.
          "game-card-deferred-paint",
        )}
      >
        <Link
          to={installedFromOtherServer ? "#" : gameViewUrl}
          title={
            installedFromOtherServer
              ? `Open settings for this installation — origin: ${
                  installedInfo.originServerUrl ?? "unknown"
                }`
              : undefined
          }
          onClick={(event) => {
            if (installedFromOtherServer) {
              event.preventDefault();
              event.stopPropagation();
              setSettingsOpen(true);
              return;
            }
            trackEvent("game_card_opened", {
              installed: Boolean(installedInfo),
              type: game.type,
            });
          }}
          className={clsx(
            // No own layer here — rasterize into the wrapper's single composited
            // layer so content + shadow move as one texture (a second layer
            // misaligns 1px at the bottom during the transform move).
            "relative flex flex-col overflow-hidden rounded-3xl bg-[linear-gradient(180deg,var(--color-gv-panel-strong)_0%,var(--color-gv-panel)_100%)]",
            "cursor-pointer select-none",
            "focus:outline-none focus:ring-2 focus:ring-gv-accent-cool",
          )}
        >
          {/* Cover art container. NO overflow-hidden here: the oversized Media is
            clipped by the inner absolute wrapper, while the bottom fade below
            is free to bleed 1px into the footer — an overflow-hidden on this
            box would clip that bleed and leave a 1px open line at the bottom
            of the artwork in Chromium. */}
          <div
            className={clsx(
              "relative flex aspect-3/4 w-full items-center justify-center",
              coverId &&
                "bg-[radial-gradient(circle_at_top,rgba(100,89,223,0.14),transparent_52%),linear-gradient(180deg,rgba(255,255,255,0.04),rgba(255,255,255,0))]",
            )}
          >
            <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
              {coverId ? (
                <Media
                  media={
                    {
                      id:
                        typeof coverId === "number"
                          ? coverId
                          : Number(coverId) || 0,
                      created_at: new Date(0),
                      entity_version: 0,
                    } as any
                  }
                  size={300}
                  className="h-full w-full object-contain rounded-none"
                  square
                  alt={localGame.title}
                  gameId={localGame.id}
                  mediaSlot="cover"
                  fallback={
                    <CoverPlaceholder
                      title={
                        localGame.metadata?.title || localGame.title || "Game"
                      }
                      size="large"
                      className="h-full w-full"
                    />
                  }
                />
              ) : (
                <CoverPlaceholder
                  title={localGame.metadata?.title || localGame.title || "Game"}
                  size="large"
                  className="h-full w-full"
                />
              )}
            </div>

            {/* Gradient fade at bottom for button contrast. Snapped on hover,
              extended 1px below the cover bottom (`-bottom-px`) and NOT inside
              the Media clip wrapper, so it bleeds 1px into the footer and the
              bottom of the artwork never shows a 1px open line in Chromium. */}
            <div className="pointer-events-none absolute inset-x-0 -bottom-px h-24 bg-[linear-gradient(transparent,var(--color-gv-panel)_90%)] opacity-0 group-hover/card:opacity-100! group-focus-within/card:opacity-100!" />

            {installTypeBadge && (
              <span
                title={installTypeBadge.label}
                className="absolute bottom-2 left-2 z-10 inline-flex h-6 items-center gap-1 rounded-full bg-gv-panel/90 px-2 text-[10px] font-semibold text-gv-text ring-1 ring-gv-line transition-opacity group-hover/card:pointer-events-none group-hover/card:opacity-0! group-focus-within/card:opacity-0!"
              >
                <installTypeBadge.icon className="size-3" aria-hidden="true" />
                <span aria-hidden="true">{installTypeBadge.short}</span>
                <span className="sr-only">{installTypeBadge.label}</span>
              </span>
            )}

            {/* Icon-only "Installed" / "Update available" indicator in the
              lower-right corner so server games that are already installed
              locally are recognizable at a glance. When a newer version exists
              on the server it turns into an amber up-arrow. It is a passive
              marker (no text, tooltip only) and fades out on hover so it never
              clashes with the centered Play/Download action button. */}
            {isInstalled && !hideInstalledBadge && (
              <span
                title={updateAvailable ? "Update available" : "Installed"}
                aria-label={updateAvailable ? "Update available" : "Installed"}
                className={clsx(
                  "pointer-events-none absolute bottom-2 right-2 z-10 flex size-6 items-center justify-center rounded-full border backdrop-blur-sm transition-opacity duration-200 group-hover/card:opacity-0! group-focus-within/card:opacity-0!",
                  updateAvailable
                    ? "border-amber-400/50 bg-amber-500/25 text-amber-300"
                    : "border-emerald-400/40 bg-emerald-500/20 text-emerald-300",
                )}
              >
                {updateAvailable ? (
                  <ArrowUpCircleIcon
                    className="h-3.5 w-3.5"
                    aria-hidden="true"
                  />
                ) : (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="h-3.5 w-3.5"
                    aria-hidden="true"
                  >
                    <path
                      fillRule="evenodd"
                      d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
                      clipRule="evenodd"
                    />
                  </svg>
                )}
              </span>
            )}

            {/* Corner action buttons - hidden until hover */}
            {/* Bookmark */}
            {!installedFromOtherServer && (
              <button
                type="button"
                onClick={toggleBookmark}
                data-analytics-id="card.bookmark"
                aria-label={bookmarked ? "Remove bookmark" : "Add bookmark"}
                aria-pressed={bookmarked}
                disabled={!currentUserId || bookmarkBusy}
                className={clsx(
                  "absolute top-2 right-2 flex size-11 cursor-pointer items-center justify-center rounded-lg border backdrop-blur-xl transition-all duration-200",
                  "opacity-0 translate-y-1 group-hover/card:opacity-100! group-hover/card:translate-y-0! group-focus-within/card:opacity-100! group-focus-within/card:translate-y-0!",
                  "disabled:cursor-not-allowed disabled:opacity-50",
                  bookmarked
                    ? "border-gv-warning/40 bg-gv-warning/15"
                    : "border-gv-line bg-gv-panel-soft/80 hover:border-gv-line-strong hover:bg-gv-panel",
                  "active:scale-95",
                )}
              >
                {bookmarked ? (
                  <StarSolid className="h-5 w-5 text-gv-warning" />
                ) : (
                  <StarOutline className="h-5 w-5 text-gv-muted" />
                )}
              </button>
            )}

            {/* Settings */}
            <button
              type="button"
              onClick={handleOpenSettings}
              data-analytics-id="card.settings"
              aria-label="Settings"
              className={clsx(
                "absolute top-2 left-2 flex size-11 cursor-pointer items-center justify-center rounded-lg border border-gv-line bg-gv-panel-soft/80 text-gv-muted backdrop-blur-xl transition-all duration-200",
                "opacity-0 translate-y-1 group-hover/card:opacity-100! group-hover/card:translate-y-0! group-focus-within/card:opacity-100! group-focus-within/card:translate-y-0!",
                "hover:border-gv-line-strong hover:bg-gv-panel hover:text-gv-text",
                "active:scale-95",
              )}
              title="Settings"
            >
              <Cog8ToothIcon className="h-5 w-5" />
            </button>

            {/* Centered primary action: Download / Play */}
            {isInstalled ? (
              <button
                type="button"
                aria-label="Play"
                onClick={handlePlayGame}
                data-analytics-id="card.play"
                className={clsx(
                  "absolute bottom-3 left-1/2 -translate-x-1/2 flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-indigo-400/40 bg-indigo-500/90 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-black/30 backdrop-blur-sm transition-all duration-200",
                  "opacity-0 translate-y-2 group-hover/card:opacity-100! group-hover/card:translate-y-0! group-focus-within/card:opacity-100! group-focus-within/card:translate-y-0!",
                  "hover:bg-indigo-400 active:scale-[0.97]",
                )}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  className="h-4 w-4 fill-current"
                >
                  <path d="M8 17.175V6.825q0-.425.3-.713t.7-.287q.125 0 .263.037t.262.113l8.15 5.175q.225.15.338.375t.112.475t-.112.475t-.338.375l-8.15 5.175q-.125.075-.262.113T9 18.175q-.4 0-.7-.288t-.3-.712" />
                </svg>
                Play
              </button>
            ) : (
              <div
                className={clsx(
                  "absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center transition-all duration-200",
                  "opacity-0 translate-y-2 group-hover/card:opacity-100! group-hover/card:translate-y-0! group-focus-within/card:opacity-100! group-focus-within/card:translate-y-0!",
                )}
              >
                {isTauri ? (
                  <Button
                    color="indigo"
                    data-analytics-id="card.download"
                    aria-label={`Download ${localGame.title}${formattedSize ? ` (${formattedSize})` : ""}`}
                    className="h-9 px-3 gap-2 flex items-center justify-center"
                    title={`Download ${localGame.title}${formattedSize ? ` (${formattedSize})` : ""}`}
                    onClick={handleTauriDownload}
                  >
                    <CloudArrowDownIcon className="w-5 h-5 shrink-0" />
                    {formattedSize ? (
                      <span className="text-xs font-medium whitespace-nowrap">
                        {formattedSize}
                      </span>
                    ) : (
                      <span className="text-xs font-medium whitespace-nowrap">
                        Download
                      </span>
                    )}
                  </Button>
                ) : (
                  <Dropdown>
                    <DropdownButton
                      as={Button}
                      color="indigo"
                      aria-label={`Download ${localGame.title}${formattedSize ? ` (${formattedSize})` : ""}`}
                      className="h-9 px-3 gap-2 flex items-center justify-center"
                      onClick={(e: React.MouseEvent) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                    >
                      <CloudArrowDownIcon className="w-5 h-5 shrink-0" />
                      {formattedSize ? (
                        <span className="text-xs font-medium whitespace-nowrap">
                          {formattedSize}
                        </span>
                      ) : (
                        <span className="text-xs font-medium whitespace-nowrap">
                          Download
                        </span>
                      )}
                    </DropdownButton>
                    <DropdownMenu className="min-w-48" anchor="top end">
                      <DropdownItem
                        onClick={(e: React.MouseEvent) => {
                          e.preventDefault();
                          e.stopPropagation();
                          void handleDirectDownload();
                        }}
                      >
                        <DropdownLabel>Direct Download</DropdownLabel>
                      </DropdownItem>
                      <DropdownItem
                        onClick={(e: React.MouseEvent) => {
                          e.preventDefault();
                          e.stopPropagation();
                          void handleClientDownload();
                        }}
                      >
                        <DropdownLabel>
                          Download via GameVault Client
                        </DropdownLabel>
                      </DropdownItem>
                    </DropdownMenu>
                  </Dropdown>
                )}
              </div>
            )}
          </div>

          {/* Metadata footer */}
          <div className="flex flex-col gap-0.5 px-3 pb-3 pt-2.5">
            <h3
              className="truncate text-sm font-semibold tracking-[-0.02em] text-gv-text"
              title={localGame.metadata?.title || localGame.title}
              translate="no"
            >
              {localGame.metadata?.title || localGame.title}
            </h3>
            {/* Always rendered: a missing metric (e.g. no date for a game that
                predates created_at) must not shrink the card and make the grid
                rows ragged. */}
            <p className="truncate text-xs text-gv-muted">
              {sortMetric || "—"}
            </p>
            {installedFromOtherServer && (
              <p
                className="truncate text-[11px] font-medium text-gv-warning"
                title={
                  installedInfo.originServerUrl ?? "Origin server URL unknown"
                }
              >
                From other Server
              </p>
            )}
          </div>
        </Link>
      </div>
      {settingsOpen && (
        <GameSettings
          game={game}
          installedGameOverride={
            installedFromOtherServer && installedInfo
              ? {
                  gameId: installedInfo.gameId ?? game.id,
                  gameTitle:
                    localGame.metadata?.title || localGame.title || "Game",
                  gameType: installedInfo.gameType ?? undefined,
                  versionId: installedInfo.versionId,
                  versionName: installedInfo.versionName,
                  installationDirectory: installedInfo.installationDirectory,
                  versionDirectory: installedInfo.versionDirectory,
                  serverIdentifiers: installedInfo.serverIdentifiers ?? [],
                  originServerUrl: installedInfo.originServerUrl ?? null,
                }
              : undefined
          }
          onClose={() => setSettingsOpen(false)}
          onGameUpdated={(updatedGame) => setLocalGame(updatedGame)}
          onUninstalled={onUninstalledCallback}
        />
      )}
      <RootPathSelectDialog
        open={rootSelectOpen}
        gameTitle={localGame.metadata?.title || localGame.title || "Game"}
        rootPaths={(() => {
          try {
            return getRootPaths();
          } catch {
            return [];
          }
        })()}
        onSelect={handleRootPathSelect}
        onClose={() => setRootSelectOpen(false)}
        onGoToSettings={handleGoToSettingsFromRootSelect}
      />
      <VersionSelectDialog
        open={versionDialogOpen}
        gameTitle={localGame.metadata?.title || localGame.title || "Game"}
        versions={selectableVersions}
        onClose={() => {
          setVersionDialogOpen(false);
          setPendingDownloadAction(null);
          setPendingRootPath(null);
          setSelectableVersions([]);
        }}
        onSelect={handleVersionSelect}
      />
    </>
  );
});

export default GameCard;
