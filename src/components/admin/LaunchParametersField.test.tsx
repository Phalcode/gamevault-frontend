// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { LaunchParametersField } from "./LaunchParametersField";

vi.mock("@/context/AlertDialogContext", () => ({
  useAlertDialog: () => ({ showAlert: vi.fn() }),
}));

function Fixture({
  initial = "",
  onSetForAllUsers,
  settingForAllUsers = false,
}: {
  initial?: string;
  onSetForAllUsers?: (value: string) => void;
  settingForAllUsers?: boolean;
}) {
  const [value, setValue] = useState(initial);
  return (
    <LaunchParametersField
      value={value}
      onChange={setValue}
      onSetForAllUsers={onSetForAllUsers}
      settingForAllUsers={settingForAllUsers}
    />
  );
}

describe("LaunchParametersField", () => {
  it("edits the launch parameters", async () => {
    const user = userEvent.setup();
    render(<Fixture />);

    const input = screen.getByRole("textbox");
    await user.type(input, "-nolauncher");

    expect(input).toHaveValue("-nolauncher");
  });

  it("does not offer the all-users action without the permission callback", () => {
    render(<Fixture />);

    expect(
      screen.queryByRole("button", {
        name: "Set launch parameters for all users",
      }),
    ).toBeNull();
  });

  it("passes the entered parameters to the all-users action", async () => {
    const user = userEvent.setup();
    const setForAllUsers = vi.fn();
    render(<Fixture initial="-nolauncher" onSetForAllUsers={setForAllUsers} />);

    await user.click(
      screen.getByRole("button", {
        name: "Set launch parameters for all users",
      }),
    );

    expect(setForAllUsers).toHaveBeenCalledWith("-nolauncher");
  });

  it("disables the all-users action without parameters and while it runs", () => {
    const { rerender } = render(<Fixture onSetForAllUsers={vi.fn()} />);
    expect(
      screen.getByRole("button", {
        name: "Set launch parameters for all users",
      }),
    ).toBeDisabled();

    rerender(
      <Fixture
        initial="-nolauncher"
        onSetForAllUsers={vi.fn()}
        settingForAllUsers
      />,
    );
    expect(
      screen.getByRole("button", {
        name: "Set launch parameters for all users",
      }),
    ).toBeDisabled();
  });
});
