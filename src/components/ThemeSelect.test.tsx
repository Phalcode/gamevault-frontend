// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ThemeSelect from "./ThemeSelect";
import {
  initializeThemes,
  resetThemeForTests,
  setCustomThemesEntitled,
} from "@/utils/theme";
import { resetPlusEntitlementForTests } from "@/utils/plusEntitlement";

const STATE = {
  version: 1,
  themes: [
    {
      id: "theme-1",
      name: "Midnight Ocean",
      mode: "dark",
      importedAt: 1,
      colors: {
        background: "#0b1020",
        surface: "#131a2b",
        text: "#f2f6ff",
        muted: "#9aa8bd",
        accent: "#6d7cff",
        border: "#2a3650",
        onAccent: "#000000",
      },
    },
  ],
  activeThemeId: null,
};

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  document.documentElement.classList.remove("dark");
  resetThemeForTests();
  resetPlusEntitlementForTests();
  window.matchMedia = vi.fn().mockReturnValue({
    matches: true,
    media: "(prefers-color-scheme: dark)",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) as any;
});

describe("ThemeSelect", () => {
  it("lists imported themes for subscribers", async () => {
    localStorage.setItem("gv_theme_state", JSON.stringify(STATE));
    await initializeThemes();
    setCustomThemesEntitled(true);
    render(<ThemeSelect />);

    fireEvent.click(screen.getByRole("button"));
    expect(await screen.findByText("Midnight Ocean")).toBeTruthy();
  });

  it("hides imported themes without an active subscription", async () => {
    localStorage.setItem("gv_theme_state", JSON.stringify(STATE));
    await initializeThemes();
    setCustomThemesEntitled(false);
    render(<ThemeSelect />);

    fireEvent.click(screen.getByRole("button"));
    expect(screen.queryByText("Midnight Ocean")).toBeNull();
    expect(screen.getAllByText("System").length).toBeGreaterThan(0);
  });
});
