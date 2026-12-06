import { MAX_THEME_FILE_BYTES, parseThemeToml } from "@/lib/themeFile";
import type { ThemeDefinition } from "@/lib/themeSchema";

/** Public repository that hosts community themes and the template. */
export const COMMUNITY_THEMES_REPO_URL =
  "https://github.com/Phalcode/gamevault-community-themes";
export const COMMUNITY_THEMES_RAW_BASE =
  "https://raw.githubusercontent.com/Phalcode/gamevault-community-themes/master/v2";
export const COMMUNITY_THEMES_INDEX_URL = `${COMMUNITY_THEMES_RAW_BASE}/index.json`;
export const COMMUNITY_THEMES_TEMPLATE_URL = `${COMMUNITY_THEMES_RAW_BASE}/_template.gvtheme`;
export const COMMUNITY_THEME_TEMPLATE_DOWNLOAD_NAME =
  "gamevault-theme-template.gvtheme";

const MAX_INDEX_BYTES = 32 * 1024;
const MAX_THEMES = 100;
const THEME_FILE_PATTERN = /^[a-z0-9][a-z0-9._-]*\.gvtheme$/i;

export interface CommunityTheme extends ThemeDefinition {
  file: string;
  /** Raw TOML, fetched and validated so installing does not need a refetch. */
  text: string;
}

async function fetchText(
  url: string,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok) {
    throw new Error(
      `The community theme repository returned HTTP ${response.status}.`,
    );
  }
  const text = await response.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    throw new Error("The downloaded theme data is too large.");
  }
  return text;
}

async function fetchThemeFile(
  file: string,
  signal?: AbortSignal,
): Promise<CommunityTheme> {
  const text = await fetchText(
    `${COMMUNITY_THEMES_RAW_BASE}/${encodeURIComponent(file)}`,
    MAX_THEME_FILE_BYTES,
    signal,
  );
  const parsed = parseThemeToml(text);
  if (!parsed.theme) {
    throw new Error(
      parsed.errors.join(" ") || `The community theme ${file} is invalid.`,
    );
  }
  return { ...parsed.theme, file, text };
}

/**
 * Loads the theme manifest from the community repository and downloads every
 * listed theme. Invalid individual files are skipped so one broken submission
 * cannot hide the rest of the collection.
 */
export async function loadCommunityThemes(
  signal?: AbortSignal,
): Promise<CommunityTheme[]> {
  const indexText = await fetchText(
    COMMUNITY_THEMES_INDEX_URL,
    MAX_INDEX_BYTES,
    signal,
  );

  let index: unknown;
  try {
    index = JSON.parse(indexText);
  } catch {
    throw new Error("The community theme index is not valid JSON.");
  }
  if (
    !index ||
    typeof index !== "object" ||
    (index as { version?: unknown }).version !== 1 ||
    !Array.isArray((index as { themes?: unknown }).themes)
  ) {
    throw new Error("The community theme index has an unsupported format.");
  }

  const files = Array.from(
    new Set(
      (index as { themes: unknown[] }).themes.filter(
        (file): file is string =>
          typeof file === "string" && THEME_FILE_PATTERN.test(file),
      ),
    ),
  ).slice(0, MAX_THEMES);

  if (files.length === 0) {
    throw new Error("The community theme index does not list any themes.");
  }

  const themes = (
    await Promise.all(
      files.map(async (file) => {
        try {
          return await fetchThemeFile(file, signal);
        } catch (error) {
          if (signal?.aborted) throw error;
          return null;
        }
      }),
    )
  ).filter((theme): theme is CommunityTheme => theme !== null);

  if (themes.length === 0) {
    throw new Error(
      "No community themes could be loaded. Check your connection and try again.",
    );
  }

  return themes.sort((left, right) => left.name.localeCompare(right.name));
}

/** Downloads and validates the template from the community repository. */
export async function fetchCommunityThemeTemplate(
  signal?: AbortSignal,
): Promise<string> {
  const text = await fetchText(
    COMMUNITY_THEMES_TEMPLATE_URL,
    MAX_THEME_FILE_BYTES,
    signal,
  );
  const parsed = parseThemeToml(text);
  if (!parsed.theme) {
    throw new Error("The community theme template is invalid.");
  }
  return text;
}
