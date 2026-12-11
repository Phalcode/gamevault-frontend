// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GamevaultGame } from "@/api/models/GamevaultGame";
import { GameSettings } from "./GameSettings";

const mocks = vi.hoisted(() => ({
  authFetch: vi.fn(),
  invoke: vi.fn(),
  isTauriApp: vi.fn(),
  showAlert: vi.fn(),
}));

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    serverUrl: "https://gamevault.example",
    authFetch: mocks.authFetch,
    user: { role: 3 },
  }),
}));
vi.mock("@/context/AlertDialogContext", () => ({
  useAlertDialog: () => ({ showAlert: mocks.showAlert }),
}));
vi.mock("@/context/OfflineContext", () => ({
  useOnlineStatus: () => ({ isOnline: true }),
}));
vi.mock("@/context/UmuContext", () => ({
  useUmu: () => ({}),
}));
vi.mock("@/hooks/useServerStatus", () => ({
  useServerStatus: () => ({ info: null }),
}));
vi.mock("@/utils/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/tauri")>()),
  isTauriApp: mocks.isTauriApp,
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

const game = {
  id: 1,
  title: "Filename",
  metadata: { title: "Katamari & Röck #2" },
} as GamevaultGame;
const steamGridUrl =
  "https://www.steamgriddb.com/search/grids?term=Katamari%20%26%20R%C3%B6ck%20%232";

describe("Game Settings image search", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.isTauriApp.mockReturnValue(false);
    mocks.authFetch.mockResolvedValue({
      ok: true,
      json: async () => game,
    });
    mocks.invoke.mockResolvedValue([]);
  });

  afterEach(() => vi.restoreAllMocks());

  it("opens SteamGridDB only on click and keeps Google cover and background searches", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const user = userEvent.setup();
    render(<GameSettings game={game} onClose={vi.fn()} />);

    const steamGrid = await screen.findByRole("button", {
      name: "Find Covers on SteamGridDB",
    });
    expect(open).not.toHaveBeenCalled();
    await user.click(steamGrid);
    expect(open).toHaveBeenLastCalledWith(
      steamGridUrl,
      "_blank",
      "noopener,noreferrer",
    );

    await user.click(
      screen.getByRole("button", { name: "Find Images on Google" }),
    );
    expect(open).toHaveBeenLastCalledWith(
      "https://www.google.com/search?q=Katamari%20%26%20R%C3%B6ck%20%232%20Game%20Box%20Art&tbm=isch",
      "_blank",
      "noopener,noreferrer",
    );

    await user.click(screen.getByRole("button", { name: "Find Images" }));
    expect(open).toHaveBeenLastCalledWith(
      "https://www.google.com/search?q=Katamari%20%26%20R%C3%B6ck%20%232%20Game%20Background%20Art&tbm=isch",
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("uses the existing system-browser command on desktop", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    mocks.isTauriApp.mockReturnValue(true);
    const user = userEvent.setup();
    render(<GameSettings game={game} onClose={vi.fn()} />);

    await user.click(
      await screen.findByRole("button", { name: "Find Covers on SteamGridDB" }),
    );
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("open_external_url", {
        url: steamGridUrl,
      }),
    );
    expect(open).not.toHaveBeenCalled();
  });
});
