// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import Library from "./Library";

const state = vi.hoisted(() => ({
  desktop: true,
  games: [] as { id: number; title: string }[],
  identifiers: ["current"],
  hasMore: false,
  loadMore: vi.fn(),
}));

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ serverUrl: "https://current.example" }),
}));
vi.mock("@/context/OfflineContext", () => ({
  useOnlineStatus: () => ({ isOnline: true }),
}));
vi.mock("@/context/AlertDialogContext", () => ({
  useAlertDialog: () => ({ showAlert: vi.fn() }),
}));
vi.mock("@/utils/tauri", () => ({ isTauriApp: () => state.desktop }));
vi.mock("@/utils/analytics", () => ({
  trackEvent: vi.fn(),
  countBucket: (n: number) => n,
}));
vi.mock("@/components/MultiSelectFilterDialog", () => ({
  default: () => null,
}));
vi.mock("@/components/GameCard", () => ({
  default: ({ game }: { game: { title: string } }) => (
    <article>{game.title}</article>
  ),
}));
vi.mock("@/hooks/useGames", () => ({
  useGames: () => ({
    games: state.games,
    count: state.games.length,
    hasMore: state.hasMore,
    loadMore: state.loadMore,
    loading: false,
    error: null,
  }),
}));
vi.mock("@/hooks/useInstalledGames", () => {
  const installedGames = [
    {
      gameId: 1,
      gameTitle: "Installed here",
      versionDirectory: "/install-here",
      owners: [
        {
          gameId: 1,
          identifiers: ["current"],
          serverUrl: "https://current.example",
        },
      ],
    },
    {
      gameId: 2,
      gameTitle: "Installed elsewhere",
      versionDirectory: "/install-elsewhere",
      owners: [
        {
          gameId: 2,
          identifiers: ["other"],
          serverUrl: "https://other.example",
        },
      ],
    },
  ];
  return {
    useInstalledGames: () => ({
      installedGames,
      serverIdentifiers: state.identifiers,
      refetch: vi.fn(),
    }),
  };
});

describe("Library desktop hide-installed filter", () => {
  let intersect: IntersectionObserverCallback;
  const observe = vi.fn();

  beforeEach(() => {
    state.desktop = true;
    state.games = [
      { id: 1, title: "Server game installed here" },
      { id: 2, title: "Server game with same ID as another host" },
    ];
    state.identifiers = ["current"];
    state.hasMore = false;
    state.loadMore.mockClear();
    observe.mockClear();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: IntersectionObserverCallback) {
          intersect = cb;
        }
        observe = observe;
        disconnect() {}
      },
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  function renderLibrary() {
    render(
      <MemoryRouter>
        <Library />
      </MemoryRouter>,
    );
  }

  it("is off by default, hides only current-host installations and leaves local installs alone", () => {
    renderLibrary();
    const toggle = screen.getByRole("checkbox", {
      name: "Hide installed games",
    });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText("Server game installed here")).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(
      screen.queryByText("Server game installed here"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Server game with same ID as another host"),
    ).toBeInTheDocument();
    expect(screen.getByText("Installed here")).toBeInTheDocument();
    expect(screen.getByText("Installed elsewhere")).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(screen.getByText("Server game installed here")).toBeInTheDocument();
  });

  it("leaves pagination active when every loaded server game is hidden", () => {
    state.games = [state.games[0]];
    state.hasMore = true;
    renderLibrary();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Hide installed games" }),
    );
    expect(
      screen.queryByText("All matching server games are already installed."),
    ).not.toBeInTheDocument();
    expect(observe).toHaveBeenCalled();
    act(() =>
      intersect(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      ),
    );
    expect(state.loadMore).toHaveBeenCalledOnce();
  });

  it("does not hide games when the current server identity is unknown", () => {
    state.identifiers = [];
    renderLibrary();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Hide installed games" }),
    );
    expect(screen.getByText("Server game installed here")).toBeInTheDocument();
    expect(
      screen.getByText("Server game with same ID as another host"),
    ).toBeInTheDocument();
  });

  it("does not offer the local filter in the web library", () => {
    state.desktop = false;
    renderLibrary();
    expect(
      screen.queryByRole("checkbox", { name: "Hide installed games" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Server game installed here")).toBeInTheDocument();
  });
});
