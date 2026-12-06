// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  emptyThemeState,
  inferMode,
  sanitizeThemeState,
  validateThemeDefinition,
  type ThemeStateV1,
} from "./themeSchema";

const validTheme = {
  name: "Midnight Ocean",
  author: "Tester",
  mode: "dark",
  colors: {
    background: "#0b1020",
    surface: "#131a2b",
    text: "#f2f6ff",
    muted: "#9aa8bd",
    accent: "#6d7cff",
    border: "#2a3650",
  },
};

function storedState(): ThemeStateV1 {
  const validation = validateThemeDefinition(validTheme);
  return {
    version: 1,
    themes: validation.theme
      ? [{ ...validation.theme, id: "theme-1", importedAt: 1 }]
      : [],
    activeThemeId: "theme-1",
  };
}

beforeEach(() => {
  localStorage.clear();
});

describe("validateThemeDefinition", () => {
  it("normalizes a valid theme and derives missing fields", () => {
    const { theme, errors } = validateThemeDefinition(validTheme);
    expect(errors).toEqual([]);
    expect(theme?.mode).toBe("dark");
    expect(theme?.colors.accent).toBe("#6d7cff");
    expect(theme?.colors.onAccent).toBe("#000000");
  });

  it("infers light and dark modes from the background", () => {
    expect(inferMode("#ffffff")).toBe("light");
    expect(inferMode("#0b1020")).toBe("dark");
  });

  it("expands short hex colours", () => {
    const { theme } = validateThemeDefinition({
      ...validTheme,
      colors: { ...validTheme.colors, accent: "#abc" },
    });
    expect(theme?.colors.accent).toBe("#aabbcc");
  });

  it("picks a readable on-accent colour", () => {
    const lightAccent = validateThemeDefinition({
      ...validTheme,
      colors: { ...validTheme.colors, accent: "#ffff00" },
    });
    expect(lightAccent.theme?.colors.onAccent).toBe("#000000");

    const darkAccent = validateThemeDefinition({
      ...validTheme,
      colors: { ...validTheme.colors, accent: "#000000" },
    });
    expect(darkAccent.theme?.colors.onAccent).toBe("#ffffff");
  });

  it("rejects missing and malformed values", () => {
    const { theme, errors } = validateThemeDefinition({
      name: "",
      mode: "sepia",
      colors: {
        ...validTheme.colors,
        accent: "red; background: url(evil)",
      },
    });
    expect(theme).toBeNull();
    expect(errors.join("\n")).toMatch(/name/);
    expect(errors.join("\n")).toMatch(/mode/);
    expect(errors.join("\n")).toMatch(/colors\.accent/);
  });

  it("rejects a missing colors table", () => {
    const { theme, errors } = validateThemeDefinition({ name: "No colours" });
    expect(theme).toBeNull();
    expect(errors).toContain("The [colors] table is required.");
  });

  it("rejects a newer theme schema", () => {
    const { theme, errors } = validateThemeDefinition({
      ...validTheme,
      schema: 2,
    });
    expect(theme).toBeNull();
    expect(errors.join(" ")).toMatch(/newer GameVault/);
  });
});

describe("sanitizeThemeState", () => {
  it("keeps valid themes and the active selection", () => {
    const state = sanitizeThemeState(storedState());
    expect(state.themes).toHaveLength(1);
    expect(state.themes[0].name).toBe("Midnight Ocean");
    expect(state.activeThemeId).toBe("theme-1");
  });

  it("drops invalid themes and clears a missing active selection", () => {
    const state = sanitizeThemeState({
      version: 1,
      themes: [
        { ...storedState().themes[0], colors: { background: "not-a-colour" } },
        storedState().themes[0],
      ],
      activeThemeId: "missing",
    });
    expect(state.themes).toHaveLength(1);
    expect(state.activeThemeId).toBeNull();
  });

  it("rejects other state versions", () => {
    expect(sanitizeThemeState({ version: 2, themes: [] })).toEqual(
      emptyThemeState(),
    );
  });
});
