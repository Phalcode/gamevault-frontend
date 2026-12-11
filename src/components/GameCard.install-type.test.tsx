// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import type { GamevaultGame } from "@/api/models/GamevaultGame";
import GameCard from "@/components/GameCard";

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ user: null, serverUrl: null }),
}));
vi.mock("@/context/AlertDialogContext", () => ({
  useAlertDialog: () => ({ showAlert: vi.fn() }),
}));
vi.mock("@/context/DownloadContext", () => ({
  useDownloads: () => ({ startDownload: vi.fn() }),
}));
vi.mock("@/hooks/useGames", () => ({ getGameCoverMediaId: () => null }));
vi.mock("@/components/Media", () => ({ Media: () => null }));
vi.mock("@/components/admin/GameSettings", () => ({
  GameSettings: () => null,
}));
vi.mock("@/components/RootPathSelectDialog", () => ({
  RootPathSelectDialog: () => null,
}));
vi.mock("@/components/VersionSelectDialog", () => ({
  VersionSelectDialog: () => null,
}));

afterEach(cleanup);

function renderTile(data: object) {
  return render(
    <MemoryRouter>
      <GameCard
        game={{ id: 1, title: "Test game", ...data } as GamevaultGame}
      />
    </MemoryRouter>,
  );
}

describe("GameCard install type", () => {
  it.each([
    ["WINDOWS_SETUP", "Windows Setup", "WS"],
    ["WINDOWS_PORTABLE", "Windows Portable", "WP"],
    ["LINUX_PORTABLE", "Linux Portable", "LP"],
  ])("labels %s before opening a thumbnail", (type, label, abbreviation) => {
    renderTile({ versions: [{ type }, { type }] });
    expect(screen.getByTitle(label).textContent).toContain(abbreviation);
    expect(screen.getByRole("link", { name: new RegExp(label) })).toBeTruthy();
  });

  it("uses the legacy type when the server omits version records", () => {
    renderTile({ type: "WINDOWS_SETUP" });
    expect(screen.getByTitle("Windows Setup")).toBeTruthy();
  });

  it("uses the installed version's type ahead of remote versions", () => {
    renderTile({
      _installedInfo: { gameType: "LINUX_PORTABLE" },
      versions: [{ type: "WINDOWS_SETUP" }],
    });
    expect(screen.getByTitle("Linux Portable")).toBeTruthy();
    expect(screen.queryByTitle("Windows Setup")).toBeNull();
  });

  it("omits a badge for mixed types even if a legacy type is present", () => {
    renderTile({
      type: "WINDOWS_SETUP",
      versions: [{ type: "WINDOWS_SETUP" }, { type: "LINUX_PORTABLE" }],
    });
    expect(screen.queryByTitle(/Windows Setup|Linux Portable/)).toBeNull();
  });

  it.each(["UNDETECTABLE", "FUTURE_TYPE", undefined])(
    "does not infer an install method for %s",
    (type) => {
      renderTile({ type });
      expect(
        screen.queryByTitle(/Windows Setup|Windows Portable|Linux Portable/),
      ).toBeNull();
    },
  );
});
