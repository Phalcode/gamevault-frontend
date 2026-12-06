import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Link } from "react-router";
import {
  ArrowDownTrayIcon,
  ArrowPathIcon,
  ArrowTopRightOnSquareIcon,
  PaintBrushIcon,
  PlusIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { Badge } from "@tw/badge";
import { Button } from "@tw/button";
import { Dialog, DialogDescription, DialogTitle } from "@tw/dialog";
import { useAlertDialog } from "@/context/AlertDialogContext";
import {
  COMMUNITY_THEME_TEMPLATE_DOWNLOAD_NAME,
  COMMUNITY_THEMES_REPO_URL,
  fetchCommunityThemeTemplate,
  loadCommunityThemes,
  type CommunityTheme,
} from "@/lib/communityThemes";
import {
  importThemeFile,
  importThemeText,
  removeCustomTheme,
  selectCustomTheme,
  ThemeImportError,
  useThemeStore,
} from "@/utils/theme";
import { trackEvent } from "@/utils/analytics";
import type { StoredTheme, ThemeColors } from "@/lib/themeSchema";

const THEME_FILE_TYPES = ".gvtheme,.toml,text/plain,application/toml";

function PaletteSwatch({ colors }: { colors: ThemeColors }) {
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 -space-x-1 rounded-full border border-gv-line bg-gv-panel-strong p-1"
    >
      {[colors.background, colors.surface, colors.accent, colors.text].map(
        (color, index) => (
          <span
            key={index}
            className="size-4 rounded-full border border-black/10 dark:border-white/10"
            style={{ backgroundColor: color }}
          />
        ),
      )}
    </span>
  );
}

function ThemeRow({
  theme,
  active,
  entitled,
  busy,
  onApply,
  onRemove,
}: {
  theme: StoredTheme;
  active: boolean;
  entitled: boolean;
  busy: boolean;
  onApply: () => void;
  onRemove: () => void;
}) {
  return (
    <li className="flex flex-col gap-3 rounded-xl border border-gv-line bg-gv-panel-strong p-3 sm:flex-row sm:items-center">
      <PaletteSwatch colors={theme.colors} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p
            className="truncate text-sm font-semibold text-gv-text"
            title={theme.name}
          >
            {theme.name}
          </p>
          <Badge color={theme.mode === "dark" ? "zinc" : "amber"}>
            {theme.mode === "dark" ? "Dark" : "Light"}
          </Badge>
        </div>
        <p className="mt-0.5 truncate text-xs text-gv-muted">
          {theme.author ? `by ${theme.author}` : "Community theme"}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          type="button"
          outline
          onClick={onApply}
          disabled={!entitled || active || busy}
        >
          {active ? "Applied" : "Apply"}
        </Button>
        <Button
          type="button"
          plain
          onClick={onRemove}
          disabled={busy}
          aria-label={`Remove ${theme.name}`}
        >
          <TrashIcon className="size-4" />
        </Button>
      </div>
    </li>
  );
}

function CommunityThemeRow({
  entry,
  installed,
  active,
  entitled,
  busy,
  onInstall,
}: {
  entry: CommunityTheme;
  installed: StoredTheme | undefined;
  active: boolean;
  entitled: boolean;
  busy: boolean;
  onInstall: () => void;
}) {
  const label = active ? "Applied" : installed ? "Reinstall" : "Install";

  return (
    <li className="flex flex-col gap-3 rounded-xl border border-gv-line bg-gv-panel-soft p-3 sm:flex-row sm:items-start">
      <PaletteSwatch colors={entry.colors} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p
            className="truncate text-sm font-semibold text-gv-text"
            title={entry.name}
          >
            {entry.name}
          </p>
          <Badge color={entry.mode === "dark" ? "zinc" : "amber"}>
            {entry.mode === "dark" ? "Dark" : "Light"}
          </Badge>
        </div>
        <p className="mt-0.5 truncate text-xs text-gv-muted">
          {entry.author ? `by ${entry.author}` : "Community theme"}
        </p>
        {entry.description && (
          <p className="mt-1 line-clamp-2 text-xs leading-5 text-gv-muted">
            {entry.description}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          type="button"
          outline
          onClick={onInstall}
          disabled={!entitled || busy || active}
        >
          {label}
        </Button>
      </div>
    </li>
  );
}

/**
 * Appearance control for community themes.
 *
 * Installed themes are managed locally. The online library is loaded from the
 * GameVault community themes repository when the manager is opened.
 */
export function CommunityThemesControl() {
  const { themes, activeThemeId, entitled } = useThemeStore();
  const { showAlert } = useAlertDialog();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [managerOpen, setManagerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [library, setLibrary] = useState<CommunityTheme[] | null>(null);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [libraryRefresh, setLibraryRefresh] = useState(0);
  const [installingFile, setInstallingFile] = useState<string | null>(null);
  const [templateBusy, setTemplateBusy] = useState(false);

  useEffect(() => {
    if (!managerOpen) return;
    const controller = new AbortController();
    setLibraryLoading(true);
    setLibraryError(null);
    void loadCommunityThemes(controller.signal)
      .then((entries) => {
        if (!controller.signal.aborted) setLibrary(entries);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setLibrary(null);
        setLibraryError(
          error instanceof Error
            ? error.message
            : "The community theme library could not be loaded.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLibraryLoading(false);
      });
    return () => controller.abort();
  }, [managerOpen, libraryRefresh]);

  const pickFile = () => fileInputRef.current?.click();

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setBusy(true);
    try {
      const theme = await importThemeFile(file);
      trackEvent("theme_imported", { mode: theme.mode });
      setManagerOpen(true);
    } catch (error) {
      await showAlert({
        title: "Couldn't import theme",
        description:
          error instanceof ThemeImportError || error instanceof Error
            ? error.message
            : "The theme file could not be read.",
        tone: "danger",
        affirmativeText: "OK",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async (theme: StoredTheme) => {
    setBusy(true);
    try {
      const applied = await selectCustomTheme(theme.id);
      if (applied) {
        trackEvent("theme_applied", { mode: theme.mode });
      }
    } catch {
      await showAlert({
        title: "Couldn't save the theme selection",
        description:
          "The theme was applied for this session but could not be persisted.",
        tone: "danger",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (theme: StoredTheme) => {
    const confirmed = await showAlert({
      title: `Remove “${theme.name}”?`,
      description: "This deletes the imported theme from this installation.",
      affirmativeText: "Remove",
      negativeText: "Cancel",
      tone: "danger",
    });
    if (!confirmed) return;
    setBusy(true);
    try {
      await removeCustomTheme(theme.id);
      trackEvent("theme_removed", {});
    } catch {
      await showAlert({
        title: "Couldn't remove theme",
        description: "The theme file could not be saved.",
        tone: "danger",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleInstallCommunity = async (entry: CommunityTheme) => {
    setInstallingFile(entry.file);
    try {
      const theme = await importThemeText(entry.text);
      trackEvent("theme_installed", {
        mode: theme.mode,
        source: "community",
      });
    } catch (error) {
      await showAlert({
        title: "Couldn't install theme",
        description:
          error instanceof Error
            ? error.message
            : "The community theme could not be installed.",
        tone: "danger",
      });
    } finally {
      setInstallingFile(null);
    }
  };

  const downloadTemplate = async () => {
    setTemplateBusy(true);
    try {
      const text = await fetchCommunityThemeTemplate();
      const blob = new Blob([text], { type: "application/toml" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = COMMUNITY_THEME_TEMPLATE_DOWNLOAD_NAME;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      await showAlert({
        title: "Couldn't download the template",
        description:
          error instanceof Error
            ? error.message
            : "The community repository could not be reached.",
        tone: "danger",
      });
    } finally {
      setTemplateBusy(false);
    }
  };

  const findInstalled = (entry: CommunityTheme) =>
    themes.find(
      (theme) =>
        theme.name.toLocaleLowerCase() === entry.name.toLocaleLowerCase() &&
        (theme.author ?? "").toLocaleLowerCase() ===
          (entry.author ?? "").toLocaleLowerCase(),
    );

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {entitled !== true && (
        <span className="text-xs text-gv-muted">
          {entitled === null ? (
            "Checking GameVault+…"
          ) : (
            <>
              GameVault+ required.{" "}
              <Link to="/gamevault-plus" className="text-gv-accent">
                Details
              </Link>
            </>
          )}
        </span>
      )}
      <input
        ref={fileInputRef}
        type="file"
        accept={THEME_FILE_TYPES}
        className="sr-only"
        onChange={handleFile}
        tabIndex={-1}
      />
      <Button
        type="button"
        outline
        onClick={pickFile}
        disabled={entitled !== true || busy}
      >
        <PlusIcon className="size-4" aria-hidden="true" />
        Import
      </Button>
      <Button type="button" onClick={() => setManagerOpen(true)}>
        Manage
      </Button>

      <Dialog
        open={managerOpen}
        onClose={() => setManagerOpen(false)}
        size="5xl"
        className="!flex !h-[min(92vh,900px)] !flex-col !overflow-hidden"
      >
        <div className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <PaintBrushIcon
              className="size-5 text-gv-accent"
              aria-hidden="true"
            />
            Community themes
          </DialogTitle>
          <DialogDescription>
            Import a <code>.gvtheme</code> file or install one from the
            community repository. Themes only change GameVault's colours; they
            cannot run code or load remote content. Community themes are a
            GameVault+ feature.
          </DialogDescription>

          {entitled !== true && (
            <div className="mt-4 rounded-xl border border-gv-line bg-gv-panel-soft p-3 text-sm text-gv-muted">
              {entitled === null ? (
                "Checking your GameVault+ subscription…"
              ) : (
                <>
                  An active GameVault+ subscription is required to import and
                  apply community themes.{" "}
                  <Link to="/gamevault-plus" className="text-gv-accent">
                    Open GameVault+
                  </Link>
                </>
              )}
            </div>
          )}
        </div>

        <div className="mt-4 grid min-h-0 flex-1 grid-rows-2 gap-4">
          <section className="flex min-h-0 flex-col">
            <div className="flex shrink-0 items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-gv-text">
                Installed themes
              </h3>
              <span className="text-xs text-gv-muted">
                {themes.length} {themes.length === 1 ? "theme" : "themes"}
              </span>
            </div>

            <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
              {themes.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-gv-line bg-gv-panel-soft p-5 text-center">
                  <PaintBrushIcon
                    className="mx-auto size-7 text-gv-muted"
                    aria-hidden="true"
                  />
                  <p className="mt-2 text-sm font-medium text-gv-text">
                    No community themes yet
                  </p>
                  <p className="mt-1 text-xs text-gv-muted">
                    Import a file or pick one from the library.
                  </p>
                </div>
              ) : (
                <ul className="space-y-2">
                  {themes.map((theme) => (
                    <ThemeRow
                      key={theme.id}
                      theme={theme}
                      active={activeThemeId === theme.id}
                      entitled={entitled === true}
                      busy={busy || installingFile !== null}
                      onApply={() => void handleApply(theme)}
                      onRemove={() => void handleRemove(theme)}
                    />
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section className="flex min-h-0 flex-col border-t border-gv-line pt-4">
            <div className="shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-gv-text">
                    Community library
                  </h3>
                  <p className="mt-0.5 text-xs text-gv-muted">
                    Themes published in the community repository.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={COMMUNITY_THEMES_REPO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-gv-line bg-gv-panel-strong px-2.5 py-1.5 text-xs font-medium text-gv-text transition-colors hover:border-gv-line-strong hover:text-gv-accent"
                  >
                    Repository
                    <ArrowTopRightOnSquareIcon
                      className="size-3.5"
                      aria-hidden="true"
                    />
                  </a>
                  <Button
                    type="button"
                    plain
                    aria-label="Refresh community themes"
                    onClick={() => setLibraryRefresh((value) => value + 1)}
                    disabled={libraryLoading}
                  >
                    <ArrowPathIcon
                      className={
                        libraryLoading
                          ? "size-4 motion-safe:animate-spin"
                          : "size-4"
                      }
                    />
                  </Button>
                </div>
              </div>
            </div>

            <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
              {libraryLoading && !library && (
                <p className="text-sm text-gv-muted">
                  Loading community themes…
                </p>
              )}
              {libraryError && (
                <div className="rounded-xl border border-gv-danger/30 bg-gv-danger/10 p-3 text-sm text-gv-danger">
                  <p>{libraryError}</p>
                  <Button
                    type="button"
                    plain
                    className="mt-1"
                    onClick={() => setLibraryRefresh((value) => value + 1)}
                  >
                    Try again
                  </Button>
                </div>
              )}
              {library && library.length > 0 && (
                <ul className="space-y-2">
                  {library.map((entry) => {
                    const installed = findInstalled(entry);
                    return (
                      <CommunityThemeRow
                        key={entry.file}
                        entry={entry}
                        installed={installed}
                        active={installed?.id === activeThemeId}
                        entitled={entitled === true}
                        busy={installingFile !== null || busy}
                        onInstall={() => void handleInstallCommunity(entry)}
                      />
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </div>

        <div className="mt-4 flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-gv-line pt-4">
          <p className="max-w-md text-xs leading-5 text-gv-muted">
            Themes use a small TOML file with a name, a mode and six colours.
            Download the template from the community repository to start one.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              outline
              onClick={() => void downloadTemplate()}
              disabled={templateBusy}
            >
              <ArrowDownTrayIcon className="size-4" aria-hidden="true" />
              {templateBusy ? "Downloading…" : "Template"}
            </Button>
            <Button
              type="button"
              color="indigo"
              onClick={pickFile}
              disabled={entitled !== true || busy}
            >
              <PlusIcon className="size-4" aria-hidden="true" />
              Import theme
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
