// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  computeSpeedBps,
  estimateSecondsRemaining,
  formatBytes,
  formatKBps,
  formatLimit,
  formatSpeed,
  formatTimeRemaining,
  getSkipAutoResumeIds,
  setSkipAutoResume,
} from "./downloadFormat";

beforeEach(() => {
  localStorage.clear();
  // Deterministic locale for number formatting.
  Object.defineProperty(navigator, "language", {
    value: "en-US",
    configurable: true,
  });
});

describe("skip auto-resume bookkeeping", () => {
  it("starts empty and persists added ids", () => {
    expect(getSkipAutoResumeIds().size).toBe(0);
    setSkipAutoResume(7, true);
    setSkipAutoResume(9, true);
    expect([...getSkipAutoResumeIds()].sort()).toEqual([7, 9]);
  });

  it("removes an id and ignores invalid ids", () => {
    setSkipAutoResume(7, true);
    setSkipAutoResume(7, false);
    expect(getSkipAutoResumeIds().has(7)).toBe(false);
    // <= 0 ids are ignored.
    setSkipAutoResume(0, true);
    setSkipAutoResume(-3, true);
    expect(getSkipAutoResumeIds().size).toBe(0);
  });

  it("recovers from corrupt storage", () => {
    localStorage.setItem("skip_auto_resume_downloads", "{not json");
    expect(getSkipAutoResumeIds().size).toBe(0);
  });
});

describe("computeSpeedBps", () => {
  it("returns undefined when there are no samples", () => {
    expect(computeSpeedBps([], 300, 2000)).toBeUndefined();
  });

  it("returns undefined when the window has not elapsed", () => {
    expect(
      computeSpeedBps([{ t: 2000, bytes: 100 }], 300, 2000),
    ).toBeUndefined();
  });

  it("computes bytes-per-second over the sample window", () => {
    const samples = [
      { t: 1000, bytes: 100 },
      { t: 2000, bytes: 200 },
    ];
    expect(computeSpeedBps(samples, 300, 2000)).toBe(200);
  });
});

describe("estimateSecondsRemaining", () => {
  it("estimates from the remaining bytes and current speed", () => {
    expect(
      estimateSecondsRemaining({
        status: "downloading",
        total: 1_000,
        received: 400,
        speedBps: 100,
      }),
    ).toBe(6);
  });

  it("returns null without enough information", () => {
    const base = {
      status: "downloading",
      total: 1_000,
      received: 400,
      speedBps: 100,
    };
    expect(estimateSecondsRemaining({ ...base, status: "paused" })).toBeNull();
    expect(estimateSecondsRemaining({ ...base, total: null })).toBeNull();
    expect(estimateSecondsRemaining({ ...base, total: 0 })).toBeNull();
    expect(estimateSecondsRemaining({ ...base, speedBps: 0 })).toBeNull();
    expect(
      estimateSecondsRemaining({ ...base, speedBps: undefined }),
    ).toBeNull();
    expect(estimateSecondsRemaining({ ...base, received: 1_000 })).toBeNull();
    expect(estimateSecondsRemaining({ ...base, received: 1_200 })).toBeNull();
  });
});

describe("formatTimeRemaining", () => {
  it("formats seconds, minutes, hours and days compactly", () => {
    expect(formatTimeRemaining(0)).toBe("0s");
    expect(formatTimeRemaining(45)).toBe("45s");
    expect(formatTimeRemaining(60)).toBe("1m");
    expect(formatTimeRemaining(125)).toBe("2m 5s");
    expect(formatTimeRemaining(3_600)).toBe("1h");
    expect(formatTimeRemaining(3_725)).toBe("1h 2m");
    expect(formatTimeRemaining(86_400)).toBe("1d");
    expect(formatTimeRemaining(180_000)).toBe("2d 2h");
  });

  it("returns empty for invalid durations", () => {
    expect(formatTimeRemaining(-1)).toBe("");
    expect(formatTimeRemaining(NaN)).toBe("");
  });
});

describe("formatBytes", () => {
  it("handles zero, negative, and non-finite", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(-5)).toBe("0 B");
    expect(formatBytes(NaN)).toBe("0 B");
  });

  it("keeps bytes for sub-KB values", () => {
    expect(formatBytes(512)).toBe("512 B");
  });

  it("scales to KB/MB/GB", () => {
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1.5 * 1024 * 1024)).toBe("1.5 MB");
  });
});

describe("formatSpeed", () => {
  it("returns empty for missing/invalid values", () => {
    expect(formatSpeed()).toBe("");
    expect(formatSpeed(undefined)).toBe("");
    expect(formatSpeed(NaN)).toBe("");
  });

  it("uses B/s below 1000 and scales beyond", () => {
    expect(formatSpeed(500)).toBe("500 B/s");
    expect(formatSpeed(1500)).toBe("1.5 KB/s");
    expect(formatSpeed(1_500_000)).toBe("1.5 MB/s");
  });
});

describe("formatKBps", () => {
  it("returns 0 KB/s for invalid or non-positive", () => {
    expect(formatKBps()).toBe("0 KB/s");
    expect(formatKBps(NaN)).toBe("0 KB/s");
    expect(formatKBps(0)).toBe("0 KB/s");
  });

  it("formats a positive value", () => {
    expect(formatKBps(1500)).toBe("1.5 KB/s");
  });
});

describe("formatLimit", () => {
  it("returns Unlimited for zero or negative", () => {
    expect(formatLimit(0)).toBe("Unlimited");
    expect(formatLimit(-1)).toBe("Unlimited");
  });

  it("scales to KB/s and MB/s", () => {
    expect(formatLimit(500)).toBe("500 KB/s");
    expect(formatLimit(1500)).toBe("1.5 MB/s");
  });
});
