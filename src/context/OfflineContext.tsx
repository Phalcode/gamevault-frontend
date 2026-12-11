import {
  createContext,
  useContext,
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
  type ReactNode,
} from "react";
import { isTauriApp } from "@/utils/tauri";
import { countBucket, trackEvent } from "@/utils/analytics";

// ── Types ────────────────────────────────────────────────────────────────────

interface OfflineContextValue {
  /** Whether the server is currently reachable */
  isOnline: boolean;
  /** Whether a status check is in-flight */
  isChecking: boolean;
  /** Timestamp (ms) of last successful status check */
  lastOnlineAt: number | null;
  /** Force an immediate status check */
  checkNow: () => void;
  /** Registered callbacks invoked when transitioning offline → online */
  onReconnect: (cb: () => void) => () => void;
  /** Dev-only: simulate a network outage (forces offline state on/off) */
  forceOffline: boolean;
  setForceOffline: (enabled: boolean) => void;
}

const OfflineCtx = createContext<OfflineContextValue>({
  isOnline: true,
  isChecking: false,
  lastOnlineAt: null,
  checkNow: () => {},
  onReconnect: () => () => {},
  forceOffline: false,
  setForceOffline: () => {},
});

async function checkServerReachability(serverUrl: string) {
  // The status probe must always hit the network. WebView2 can hold a broken
  // disk-cache entry for this exact URL, which failed every request until the
  // cache was wiped manually (#101). Status responses are telemetry, never
  // worth serving from cache.
  const response = await fetch(`${serverUrl}/api/status`, {
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`GameVault status request failed: HTTP ${response.status}`);
  }
}

// ── Provider ─────────────────────────────────────────────────────────────────

export function OfflineProvider({ children }: { children: ReactNode }) {
  const isTauri = isTauriApp();
  const [isOnline, setIsOnline] = useState(true);
  const [isChecking, setIsChecking] = useState(false);
  const [lastOnlineAt, setLastOnlineAt] = useState<number | null>(null);
  const [serverUrl, setServerUrl] = useState<string | null>(null);
  const [forceOffline, setForceOfflineState] = useState<boolean>(() => {
    try {
      return localStorage.getItem("gv_force_offline") === "1";
    } catch {
      return false;
    }
  });

  // Invalidate in-flight checks as soon as forced offline is enabled.
  const offlineGenerationRef = useRef(0);
  const setForceOffline = useCallback((enabled: boolean) => {
    if (enabled) offlineGenerationRef.current += 1;
    try {
      if (enabled) {
        localStorage.setItem("gv_force_offline", "1");
      } else {
        localStorage.removeItem("gv_force_offline");
      }
    } catch {
      // localStorage unavailable
    }
    setForceOfflineState(enabled);
    // When restoring connectivity in web mode there is no poller to
    // re-check, so optimistically assume we are back online.
    if (!enabled && !isTauriApp()) {
      setIsOnline(true);
    }
  }, []);

  const reconnectCallbacksRef = useRef<Set<() => void>>(new Set());
  const wasOfflineRef = useRef(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isOnlineRef = useRef(true);
  const offlineSinceRef = useRef<number | null>(null);

  // Keep ref in sync with state so polling closure always sees latest
  isOnlineRef.current = isOnline;

  // Force offline state while the outage simulation is active
  useEffect(() => {
    if (forceOffline) {
      setIsOnline(false);
    }
  }, [forceOffline]);

  // Read server URL from localStorage (same key as AuthContext)
  useEffect(() => {
    if (!isTauri) return;
    const stored = localStorage.getItem("app_server_url");
    if (stored) setServerUrl(stored);
  }, [isTauri]);

  // Background poller
  useEffect(() => {
    if (!isTauri || !serverUrl) return;

    let active = true;
    const checkStatus = async () => {
      if (forceOffline) {
        setIsOnline(false);
        return;
      }
      const generation = offlineGenerationRef.current;
      try {
        await checkServerReachability(serverUrl);
        if (!active || generation !== offlineGenerationRef.current) return;
        if (!isOnlineRef.current) {
          // Transition: offline → online
          console.log(
            "[offline] transition: OFFLINE → ONLINE, firing reconnect callbacks",
          );
          wasOfflineRef.current = true;
          setIsOnline(true);
        }
        // Only refresh the timestamp once a minute. Writing it on every 15 s
        // poll forces a new context value (and a re-render of every consumer)
        // four times a minute for no benefit, since the value is informational.
        setLastOnlineAt((previous) =>
          previous !== null && Date.now() - previous < 60_000
            ? previous
            : Date.now(),
        );
      } catch {
        if (!active || generation !== offlineGenerationRef.current) return;
        // No successful status response — server unavailable
        if (isOnlineRef.current) {
          console.log("[offline] transition: ONLINE → OFFLINE");
          offlineSinceRef.current = Date.now();
          trackEvent("offline_mode_entered", {
            reason: "status_unreachable",
          });
        }
        setIsOnline(false);
      }
    };

    // Initial check
    checkStatus();

    // Poll every 15 seconds
    intervalRef.current = setInterval(checkStatus, 15_000);

    return () => {
      active = false;
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [isTauri, serverUrl, forceOffline]);

  // Fire reconnect callbacks when transitioning offline → online
  useEffect(() => {
    if (isOnline && wasOfflineRef.current) {
      console.log(
        "[offline] reconnect effect firing, callbacks:",
        reconnectCallbacksRef.current.size,
      );
      const offlineMinutes = offlineSinceRef.current
        ? Math.round((Date.now() - offlineSinceRef.current) / 60_000)
        : 0;
      offlineSinceRef.current = null;
      trackEvent("network_reconnected", {
        offlineMinutes: countBucket(offlineMinutes),
      });
      wasOfflineRef.current = false;
      reconnectCallbacksRef.current.forEach((cb) => {
        try {
          cb();
        } catch {
          // ignore callback errors
        }
      });
    }
  }, [isOnline]);

  const checkNow = useCallback(() => {
    if (!serverUrl || forceOffline) return;
    const generation = offlineGenerationRef.current;
    setIsChecking(true);
    checkServerReachability(serverUrl)
      .then(() => {
        if (generation !== offlineGenerationRef.current) return;
        setIsOnline(true);
        setLastOnlineAt(Date.now());
      })
      .catch(() => {
        if (generation !== offlineGenerationRef.current) return;
        setIsOnline(false);
      })
      .finally(() => setIsChecking(false));
  }, [serverUrl, forceOffline]);

  const onReconnect = useCallback((cb: () => void) => {
    reconnectCallbacksRef.current.add(cb);
    return () => {
      reconnectCallbacksRef.current.delete(cb);
    };
  }, []);

  // Stable value identity: without this, every provider render handed consumers
  // a brand-new object and re-rendered the whole tree.
  const value = useMemo<OfflineContextValue>(
    () => ({
      isOnline,
      isChecking,
      lastOnlineAt,
      checkNow,
      onReconnect,
      forceOffline,
      setForceOffline,
    }),
    [
      isOnline,
      isChecking,
      lastOnlineAt,
      checkNow,
      onReconnect,
      forceOffline,
      setForceOffline,
    ],
  );

  return <OfflineCtx.Provider value={value}>{children}</OfflineCtx.Provider>;
}

// ── Hook ─────────────────────────────────────────────────────────────────────

export function useOnlineStatus() {
  return useContext(OfflineCtx);
}
