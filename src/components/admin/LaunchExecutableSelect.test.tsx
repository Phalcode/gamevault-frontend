// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { LaunchExecutableSelect } from "./LaunchExecutableSelect";

const showAlert = vi.hoisted(() => vi.fn(async () => false));

vi.mock("@/context/AlertDialogContext", () => ({
  useAlertDialog: () => ({ showAlert }),
}));

const path = "Files\\My Game\\Game.exe";

function Fixture() {
  const [value, setValue] = useState("");
  return (
    <LaunchExecutableSelect
      executables={[path]}
      value={value}
      onChange={setValue}
    />
  );
}

describe("LaunchExecutableSelect", () => {
  it("copies the selected executable path verbatim", async () => {
    const user = userEvent.setup();
    render(<Fixture />);

    const copy = screen.getByRole("button", {
      name: "Copy launch executable path",
    });
    expect(copy).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Launch executable" }));
    await user.click(screen.getByRole("option", { name: path }));
    await user.click(copy);

    expect(await navigator.clipboard.readText()).toBe(path);
    expect(showAlert).toHaveBeenCalledWith({ title: "Path copied" });
  });

  it("shows a manual-copy fallback if clipboard access is denied", async () => {
    const user = userEvent.setup();
    const write = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockRejectedValueOnce(new Error("Clipboard unavailable"));
    try {
      render(
        <LaunchExecutableSelect
          executables={[path]}
          value={path}
          onChange={vi.fn()}
        />,
      );

      await user.click(
        screen.getByRole("button", { name: "Copy launch executable path" }),
      );
      await waitFor(() =>
        expect(showAlert).toHaveBeenCalledWith({
          title: "Could not copy path",
          description: path,
        }),
      );
    } finally {
      write.mockRestore();
    }
  });
});
