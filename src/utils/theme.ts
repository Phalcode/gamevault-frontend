import { useEffect, useState } from "react";
import {
  emptyThemeState,
  MAX_THEME_COUNT,
  type StoredTheme,
  type ThemeStateV1,
} from "@/lib/themeSchema";
import { subscribePlusEntitlement } from "@/utils/plusEntitlement";
import { loadThemeState, saveThemeState } from "@/utils/themeStorage";

export type ThemeMode = "system" | "light" | "dark";

export type ThemeSelection =
  { kind: "builtin"; mode: ThemeMode } | { kind: "custom"; theme: StoredTheme };

export interface ThemeStoreSnapshot {
  themes: StoredTheme[];
  activeThemeId: string | null;
  /** `null` until the GameVault+ check completed. */
  entitled: boolean | null;
  /** What is actually painted right now. */
  effective: ThemeSelection;
}

const STORAGE_KEY = "darkMode";

const CUSTOM_PROPERTIES = [
  "--color-gv-bg",
  "--color-gv-shell",
  "--color-gv-panel",
  "--color-gv-panel-strong",
  "--color-gv-panel-soft",
  "--color-gv-text",
  "--color-gv-muted",
  "--color-gv-line",
  "--color-gv-line-strong",
  "--color-gv-accent",
  "--color-gv-accent-strong",
  "--color-gv-accent-cool",
  "--color-gv-accent-text",
  "--color-gv-success",
  "--color-gv-warning",
  "--color-gv-danger",
];

let state: ThemeStateV1 = emptyThemeState();
let entitled: boolean | null = null;
let previewMode: ThemeMode | null = null;
let initialized = false;
let snapshot = makeSnapshot();
let plusUnsubscribe: (() => void) | null = null;
let mediaQuery: MediaQueryList | null = null;

const listeners = new Set<() => void>();

function resolveIsDark(mode: ThemeMode): boolean {
  if (mode === "dark") return true;
  if (mode === "light") return false;
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
}

export function getStoredTheme(): ThemeMode {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "true") return "dark";
    if (value === "false") return "light";
  } catch {
    // localStorage unavailable
  }
  return "system";
}

function storeBuiltInMode(mode: ThemeMode): void {
  try {
    if (mode === "system") {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, mode === "dark" ? "true" : "false");
    }
  } catch {
    // localStorage unavailable
  }
}

function dispatchMode(isDark: boolean): void {
  try {
    window.dispatchEvent(
      new CustomEvent("darkMode", { detail: { darkMode: isDark } }),
    );
  } catch {
    // events unavailable
  }
}

function clearCustomProperties(): void {
  const root = document.documentElement;
  for (const property of CUSTOM_PROPERTIES) {
    root.style.removeProperty(property);
  }
  delete root.dataset.theme;
}

function applyBuiltIn(mode: ThemeMode): void {
  clearCustomProperties();
  const isDark = resolveIsDark(mode);
  document.documentElement.classList.toggle("dark", isDark);
  document.documentElement.style.colorScheme = isDark ? "dark" : "light";
  dispatchMode(isDark);
}

function mix(primary: string, secondary: string, percent: number): string {
  return `color-mix(in srgb, ${primary} ${percent}%, ${secondary})`;
}

function applyCustom(theme: StoredTheme): void {
  const root = document.documentElement;
  const { colors } = theme;
  const isDark = theme.mode === "dark";
  root.classList.toggle("dark", isDark);
  root.style.colorScheme = theme.mode;
  root.dataset.theme = "custom";

  const values: Record<string, string> = {
    "--color-gv-bg": colors.background,
    "--color-gv-shell": colors.surface,
    "--color-gv-panel": colors.surface,
    "--color-gv-panel-strong": isDark
      ? mix(colors.surface, colors.text, 92)
      : mix(colors.surface, "#ffffff", 92),
    "--color-gv-panel-soft": mix(colors.surface, "transparent", 78),
    "--color-gv-text": colors.text,
    "--color-gv-muted": colors.muted,
    "--color-gv-line": colors.border,
    "--color-gv-line-strong": mix(colors.accent, colors.border, 35),
    "--color-gv-accent": colors.accent,
    "--color-gv-accent-strong": mix(colors.accent, colors.text, 80),
    "--color-gv-accent-cool": mix(colors.accent, colors.text, 72),
    "--color-gv-accent-text": colors.onAccent,
  };
  for (const [property, value] of Object.entries(values)) {
    root.style.setProperty(property, value);
  }

  for (const property of [
    "--color-gv-success",
    "--color-gv-warning",
    "--color-gv-danger",
  ]) {
    root.style.removeProperty(property);
  }
  if (colors.success)
    root.style.setProperty("--color-gv-success", colors.success);
  if (colors.warning)
    root.style.setProperty("--color-gv-warning", colors.warning);
  if (colors.danger) root.style.setProperty("--color-gv-danger", colors.danger);

  dispatchMode(isDark);
}

function customTheme(): StoredTheme | null {
  if (!state.activeThemeId) return null;
  return state.themes.find((theme) => theme.id === state.activeThemeId) ?? null;
}

function applyEffectiveTheme(): void {
  if (previewMode) {
    applyBuiltIn(previewMode);
    return;
  }
  const theme = customTheme();
  if (theme && entitled !== false) {
    applyCustom(theme);
    return;
  }
  applyBuiltIn(getStoredTheme());
}

function makeSnapshot(): ThemeStoreSnapshot {
  const theme = customTheme();
  const builtIn = getStoredTheme();
  const effective: ThemeSelection =
    previewMode !== null
      ? { kind: "builtin", mode: previewMode }
      : theme && entitled !== false
        ? { kind: "custom", theme }
        : { kind: "builtin", mode: builtIn };
  return {
    themes: state.themes,
    activeThemeId: state.activeThemeId,
    entitled,
    effective,
  };
}

function refreshSnapshot(): void {
  snapshot = makeSnapshot();
  for (const listener of listeners) listener();
}

function onSystemPreferenceChange(): void {
  if (previewMode === null && !(customTheme() && entitled !== false)) {
    if (getStoredTheme() === "system") applyBuiltIn("system");
  }
}

function ensureSystemListener(): void {
  if (mediaQuery) return;
  try {
    mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    mediaQuery.addEventListener("change", onSystemPreferenceChange);
  } catch {
    // matchMedia unavailable
  }
}

async function persistState(): Promise<void> {
  await saveThemeState(state);
}

export function subscribeThemes(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getThemeSnapshot(): ThemeStoreSnapshot {
  return snapshot;
}

/**
 * Loads persisted themes and paints the effective theme before the first
 * React render. The plus subscription state arrives later.
 */
export async function initializeThemes(): Promise<void> {
  if (!initialized) {
    initialized = true;
    try {
      state = await loadThemeState();
    } catch {
      state = emptyThemeState();
    }
    ensureSystemListener();
    plusUnsubscribe = subscribePlusEntitlement((next) => {
      if (next.known) setCustomThemesEntitled(next.active);
    });
  }
  applyEffectiveTheme();
  refreshSnapshot();
}

/**
 * Applies a built-in mode. With `persist` it also becomes the saved selection
 * and clears any active community theme; `persist: false` is a visual preview
 * used by the login and register screens.
 */
export function applyTheme(mode: ThemeMode, persist = true): void {
  if (!persist) {
    previewMode = mode;
    applyBuiltIn(mode);
    refreshSnapshot();
    return;
  }

  previewMode = null;
  storeBuiltInMode(mode);
  if (state.activeThemeId !== null) {
    state = { ...state, activeThemeId: null };
    void persistState().catch((error) => {
      console.warn("Failed to save the theme selection:", error);
    });
  }
  applyBuiltIn(mode);
  refreshSnapshot();
}

export function previewBuiltInTheme(mode: ThemeMode): void {
  applyTheme(mode, false);
}

export function restoreStoredTheme(): void {
  previewMode = null;
  applyEffectiveTheme();
  refreshSnapshot();
}

export async function selectCustomTheme(id: string): Promise<boolean> {
  if (entitled !== true) return false;
  if (!state.themes.some((theme) => theme.id === id)) return false;
  previewMode = null;
  state = { ...state, activeThemeId: id };
  applyEffectiveTheme();
  refreshSnapshot();
  await persistState();
  return true;
}

export async function removeCustomTheme(id: string): Promise<void> {
  const themes = state.themes.filter((theme) => theme.id !== id);
  state = {
    ...state,
    themes,
    activeThemeId: state.activeThemeId === id ? null : state.activeThemeId,
  };
  applyEffectiveTheme();
  refreshSnapshot();
  await persistState();
}

export class ThemeImportError extends Error {}

/**
 * Reads and validates a `.gvtheme` file, then stores and applies it.
 * The TOML parser is loaded on demand so it stays out of the main bundle.
 */
export async function importThemeFile(file: File): Promise<StoredTheme> {
  const { MAX_THEME_FILE_BYTES } = await import("@/lib/themeFile");
  if (file.size > MAX_THEME_FILE_BYTES) {
    throw new ThemeImportError(
      "The theme file is too large. The limit is 64 kB.",
    );
  }
  return importThemeText(await file.text());
}

/** Imports a theme that was already read from a file or downloaded. */
export async function importThemeText(text: string): Promise<StoredTheme> {
  if (entitled !== true) {
    throw new ThemeImportError(
      "Community themes require an active GameVault+ subscription.",
    );
  }

  const { parseThemeToml } = await import("@/lib/themeFile");
  const parsed = parseThemeToml(text);
  if (!parsed.theme) {
    throw new ThemeImportError(
      parsed.errors.join("\n") || "This is not a valid GameVault theme file.",
    );
  }

  const existing = state.themes.find(
    (theme) =>
      theme.name.toLocaleLowerCase() ===
        parsed.theme!.name.toLocaleLowerCase() &&
      (theme.author ?? "").toLocaleLowerCase() ===
        (parsed.theme!.author ?? "").toLocaleLowerCase(),
  );
  if (!existing && state.themes.length >= MAX_THEME_COUNT) {
    throw new ThemeImportError(
      `You can keep at most ${MAX_THEME_COUNT} community themes.`,
    );
  }
  const theme: StoredTheme = {
    ...parsed.theme,
    id: existing?.id ?? createThemeId(),
    importedAt: existing?.importedAt ?? Date.now(),
  };
  const themes = existing
    ? state.themes.map((item) => (item.id === existing.id ? theme : item))
    : [...state.themes, theme];

  state = {
    ...state,
    themes,
    activeThemeId: theme.id,
  };
  previewMode = null;
  applyEffectiveTheme();
  refreshSnapshot();
  await persistState();
  return theme;
}

function createThemeId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `theme-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

export function setCustomThemesEntitled(next: boolean): void {
  if (entitled === next) return;
  entitled = next;
  applyEffectiveTheme();
  refreshSnapshot();
}

export function useThemeStore(): ThemeStoreSnapshot {
  const [value, setValue] = useState<ThemeStoreSnapshot>(getThemeSnapshot);

  useEffect(() => {
    const update = () => setValue(getThemeSnapshot());
    update();
    return subscribeThemes(update);
  }, []);

  return value;
}

export function useIsDark(): boolean {
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== "undefined"
      ? document.documentElement.classList.contains("dark")
      : false,
  );

  useEffect(() => {
    const apply = () =>
      setIsDark(document.documentElement.classList.contains("dark"));
    const onThemeChange = (event: Event) => {
      const detail = (event as CustomEvent).detail as
        { darkMode?: boolean } | undefined;
      if (typeof detail?.darkMode === "boolean") {
        setIsDark(detail.darkMode);
      }
    };

    apply();
    window.addEventListener("darkMode", onThemeChange);
    return () => window.removeEventListener("darkMode", onThemeChange);
  }, []);

  return isDark;
}

/** Test helper: forget the module state and listeners between tests. */
export function resetThemeForTests(): void {
  plusUnsubscribe?.();
  plusUnsubscribe = null;
  if (mediaQuery) {
    mediaQuery.removeEventListener("change", onSystemPreferenceChange);
    mediaQuery = null;
  }
  listeners.clear();
  state = emptyThemeState();
  entitled = null;
  previewMode = null;
  initialized = false;
  snapshot = makeSnapshot();
}
