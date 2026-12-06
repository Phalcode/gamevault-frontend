// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyTheme,
  getStoredTheme,
  getThemeSnapshot,
  importThemeFile,
  initializeThemes,
  resetThemeForTests,
  selectCustomTheme,
  setCustomThemesEntitled,
} from "./theme";
import {
  publishPlusEntitlement,
  resetPlusEntitlementForTests,
} from "./plusEntitlement";
import type { ThemeStateV1 } from "@/lib/themeSchema";

const CUSTOM_STATE: ThemeStateV1 = {
  version: 1,
  themes: [
    {
      id: "theme-1",
      name: "Midnight Ocean",
      author: "Tester",
      mode: "dark",
      importedAt: 1,
      colors: {
        background: "#0b1020",
        surface: "#131a2b",
        text: "#f2f6ff",
        muted: "#9aa8bd",
        accent: "#6d7cff",
        border: "#2a3650",
        onAccent: "#ffffff",
      },
    },
  ],
  activeThemeId: "theme-1",
};

function seedCustomTheme(): void {
  localStorage.setItem("gv_theme_state", JSON.stringify(CUSTOM_STATE));
}

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.classList.remove("dark");
  document.documentElement.removeAttribute("style");
  document.documentElement.removeAttribute("data-theme");
  resetThemeForTests();
  resetPlusEntitlementForTests();
  window.matchMedia = vi.fn().mockReturnValue({
    matches: true,
    media: "(prefers-color-scheme: dark)",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) as any;
});

afterEach(() => {
  resetThemeForTests();
});

describe("getStoredTheme", () => {
  it("returns dark/light from the stored boolean string", () => {
    localStorage.setItem("darkMode", "true");
    expect(getStoredTheme()).toBe("dark");
    localStorage.setItem("darkMode", "false");
    expect(getStoredTheme()).toBe("light");
  });

  it("defaults to system when missing", () => {
    expect(getStoredTheme()).toBe("system");
  });
});

describe("applyTheme", () => {
  it("toggles the dark class and persists an explicit choice", () => {
    const spy = vi.spyOn(window, "dispatchEvent");
    applyTheme("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("darkMode")).toBe("true");
    const evt = spy.mock.calls.find(
      (c) => (c[0] as CustomEvent).type === "darkMode",
    );
    expect((evt?.[0] as CustomEvent).detail).toEqual({ darkMode: true });
  });

  it("removes the storage key when set to system", () => {
    localStorage.setItem("darkMode", "true");
    applyTheme("system");
    expect(localStorage.getItem("darkMode")).toBeNull();
    // matchMedia returns matches: true, so dark class is applied.
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("does not persist when persist is false", () => {
    applyTheme("light", false);
    expect(localStorage.getItem("darkMode")).toBeNull();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
});

describe("community themes", () => {
  it("applies the stored active theme on startup", async () => {
    seedCustomTheme();
    await initializeThemes();

    const snapshot = getThemeSnapshot();
    expect(snapshot.effective.kind).toBe("custom");
    expect(
      snapshot.effective.kind === "custom" && snapshot.effective.theme.name,
    ).toBe("Midnight Ocean");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.dataset.theme).toBe("custom");
    expect(
      document.documentElement.style.getPropertyValue("--color-gv-bg"),
    ).toBe("#0b1020");
    expect(
      document.documentElement.style.getPropertyValue("--color-gv-accent-text"),
    ).toBe("#ffffff");
  });

  it("falls back to the built-in theme when entitlement is inactive", async () => {
    seedCustomTheme();
    await initializeThemes();

    setCustomThemesEntitled(false);
    expect(getThemeSnapshot().effective.kind).toBe("builtin");
    expect(
      document.documentElement.style.getPropertyValue("--color-gv-bg"),
    ).toBe("");
    // matchMedia says dark, so the built-in fallback is dark.
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    setCustomThemesEntitled(true);
    expect(getThemeSnapshot().effective.kind).toBe("custom");
    expect(
      document.documentElement.style.getPropertyValue("--color-gv-bg"),
    ).toBe("#0b1020");
  });

  it("clears the active community theme when a built-in mode is chosen", async () => {
    seedCustomTheme();
    await initializeThemes();
    setCustomThemesEntitled(true);

    applyTheme("light");

    expect(getThemeSnapshot().effective).toEqual({
      kind: "builtin",
      mode: "light",
    });
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(
      document.documentElement.style.getPropertyValue("--color-gv-bg"),
    ).toBe("");
    const stored = JSON.parse(
      localStorage.getItem("gv_theme_state") ?? "{}",
    ) as ThemeStateV1;
    expect(stored.activeThemeId).toBeNull();
  });

  it("imports, stores and applies a theme file", async () => {
    await initializeThemes();
    setCustomThemesEntitled(true);

    const file = new File(
      [
        `name = "Paper"
[colors]
background = "#fafafa"
surface = "#ffffff"
text = "#111111"
muted = "#555555"
accent = "#222222"
border = "#dddddd"
`,
      ],
      "paper.gvtheme",
      { type: "application/toml" },
    );

    const imported = await importThemeFile(file);

    expect(imported.name).toBe("Paper");
    expect(imported.mode).toBe("light");
    expect(getThemeSnapshot().effective.kind).toBe("custom");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(localStorage.getItem("gv_theme_state")).toContain("Paper");
  });

  it("follows the GameVault+ entitlement published by the provider", async () => {
    seedCustomTheme();
    await initializeThemes();
    expect(getThemeSnapshot().effective.kind).toBe("custom");

    publishPlusEntitlement({ known: true, active: false });
    expect(getThemeSnapshot().effective.kind).toBe("builtin");

    publishPlusEntitlement({ known: true, active: true });
    expect(getThemeSnapshot().effective.kind).toBe("custom");
  });

  it("refuses to import without an active subscription", async () => {
    await initializeThemes();
    setCustomThemesEntitled(false);

    const file = new File(['name = "Paper"'], "paper.gvtheme");
    await expect(importThemeFile(file)).rejects.toThrow(/GameVault\+/);
  });

  it("replaces a theme with the same name and author", async () => {
    await initializeThemes();
    setCustomThemesEntitled(true);
    const makeFile = (background: string) =>
      new File(
        [
          `name = "Paper"
author = "Tester"
[colors]
background = "${background}"
surface = "#ffffff"
text = "#111111"
muted = "#555555"
accent = "#222222"
border = "#dddddd"
`,
        ],
        "paper.gvtheme",
      );

    const first = await importThemeFile(makeFile("#fafafa"));
    const second = await importThemeFile(makeFile("#eeeeee"));

    expect(first.id).toBe(second.id);
    expect(second.colors.background).toBe("#eeeeee");
    const stored = JSON.parse(
      localStorage.getItem("gv_theme_state") ?? "{}",
    ) as ThemeStateV1;
    expect(stored.themes).toHaveLength(1);
  });

  it("does not select a community theme without entitlement", async () => {
    seedCustomTheme();
    await initializeThemes();
    setCustomThemesEntitled(false);

    await expect(selectCustomTheme("theme-1")).resolves.toBe(false);
    expect(getThemeSnapshot().effective.kind).toBe("builtin");
  });
});
