// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommunityThemesControl } from "./CommunityThemes";
import {
  initializeThemes,
  resetThemeForTests,
  setCustomThemesEntitled,
} from "@/utils/theme";
import { resetPlusEntitlementForTests } from "@/utils/plusEntitlement";

const communityMocks = vi.hoisted(() => ({
  loadCommunityThemes: vi.fn(async (): Promise<unknown[]> => []),
  fetchCommunityThemeTemplate: vi.fn(async () => ""),
}));

vi.mock("@/lib/communityThemes", () => ({
  COMMUNITY_THEMES_REPO_URL: "https://example.test/themes",
  COMMUNITY_THEME_TEMPLATE_DOWNLOAD_NAME: "template.gvtheme",
  loadCommunityThemes: communityMocks.loadCommunityThemes,
  fetchCommunityThemeTemplate: communityMocks.fetchCommunityThemeTemplate,
}));

vi.mock("@/context/AlertDialogContext", () => ({
  useAlertDialog: () => ({ showAlert: vi.fn(async () => true) }),
}));

const STATE = {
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
        onAccent: "#000000",
      },
    },
  ],
  activeThemeId: "theme-1",
};

function renderControl() {
  return render(
    <MemoryRouter>
      <CommunityThemesControl />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.classList.remove("dark");
  resetThemeForTests();
  resetPlusEntitlementForTests();
  communityMocks.loadCommunityThemes.mockReset();
  communityMocks.loadCommunityThemes.mockResolvedValue([]);
  communityMocks.fetchCommunityThemeTemplate.mockReset();
  communityMocks.fetchCommunityThemeTemplate.mockResolvedValue("");
  window.matchMedia = vi.fn().mockReturnValue({
    matches: true,
    media: "(prefers-color-scheme: dark)",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) as any;
});

describe("CommunityThemesControl", () => {
  it("shows the empty state", async () => {
    await initializeThemes();
    setCustomThemesEntitled(true);
    renderControl();

    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    expect(await screen.findByText("No community themes yet")).toBeTruthy();
  });

  it("shows imported themes", async () => {
    localStorage.setItem("gv_theme_state", JSON.stringify(STATE));
    await initializeThemes();
    setCustomThemesEntitled(true);
    renderControl();

    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    expect(await screen.findByText("Midnight Ocean")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Applied" })).toBeTruthy();
  });

  it("installs a theme from the online community library", async () => {
    communityMocks.loadCommunityThemes.mockResolvedValue([
      {
        file: "ocean.gvtheme",
        name: "Ocean",
        author: "Tester",
        mode: "dark",
        colors: {
          background: "#001122",
          surface: "#112233",
          text: "#ffffff",
          muted: "#aabbcc",
          accent: "#3366ff",
          border: "#223344",
          onAccent: "#ffffff",
        },
        text: `name = "Ocean"
author = "Tester"
mode = "dark"
[colors]
background = "#001122"
surface = "#112233"
text = "#ffffff"
muted = "#aabbcc"
accent = "#3366ff"
border = "#223344"
`,
      },
    ]);
    await initializeThemes();
    setCustomThemesEntitled(true);
    renderControl();

    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    expect(await screen.findByText("Ocean")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Install" }));

    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: "Applied" }).length,
      ).toBeGreaterThan(0),
    );
    expect(localStorage.getItem("gv_theme_state")).toContain("Ocean");
  });

  it("locks importing without GameVault+", async () => {
    await initializeThemes();
    setCustomThemesEntitled(false);
    renderControl();

    expect(screen.getByText(/GameVault\+ required/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Import" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    expect(await screen.findByText(/subscription is required/i)).toBeTruthy();
  });
});
