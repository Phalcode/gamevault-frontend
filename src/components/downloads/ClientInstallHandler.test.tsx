// @vitest-environment jsdom
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ClientInstallHandler } from "./ClientInstallHandler";
import {
  clearClientInstallQueueForTests,
  enqueueClientInstall,
} from "@/utils/clientInstall";

const mocks = vi.hoisted(() => ({
  auth: { access_token: "token" },
  authFetch: vi.fn(),
  downloads: {} as Record<number, unknown>,
  startDownload: vi.fn(),
  showAlert: vi.fn(async (): Promise<boolean> => true),
  isOnline: true,
  serverUuid: "server-uuid",
  findInstalledGameById: vi.fn(async (): Promise<unknown> => null),
  getRootPaths: vi.fn(),
}));

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    auth: mocks.auth,
    authFetch: mocks.authFetch,
    serverUrl: "https://server.test",
  }),
}));

vi.mock("@/context/DownloadContext", () => ({
  useDownloads: () => ({
    downloads: mocks.downloads,
    startDownload: mocks.startDownload,
  }),
}));

vi.mock("@/context/AlertDialogContext", () => ({
  useAlertDialog: () => ({ showAlert: mocks.showAlert }),
}));

vi.mock("@/context/OfflineContext", () => ({
  useOnlineStatus: () => ({ isOnline: mocks.isOnline }),
}));

vi.mock("@/hooks/useServerStatus", () => ({
  useServerStatus: () => ({
    info: { server_uuid: mocks.serverUuid },
    loading: false,
    error: null,
    refresh: vi.fn(),
  }),
}));

vi.mock("@/utils/installedGames", () => ({
  findInstalledGameById: mocks.findInstalledGameById,
}));

vi.mock("@/utils/rootPaths", () => ({
  getRootPaths: mocks.getRootPaths,
}));

vi.mock("@/utils/tauri", () => ({
  isTauriApp: () => true,
}));

function LocationProbe() {
  const location = useLocation();
  return (
    <span data-testid="path">
      {location.pathname}
      {location.search}
    </span>
  );
}

function renderHandler() {
  return render(
    <MemoryRouter initialEntries={["/downloads"]}>
      <ClientInstallHandler />
      <LocationProbe />
    </MemoryRouter>,
  );
}

function gameResponse(versions: unknown[] = []) {
  return new Response(
    JSON.stringify({
      id: 7,
      title: "Test Game",
      type: "WINDOWS_PORTABLE",
      metadata: {},
      versions,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

const VERSION = {
  id: 9,
  version: "v1.0",
  file_path: "games/test-game.zip",
  type: "WINDOWS_PORTABLE",
};

const ROOT = { id: "root-1", path: "C:\\Games", label: "" };

beforeEach(() => {
  clearClientInstallQueueForTests();
  mocks.authFetch.mockReset();
  mocks.authFetch.mockResolvedValue(gameResponse([VERSION]));
  mocks.downloads = {};
  mocks.startDownload.mockClear();
  mocks.showAlert.mockClear();
  mocks.isOnline = true;
  mocks.findInstalledGameById.mockReset();
  mocks.findInstalledGameById.mockResolvedValue(null);
  mocks.getRootPaths.mockReset();
  mocks.getRootPaths.mockReturnValue([ROOT]);
});

describe("ClientInstallHandler", () => {
  it("starts a queued install on the requested version", async () => {
    renderHandler();
    act(() => enqueueClientInstall({ gameId: 7, versionId: 9 }));

    await waitFor(() =>
      expect(mocks.startDownload).toHaveBeenCalledWith(
        expect.objectContaining({
          gameId: 7,
          versionId: 9,
          gameTitle: "Test Game",
          filename: "test-game.zip",
          downloadRootPath: "C:\\Games",
        }),
      ),
    );
  });

  it("waits for the root selection dialog when several roots exist", async () => {
    mocks.getRootPaths.mockReturnValue([
      ROOT,
      { id: "root-2", path: "D:\\Games", label: "Second" },
    ]);
    renderHandler();
    act(() => enqueueClientInstall({ gameId: 7, versionId: null }));

    expect(await screen.findByText("Select Download Location")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Second/ }));

    await waitFor(() =>
      expect(mocks.startDownload).toHaveBeenCalledWith(
        expect.objectContaining({ downloadRootPath: "D:\\Games" }),
      ),
    );
  });

  it("does not start when the root dialog is cancelled", async () => {
    mocks.getRootPaths.mockReturnValue([
      ROOT,
      { id: "root-2", path: "D:\\Games", label: "Second" },
    ]);
    renderHandler();
    act(() => enqueueClientInstall({ gameId: 7, versionId: null }));

    expect(await screen.findByText("Select Download Location")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(screen.queryByText("Select Download Location")).toBeNull(),
    );
    expect(mocks.startDownload).not.toHaveBeenCalled();
  });

  it("shows the settings alert when no root is configured", async () => {
    mocks.getRootPaths.mockReturnValue([]);
    renderHandler();
    act(() => enqueueClientInstall({ gameId: 7, versionId: null }));

    await waitFor(() =>
      expect(mocks.showAlert).toHaveBeenCalledWith(
        expect.objectContaining({ title: "No download location configured" }),
      ),
    );
    expect(mocks.startDownload).not.toHaveBeenCalled();
    expect(screen.getByTestId("path").textContent).toBe(
      "/settings?section=downloads",
    );
  });

  it("does nothing when a download card already exists", async () => {
    mocks.downloads = { 7: { gameId: 7 } };
    renderHandler();
    act(() => enqueueClientInstall({ gameId: 7, versionId: null }));

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.authFetch).not.toHaveBeenCalled();
    expect(mocks.startDownload).not.toHaveBeenCalled();
  });

  it("does nothing when the game is already installed", async () => {
    mocks.findInstalledGameById.mockResolvedValue({ gameId: 7 });
    renderHandler();
    act(() => enqueueClientInstall({ gameId: 7, versionId: null }));

    await waitFor(() => expect(mocks.findInstalledGameById).toHaveBeenCalled());
    expect(mocks.authFetch).not.toHaveBeenCalled();
    expect(mocks.startDownload).not.toHaveBeenCalled();
  });

  it("reports an offline state without starting", async () => {
    mocks.isOnline = false;
    renderHandler();
    act(() => enqueueClientInstall({ gameId: 7, versionId: null }));

    await waitFor(() =>
      expect(mocks.showAlert).toHaveBeenCalledWith(
        expect.objectContaining({ title: "You are offline" }),
      ),
    );
    expect(mocks.startDownload).not.toHaveBeenCalled();
  });

  it("reports a failed game request without starting", async () => {
    mocks.authFetch.mockResolvedValue(new Response("nope", { status: 500 }));
    renderHandler();
    act(() => enqueueClientInstall({ gameId: 7, versionId: null }));

    await waitFor(() =>
      expect(mocks.showAlert).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Couldn't start the download" }),
      ),
    );
    expect(mocks.startDownload).not.toHaveBeenCalled();
  });

  it("reports a game without versions without starting", async () => {
    mocks.authFetch.mockResolvedValue(gameResponse([]));
    renderHandler();
    act(() => enqueueClientInstall({ gameId: 7, versionId: null }));

    await waitFor(() =>
      expect(mocks.showAlert).toHaveBeenCalledWith(
        expect.objectContaining({ title: "No downloadable version found" }),
      ),
    );
    expect(mocks.startDownload).not.toHaveBeenCalled();
  });
});
