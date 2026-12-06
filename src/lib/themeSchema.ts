/**
 * Shape and validation for GameVault community themes.
 *
 * Theme values are written into CSS custom properties, so colours are
 * restricted to plain hex values. Anything else (raw CSS, `url(...)`, fonts)
 * is rejected before it can reach the document.
 */

export type ThemeColorMode = "light" | "dark";

export interface ThemeColors {
  background: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
  border: string;
  success?: string;
  warning?: string;
  danger?: string;
  /** Text and icons placed on top of the accent colour. */
  onAccent: string;
}

export interface ThemeDefinition {
  name: string;
  author?: string;
  description?: string;
  mode: ThemeColorMode;
  colors: ThemeColors;
}

export interface StoredTheme extends ThemeDefinition {
  id: string;
  importedAt: number;
}

export interface ThemeStateV1 {
  version: 1;
  themes: StoredTheme[];
  activeThemeId: string | null;
}

export interface ThemeValidation {
  theme: ThemeDefinition | null;
  errors: string[];
}

export const THEME_STATE_VERSION = 1;
export const MAX_THEME_NAME_LENGTH = 60;
export const MAX_THEME_AUTHOR_LENGTH = 80;
export const MAX_THEME_DESCRIPTION_LENGTH = 240;
export const MAX_THEME_COUNT = 100;

const REQUIRED_COLORS = [
  "background",
  "surface",
  "text",
  "muted",
  "accent",
  "border",
] as const;

const OPTIONAL_COLORS = ["success", "warning", "danger", "onAccent"] as const;

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readText(
  value: unknown,
  field: string,
  maxLength: number,
  errors: string[],
  required: boolean,
): string | undefined {
  if (value === undefined) {
    if (required) errors.push(`${field} is required.`);
    return undefined;
  }
  if (typeof value !== "string") {
    errors.push(`${field} must be text.`);
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    if (required) errors.push(`${field} cannot be empty.`);
    return undefined;
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    errors.push(`${field} must be a single line without control characters.`);
    return undefined;
  }
  if (trimmed.length > maxLength) {
    errors.push(`${field} must be at most ${maxLength} characters.`);
    return undefined;
  }
  return trimmed;
}

/** Expands #abc to #aabbcc so stored themes have one canonical form. */
function normalizeHex(
  value: unknown,
  field: string,
  errors: string[],
): string | undefined {
  if (typeof value !== "string" || !HEX_COLOR.test(value.trim())) {
    errors.push(`${field} must be a hex colour such as #6d7cff.`);
    return undefined;
  }
  const trimmed = value.trim().toLowerCase();
  if (trimmed.length === 4) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }
  return trimmed;
}

function hexChannels(hex: string): [number, number, number] {
  const value = hex.slice(1);
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

function linearChannel(channel: number): number {
  const value = channel / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance for a normalized six-digit hex colour. */
function luminance(hex: string): number {
  const [red, green, blue] = hexChannels(hex).map(linearChannel);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(a: string, b: string): number {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Picks black or white for content on top of the accent colour. */
export function bestOnAccent(accent: string): string {
  return contrast(accent, "#ffffff") >= contrast(accent, "#000000")
    ? "#ffffff"
    : "#000000";
}

/** Infers the UI mode from how bright the background is. */
export function inferMode(background: string): ThemeColorMode {
  return luminance(background) > 0.18 ? "light" : "dark";
}

/**
 * Validates a parsed theme document (or a stored theme object).
 *
 * Unknown keys are ignored so the format can grow without breaking old files.
 */
export function validateThemeDefinition(raw: unknown): ThemeValidation {
  const errors: string[] = [];
  if (!isRecord(raw)) {
    return {
      theme: null,
      errors: ["The theme file must contain a TOML table."],
    };
  }

  if (raw.schema !== undefined && raw.schema !== 1) {
    errors.push(
      "schema must be 1. This theme may require a newer GameVault version.",
    );
  }

  const name = readText(raw.name, "name", MAX_THEME_NAME_LENGTH, errors, true);
  const author = readText(
    raw.author,
    "author",
    MAX_THEME_AUTHOR_LENGTH,
    errors,
    false,
  );
  const description = readText(
    raw.description,
    "description",
    MAX_THEME_DESCRIPTION_LENGTH,
    errors,
    false,
  );

  let mode: ThemeColorMode | undefined;
  if (raw.mode !== undefined) {
    const normalized =
      typeof raw.mode === "string" ? raw.mode.trim().toLowerCase() : "";
    if (normalized === "dark" || normalized === "light") {
      mode = normalized;
    } else {
      errors.push('mode must be "dark" or "light".');
    }
  }

  if (!isRecord(raw.colors)) {
    errors.push("The [colors] table is required.");
    return { theme: null, errors };
  }

  const colors: Partial<ThemeColors> = {};
  for (const key of REQUIRED_COLORS) {
    const value = normalizeHex(raw.colors[key], `colors.${key}`, errors);
    if (value) colors[key] = value;
  }
  for (const key of OPTIONAL_COLORS) {
    if (raw.colors[key] === undefined) continue;
    const value = normalizeHex(raw.colors[key], `colors.${key}`, errors);
    if (value) colors[key] = value;
  }

  if (mode === undefined && colors.background) {
    mode = inferMode(colors.background);
  }

  if (errors.length > 0) {
    return { theme: null, errors };
  }

  return {
    theme: {
      name: name!,
      author,
      description,
      mode: mode!,
      colors: {
        background: colors.background!,
        surface: colors.surface!,
        text: colors.text!,
        muted: colors.muted!,
        accent: colors.accent!,
        border: colors.border!,
        success: colors.success,
        warning: colors.warning,
        danger: colors.danger,
        onAccent: colors.onAccent ?? bestOnAccent(colors.accent!),
      },
    },
    errors: [],
  };
}

/**
 * Validates a state object read from localStorage or the native settings file.
 * Invalid themes are discarded instead of blocking the app.
 */
export function sanitizeThemeState(raw: unknown): ThemeStateV1 {
  const empty = emptyThemeState();
  if (!isRecord(raw) || raw.version !== THEME_STATE_VERSION) return empty;
  if (!Array.isArray(raw.themes)) return empty;

  const themes: StoredTheme[] = [];
  const seen = new Set<string>();
  for (const candidate of raw.themes.slice(0, MAX_THEME_COUNT)) {
    if (!isRecord(candidate)) continue;
    const { theme, errors } = validateThemeDefinition(candidate);
    if (!theme || errors.length > 0) continue;
    if (typeof candidate.id !== "string" || !candidate.id.trim()) continue;
    if (seen.has(candidate.id)) continue;
    const importedAt =
      typeof candidate.importedAt === "number" &&
      Number.isFinite(candidate.importedAt)
        ? candidate.importedAt
        : 0;
    seen.add(candidate.id);
    themes.push({ ...theme, id: candidate.id, importedAt });
  }

  const activeThemeId =
    typeof raw.activeThemeId === "string" &&
    themes.some((theme) => theme.id === raw.activeThemeId)
      ? raw.activeThemeId
      : null;

  return { version: THEME_STATE_VERSION, themes, activeThemeId };
}

export function emptyThemeState(): ThemeStateV1 {
  return { version: THEME_STATE_VERSION, themes: [], activeThemeId: null };
}
