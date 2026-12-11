// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OfflineBanner } from "./OfflineBanner";

const mocks = vi.hoisted(() => ({
  checkNow: vi.fn(),
  isChecking: false,
}));

vi.mock("@/context/OfflineContext", () => ({
  useOnlineStatus: () => ({
    isChecking: mocks.isChecking,
    checkNow: mocks.checkNow,
  }),
}));

describe("OfflineBanner", () => {
  beforeEach(() => {
    mocks.isChecking = false;
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("explains the offline state and retries the connection on click", () => {
    render(<OfflineBanner />);

    expect(screen.getByText("Offline Mode")).toBeInTheDocument();
    expect(
      screen.getByText("Server games are unavailable while offline."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry connection" }));
    expect(mocks.checkNow).toHaveBeenCalledTimes(1);
  });

  it("disables the retry button while a check is already running", () => {
    mocks.isChecking = true;
    render(<OfflineBanner />);

    const button = screen.getByRole("button", {
      name: "Checking connection…",
    });
    expect(button).toBeDisabled();
  });
});
