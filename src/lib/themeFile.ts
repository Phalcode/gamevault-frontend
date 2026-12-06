import { parse } from "smol-toml";
import { validateThemeDefinition, type ThemeDefinition } from "./themeSchema";

/** A community theme file is intentionally small: colours only. */
export const MAX_THEME_FILE_BYTES = 64 * 1024;

export interface ThemeFileResult {
  theme: ThemeDefinition | null;
  errors: string[];
}

/**
 * Parses a `.gvtheme` TOML file. The parser is imported by the import UI only,
 * so `smol-toml` never enters the initial application bundle.
 */
export function parseThemeToml(text: string): ThemeFileResult {
  const withoutBom = text.replace(/^\uFEFF/, "");
  const bytes = new TextEncoder().encode(withoutBom).length;
  if (bytes > MAX_THEME_FILE_BYTES) {
    return {
      theme: null,
      errors: [
        `The theme file is too large (${Math.ceil(bytes / 1024)} kB). The limit is 64 kB.`,
      ],
    };
  }
  if (!withoutBom.trim()) {
    return { theme: null, errors: ["The theme file is empty."] };
  }

  let raw: unknown;
  try {
    raw = parse(withoutBom);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      theme: null,
      errors: [`Could not read the TOML theme file: ${message}`],
    };
  }

  return validateThemeDefinition(raw);
}
