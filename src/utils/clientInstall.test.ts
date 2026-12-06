import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearClientInstallQueueForTests,
  enqueueClientInstall,
  subscribeClientInstall,
  takeClientInstallRequest,
} from "./clientInstall";

beforeEach(() => {
  clearClientInstallQueueForTests();
});

describe("client install queue", () => {
  it("keeps requests in order and deduplicates identical ones", () => {
    enqueueClientInstall({ gameId: 7, versionId: 9 });
    enqueueClientInstall({ gameId: 8, versionId: null });
    enqueueClientInstall({ gameId: 7, versionId: 9 });

    expect(takeClientInstallRequest()).toEqual({ gameId: 7, versionId: 9 });
    expect(takeClientInstallRequest()).toEqual({ gameId: 8, versionId: null });
    expect(takeClientInstallRequest()).toBeNull();
  });

  it("ignores invalid ids", () => {
    enqueueClientInstall({ gameId: 0, versionId: null });
    enqueueClientInstall({ gameId: -1, versionId: null });
    enqueueClientInstall({ gameId: 1.5, versionId: null });
    enqueueClientInstall({ gameId: 7, versionId: 0 });
    expect(takeClientInstallRequest()).toBeNull();
  });

  it("notifies subscribers when a request is added", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeClientInstall(listener);
    enqueueClientInstall({ gameId: 7, versionId: 9 });
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    enqueueClientInstall({ gameId: 8, versionId: null });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
