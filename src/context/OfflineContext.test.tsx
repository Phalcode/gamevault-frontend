// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OfflineProvider, useOnlineStatus } from "./OfflineContext";

vi.mock("@/utils/tauri", () => ({ isTauriApp: () => true }));
vi.mock("@/utils/analytics", () => ({
  countBucket: (count: number) => count,
  trackEvent: vi.fn(),
}));

describe("OfflineProvider", () => {
  beforeEach(() => {
    localStorage.setItem("app_server_url", "https://gamevault.test");
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("restores online state and notifies listeners once after a successful poll", async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Network unavailable"))
      .mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetch);

    const { result } = renderHook(useOnlineStatus, {
      wrapper: OfflineProvider,
    });
    const onReconnect = vi.fn();
    result.current.onReconnect(onReconnect);
    await act(async () => {});
    expect(result.current.isOnline).toBe(false);
    expect(fetch).toHaveBeenCalledWith(
      "https://gamevault.test/api/status",
      expect.objectContaining({ cache: "no-store" }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(result.current.isOnline).toBe(true);
    expect(onReconnect).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it("stays offline until the status endpoint returns a successful HTTP response", async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Network unavailable"))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 502 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetch);

    const { result } = renderHook(useOnlineStatus, {
      wrapper: OfflineProvider,
    });
    const onReconnect = vi.fn();
    result.current.onReconnect(onReconnect);
    await act(async () => {});
    expect(result.current.isOnline).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(result.current.isOnline).toBe(false);
    expect(result.current.lastOnlineAt).toBeNull();

    await act(async () => {
      result.current.checkNow();
    });
    expect(result.current.isOnline).toBe(false);
    expect(result.current.lastOnlineAt).toBeNull();
    expect(onReconnect).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(result.current.isOnline).toBe(true);
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it("ignores in-flight status responses when forced offline is enabled", async () => {
    const pending: Array<(response: Response) => void> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            pending.push(resolve);
          }),
      ),
    );
    const { result } = renderHook(useOnlineStatus, {
      wrapper: OfflineProvider,
    });
    const onReconnect = vi.fn();
    result.current.onReconnect(onReconnect);

    act(() => result.current.checkNow());
    expect(pending).toHaveLength(2);
    act(() => result.current.setForceOffline(true));
    expect(result.current.isOnline).toBe(false);

    await act(async () => {
      for (const resolve of pending.splice(0)) {
        resolve(new Response(null, { status: 200 }));
      }
    });
    expect(result.current.isOnline).toBe(false);
    expect(result.current.lastOnlineAt).toBeNull();
    expect(onReconnect).not.toHaveBeenCalled();

    act(() => result.current.setForceOffline(false));
    expect(pending).toHaveLength(1);
    await act(async () => {
      pending.shift()!(new Response(null, { status: 200 }));
    });
    expect(result.current.isOnline).toBe(true);
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });
});
