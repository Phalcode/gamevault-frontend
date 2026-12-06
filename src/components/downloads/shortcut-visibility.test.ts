import { describe, expect, it } from "vitest";
import { canShowShortcutToggle } from "./shortcut-visibility";

function state(patch: Record<string, unknown> = {}) {
  return {
    status: "completed",
    extractionStatus: "completed",
    installationStatus: "idle",
    sourceFilesDeleted: false,
    ...patch,
  } as Parameters<typeof canShowShortcutToggle>[0];
}

describe("canShowShortcutToggle", () => {
  it("is hidden before the download is completed", () => {
    expect(canShowShortcutToggle(state({ status: "downloading" }), true)).toBe(
      false,
    );
    expect(canShowShortcutToggle(state({ status: "paused" }), true)).toBe(
      false,
    );
    expect(canShowShortcutToggle(state({ status: "error" }), true)).toBe(false);
  });

  it("is hidden until extraction completes", () => {
    for (const extractionStatus of [
      "idle",
      "extracting",
      "error",
      "needs-password",
      undefined,
    ]) {
      expect(canShowShortcutToggle(state({ extractionStatus }), true)).toBe(
        false,
      );
    }
  });

  it("is shown after extraction and before installation", () => {
    expect(canShowShortcutToggle(state(), true)).toBe(true);
    expect(
      canShowShortcutToggle(state({ installationStatus: "error" }), true),
    ).toBe(true);
  });

  it("is hidden while installing, after installation, and on web", () => {
    for (const installationStatus of ["copying", "launching", "running"]) {
      expect(canShowShortcutToggle(state({ installationStatus }), true)).toBe(
        false,
      );
    }
    expect(
      canShowShortcutToggle(state({ installationStatus: "completed" }), true),
    ).toBe(false);
    expect(canShowShortcutToggle(state(), false)).toBe(false);
  });

  it("is hidden when the source files are gone", () => {
    expect(
      canShowShortcutToggle(state({ sourceFilesDeleted: true }), true),
    ).toBe(false);
  });
});
