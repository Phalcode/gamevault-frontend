/**
 * Single source of truth for the GameVault+ tab.
 *
 * The provider talks to the server's GameVault+ BFF. It never stores or reads a
 * token: in the web app the browser sends the HttpOnly session cookie, in the
 * desktop app the native client keeps the session and sends the requests.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useSearchParams } from "react-router";
import { useAlertDialog } from "@/context/AlertDialogContext";
import { useAuth } from "@/context/AuthContext";
import { trackEvent } from "@/utils/analytics";
import { isTauriDesktop } from "@/utils/tauri";
import {
  fetchPlusState,
  logoutPlus,
  PlusApiError,
  PlusNetworkError,
  PlusUnavailableError,
  recheckPlusState,
} from "@/lib/plus/api";
import { openPlusLoginPopup } from "@/lib/plus/authPopup";
import { endPlusSession, loginPlus } from "@/lib/plus/desktop";
import { setDiscordPresenceEntitled } from "@/lib/discordPresence";
import { setSteamShortcutsEntitled } from "@/lib/steamShortcuts";
import {
  publishPlusEntitlement,
  resetPlusEntitlement,
} from "@/utils/plusEntitlement";
import { navigateTo } from "@/lib/plus/navigation";
import {
  UNAVAILABLE_PLUS_STATE,
  isActiveSubscription,
  plusAuthStartUrl,
  plusErrorCopy,
} from "@/lib/plus/config";
import type { PlusBusyAction, PlusState } from "@/lib/plus/types";

interface GameVaultPlusContextValue {
  state: PlusState;
  loading: boolean;
  busy: PlusBusyAction;
  actionError: string | null;
  notice: string | null;
  popupBlocked: boolean;
  refresh: () => Promise<void>;
  login: () => Promise<void>;
  logout: () => Promise<void>;
  recheck: () => Promise<void>;
  startInThisWindow: () => void;
  clearNotice: () => void;
}

const GameVaultPlusContext = createContext<GameVaultPlusContextValue | null>(
  null,
);

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function unreachableState(): PlusState {
  return { ...UNAVAILABLE_PLUS_STATE, unavailableReason: "unreachable" };
}

function noServerState(): PlusState {
  return { ...UNAVAILABLE_PLUS_STATE, unavailableReason: "no_server" };
}

export function GameVaultPlusProvider({ children }: { children: ReactNode }) {
  const { showAlert } = useAlertDialog();
  const { serverUrl } = useAuth();
  const isDesktop = isTauriDesktop();
  // The desktop app reaches the server through its native client, which needs
  // a connected server. The web app always talks to its own origin.
  const desktopReady = !isDesktop || Boolean(serverUrl);
  // Identity of the plus state currently being checked. The entitlement is only
  // "known" after a check for this exact server finished, so neither the
  // no-server start nor the loading transition reports a false "inactive".
  const serverKey = isDesktop ? (serverUrl ?? "") : "web";
  const [checkedKey, setCheckedKey] = useState<string | null>(null);
  const [state, setState] = useState<PlusState>(() =>
    desktopReady ? UNAVAILABLE_PLUS_STATE : noServerState(),
  );
  const [loading, setLoading] = useState(desktopReady);
  // Only a completed check for this exact server makes the entitlement known.
  const entitlementReady =
    serverKey !== "" && checkedKey === serverKey && !loading;
  const [busy, setBusy] = useState<PlusBusyAction>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [popupBlocked, setPopupBlocked] = useState(false);
  const busyRef = useRef<PlusBusyAction>(null);
  const mountedRef = useRef(true);
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(
    async ({
      signal,
      silent = false,
    }: { signal?: AbortSignal; silent?: boolean } = {}) => {
      // The desktop client needs a server to talk to; the page stays in its
      // "connect first" state until the app bootstrapped one.
      if (isDesktop && !serverUrl) return;
      if (!silent) setLoading(true);
      try {
        const next = await fetchPlusState({ signal, serverUrl });
        if (!mountedRef.current || signal?.aborted) return;
        setState(next);
        setActionError(null);
      } catch (error) {
        if (isAbortError(error) || !mountedRef.current) return;
        if (error instanceof PlusUnavailableError) {
          setState({
            ...UNAVAILABLE_PLUS_STATE,
            unavailableReason: "unsupported_deployment",
          });
          return;
        }
        if (error instanceof PlusNetworkError) {
          setState(unreachableState());
          setActionError(
            "Couldn't reach the GameVault+ service. Check your connection and try again.",
          );
          return;
        }
        if (error instanceof PlusApiError) {
          setActionError(
            plusErrorCopy(error.code) ??
              "Couldn't load your GameVault+ subscription.",
          );
          return;
        }
        setActionError("Couldn't load your GameVault+ subscription.");
      } finally {
        if (!silent && mountedRef.current && !signal?.aborted) {
          setLoading(false);
          setCheckedKey(serverKey);
        }
      }
    },
    [isDesktop, serverKey, serverUrl],
  );

  useEffect(() => {
    if (isDesktop && !serverUrl) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    void load({ signal: controller.signal });
    return () => controller.abort();
  }, [isDesktop, serverUrl, load]);

  // Native GameVault+ consumers (Discord presence, Steam library sync) run only
  // while the subscription is active; this is the only place the desktop app
  // learns that. Wait for a completed check for the current server so neither
  // the no-server start nor the loading transition reports a false "inactive".
  useEffect(() => {
    if (!isDesktop || !entitlementReady) return;
    const entitled = isActiveSubscription(state);
    void Promise.all([
      setDiscordPresenceEntitled(entitled),
      setSteamShortcutsEntitled(entitled),
    ]).catch(() => {
      /* the native side keeps its previous gate; nothing to surface here */
    });
  }, [isDesktop, entitlementReady, state]);

  // The client API handler (CLI/URI/pipe install and uninstall) is mounted
  // outside this provider, so the subscription state is published in a small
  // global store instead of threading the provider through the whole app.
  useEffect(() => {
    publishPlusEntitlement({
      known: entitlementReady,
      active: entitlementReady && isActiveSubscription(state),
      checkoutUrl: state.links?.checkoutWithPaywall,
    });
  }, [entitlementReady, state]);

  useEffect(() => () => resetPlusEntitlement(), []);

  useEffect(() => {
    const plus = searchParams.get("plus");
    if (!plus) return;
    if (plus === "connected") {
      setNotice("Connected to Phalcode.");
    } else if (plus === "logged_out") {
      setNotice("Logged out of Phalcode.");
    } else if (plus === "cancelled") {
      setNotice(
        "Sign-in was cancelled. You can try again whenever you're ready.",
      );
    } else {
      setActionError("Sign-in didn't complete. Please try again.");
    }
    const next = new URLSearchParams(searchParams);
    next.delete("plus");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const refresh = useCallback(async () => {
    await load({ silent: true });
  }, [load]);

  const login = useCallback(async () => {
    if (busyRef.current) return;
    if (isDesktop && !serverUrl) {
      setActionError("Connect to your GameVault server before signing in.");
      return;
    }
    busyRef.current = "login";
    setBusy("login");
    setActionError(null);
    setNotice(null);
    setPopupBlocked(false);
    trackEvent("gamevault_plus_login_started");
    try {
      if (isDesktop) {
        const result = await loginPlus(serverUrl);
        if (!mountedRef.current) return;
        if (result.status === "success") {
          trackEvent("gamevault_plus_login_completed");
          setNotice("Connected to Phalcode.");
          await load({ silent: true });
        } else if (result.status === "cancelled") {
          trackEvent("gamevault_plus_login_cancelled");
          setNotice(
            "Sign-in was cancelled. You can try again whenever you're ready.",
          );
        } else if (result.status === "timeout") {
          setActionError("Sign-in timed out. Please try again.");
        } else {
          trackEvent("gamevault_plus_login_failed");
          setActionError("Sign-in didn't complete. Please try again.");
        }
        return;
      }

      const result = await openPlusLoginPopup();
      if (!mountedRef.current) return;
      if (result.status === "success") {
        trackEvent("gamevault_plus_login_completed");
        setNotice("Connected to Phalcode.");
        await load({ silent: true });
      } else if (result.status === "blocked") {
        setPopupBlocked(true);
      } else if (result.status === "cancelled") {
        trackEvent("gamevault_plus_login_cancelled");
        setNotice(
          "Sign-in was cancelled. You can try again whenever you're ready.",
        );
      } else if (result.status === "timeout") {
        setActionError("Sign-in timed out. Please try again.");
      } else {
        trackEvent("gamevault_plus_login_failed");
        setActionError("Sign-in didn't complete. Please try again.");
      }
    } catch {
      if (mountedRef.current) {
        setActionError("Couldn't open the sign-in window. Please try again.");
      }
    } finally {
      busyRef.current = null;
      if (mountedRef.current) setBusy(null);
    }
  }, [isDesktop, load, serverUrl]);

  const logout = useCallback(async () => {
    if (busyRef.current) return;
    const confirmed = await showAlert({
      title: "Log out of Phalcode?",
      description:
        "This signs you out of your Phalcode account and removes GameVault+ access on this server. You can sign in again at any time.",
      affirmativeText: "Log out",
      negativeText: "Cancel",
      tone: "warning",
    });
    if (!confirmed) return;

    busyRef.current = "logout";
    setBusy("logout");
    setActionError(null);
    setNotice(null);
    try {
      const result = await logoutPlus({
        serverUrl: isDesktop ? serverUrl : undefined,
      });
      if (!mountedRef.current) return;
      setState(result.state);
      trackEvent("gamevault_plus_logout");
      if (result.logoutUrl) {
        if (isDesktop) {
          // The Phalcode sign-on lives in the app's own webview profile, so
          // the end-session page is followed there instead of taking over the
          // app window.
          void endPlusSession(serverUrl, result.logoutUrl).catch(() => {
            /* the licence is already removed on this server */
          });
          setNotice("Logged out of Phalcode.");
        } else {
          navigateTo(result.logoutUrl);
        }
        return;
      }
      setActionError(
        "GameVault+ was disconnected, but the Phalcode session could not be ended. Try again.",
      );
    } catch (error) {
      if (!mountedRef.current) return;
      if (error instanceof PlusApiError) {
        if (error.status === 401) await load({ silent: true });
        setActionError(plusErrorCopy(error.code) ?? "Couldn't log out of Phalcode.");
      } else if (error instanceof PlusUnavailableError) {
        setActionError("GameVault+ isn't available on this deployment.");
      } else {
        setActionError("Couldn't log out of Phalcode. Please try again.");
      }
    } finally {
      busyRef.current = null;
      if (mountedRef.current) setBusy(null);
    }
  }, [isDesktop, load, serverUrl, showAlert]);

  const recheck = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = "recheck";
    setBusy("recheck");
    setActionError(null);
    setNotice(null);
    try {
      const next = await recheckPlusState({
        serverUrl: isDesktop ? serverUrl : undefined,
      });
      if (!mountedRef.current) return;
      setState(next);
      if (next.stale) {
        setActionError(
          plusErrorCopy(next.error) ??
            "Couldn't refresh the license. Showing your last known subscription.",
        );
      } else {
        setNotice("License rechecked.");
      }
      trackEvent("gamevault_plus_recheck");
    } catch (error) {
      if (!mountedRef.current) return;
      if (error instanceof PlusApiError) {
        if (error.status === 401) await load({ silent: true });
        setActionError(
          plusErrorCopy(error.code) ?? "Couldn't recheck the license.",
        );
      } else if (error instanceof PlusUnavailableError) {
        setActionError("GameVault+ isn't available on this deployment.");
      } else {
        setActionError("Couldn't recheck the license. Please try again.");
      }
    } finally {
      busyRef.current = null;
      if (mountedRef.current) setBusy(null);
    }
  }, [isDesktop, load, serverUrl]);

  const startInThisWindow = useCallback(() => {
    window.location.assign(plusAuthStartUrl());
  }, []);

  const clearNotice = useCallback(() => setNotice(null), []);

  const value = useMemo<GameVaultPlusContextValue>(
    () => ({
      state,
      loading,
      busy,
      actionError,
      notice,
      popupBlocked,
      refresh,
      login,
      logout,
      recheck,
      startInThisWindow,
      clearNotice,
    }),
    [
      state,
      loading,
      busy,
      actionError,
      notice,
      popupBlocked,
      refresh,
      login,
      logout,
      recheck,
      startInThisWindow,
      clearNotice,
    ],
  );

  return (
    <GameVaultPlusContext.Provider value={value}>
      {children}
    </GameVaultPlusContext.Provider>
  );
}

export function useGameVaultPlus(): GameVaultPlusContextValue {
  const value = useContext(GameVaultPlusContext);
  if (!value) {
    throw new Error(
      "useGameVaultPlus must be used inside GameVaultPlusProvider",
    );
  }
  return value;
}
