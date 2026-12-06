// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { MAX_THEME_FILE_BYTES, parseThemeToml } from "./themeFile";

const SAMPLE_THEME = `# A sample community theme
schema = 1
name = "My Theme"
author = "your-name"
description = "A short description of the mood and colours."
mode = "dark"

[colors]
background = "#0b1020"
surface = "#131a2b"
text = "#f2f6ff"
muted = "#9aa8bd"
accent = "#6d7cff"
border = "#2a3650"

success = "#56d692"
warning = "#f1c56c"
danger = "#ef7373"
`;

describe("parseThemeToml", () => {
  it("parses the documented theme template", () => {
    const result = parseThemeToml(SAMPLE_THEME);
    expect(result.errors).toEqual([]);
    expect(result.theme?.name).toBe("My Theme");
    expect(result.theme?.mode).toBe("dark");
    expect(result.theme?.colors.accent).toBe("#6d7cff");
  });

  it("accepts comments and omitted optional fields", () => {
    const result = parseThemeToml(`
      # A minimal theme
      name = "Paper"
      [colors]
      background = "#fafafa"
      surface = "#ffffff"
      text = "#111111"
      muted = "#555555"
      accent = "#222222"
      border = "#dddddd"
    `);
    expect(result.errors).toEqual([]);
    expect(result.theme?.mode).toBe("light");
    expect(result.theme?.colors.onAccent).toBe("#ffffff");
  });

  it("reports malformed TOML and invalid colours", () => {
    expect(parseThemeToml("[colors").errors[0]).toMatch(/TOML/i);
    const invalid = parseThemeToml(`
      name = "Broken"
      [colors]
      background = "#000000"
      surface = "#000000"
      text = "#ffffff"
      muted = "#ffffff"
      accent = "blue"
      border = "#000000"
    `);
    expect(invalid.theme).toBeNull();
    expect(invalid.errors.join(" ")).toMatch(/colors\.accent/);
  });

  it("rejects oversized files before parsing", () => {
    const result = parseThemeToml("#".repeat(MAX_THEME_FILE_BYTES + 1));
    expect(result.theme).toBeNull();
    expect(result.errors[0]).toMatch(/too large/i);
  });
});
