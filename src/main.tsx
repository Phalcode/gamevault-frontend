import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import { MotionConfig } from "motion/react";
import { Login } from "./components/Login";
import { Register } from "./components/Register";
import DeepLinkHandler from "./components/DeepLinkHandler";
import InterfaceTranslationBoot from "./components/InterfaceTranslationBoot";
import { PageLoader } from "./components/PageLoader";
import { PrereleaseNotice } from "./components/PrereleaseNotice";
import { ServerVersionNotice } from "./components/ServerVersionNotice";
import {
  AlertDialogProvider,
  GlobalAlertDialogBridge,
} from "./context/AlertDialogContext";
import { AppUpdaterProvider } from "./context/AppUpdaterContext";
import { AuthProvider } from "./context/AuthContext";
import { GameVaultPlusProvider } from "./context/GameVaultPlusContext";
import { DownloadProvider } from "./context/DownloadContext";
import { GamepadProvider } from "./context/GamepadContext";
import { IgnoreListProvider } from "./context/IgnoreListContext";
import { ArchivePasswordsProvider } from "./context/ArchivePasswordsContext";
import { OfflineProvider } from "./context/OfflineContext";
import { UmuProvider } from "./context/UmuContext";
import "./index.css";
import DashboardLayout from "./layouts/DashboardLayout";
import FullscreenLayout from "./layouts/FullscreenLayout";
import ProtectedRoute from "./guards/ProtectedRoute";
import { GamevaultUserRoleEnum } from "./api";

// Route-level code splitting keeps the initial bundle small. Pages that are
// only reached after login (library, game view, settings, downloads, ...) are
// loaded lazily so the first paint is fast.
const Administration = lazy(() => import("./pages/Administration"));
const Community = lazy(() => import("./pages/Community"));
const Library = lazy(() => import("./pages/Library"));
const GameView = lazy(() => import("./pages/GameView"));
const UserProfile = lazy(() => import("./pages/UserProfile"));
const NotFound = lazy(() => import("./pages/NotFound"));
const Settings = lazy(() => import("./pages/Settings"));
const Downloads = lazy(() => import("./pages/Downloads"));
const GameVaultPlus = lazy(() => import("./pages/GameVaultPlus"));
import { applyTheme, getStoredTheme, initializeThemes } from "./utils/theme";
import { applyZoom, getStoredZoom, registerZoomHotkeys } from "./utils/zoom";
import { registerReloadHotkey } from "./utils/reload";
import { registerStreamerModeHotkey } from "./utils/streamerMode";
import { registerExternalLinkHandler, isTauriApp } from "./utils/tauri";
import {
  countBucket,
  initAnalytics,
  registerAnalyticsClicks,
  trackEvent,
} from "./utils/analytics";
import { startMediaCacheMaintenance } from "./utils/mediaCache";
import { startFrontendDiagnostics } from "./utils/frontendDiagnostics";
import { prepareInterfaceTranslation } from "./utils/interfaceTranslation";
import { LaunchLogWindow } from "./pages/LaunchLogWindow";

// The launch log window boots standalone: it renders its own document without
// the app providers, router, analytics or global hotkeys.
const isLaunchLogWindow = window.location.hash === "#launch-log";

/**
 * The native watchdog writes a timestamp before it reloads a frozen webview.
 * Reading and clearing it here reports one `ui_freeze_recovered` event per
 * recovery, which a frozen UI could not send itself.
 */
async function reportWatchdogRecovery(): Promise<void> {
  if (!isTauriApp()) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const recoveredAt = await invoke<number | null>("take_watchdog_recovery");
    if (!recoveredAt) return;
    const minutesAgo = Math.max(
      0,
      Math.round((Date.now() / 1000 - recoveredAt) / 60),
    );
    trackEvent("ui_freeze_recovered", {
      minutes_ago: countBucket(minutesAgo),
    });
  } catch {
    // Older builds without the command, or an unreadable settings file.
  }
}

if (isLaunchLogWindow) {
  createRoot(document.getElementById("root")!).render(<LaunchLogWindow />);
} else {
  // Apply persisted zoom level (native webview zoom in Tauri, CSS zoom on web)
  void applyZoom(getStoredZoom());
  void startMediaCacheMaintenance();

  // Keep `<html lang="en" translate="yes">` as declared in index.html. The UI
  // is English, and pretending to be the system language stops browsers from
  // offering their built-in translation. Dates and numbers are formatted with
  // the runtime locale via `toLocale*`, which does not depend on this
  // attribute.

  (window as any).global = window;

  // Analytics start after the consent is resolved (the desktop app keeps it in
  // the Rust settings so an opt-out survives app updates). Tracking is a no-op
  // until then, so `app_started` is the first event.
  void initAnalytics().then(() => {
    trackEvent("app_started", {
      version: __APP_VERSION__,
      channel: __BUILD_CHANNEL__,
      platform: isTauriApp() ? "desktop" : "web",
      theme: getStoredTheme(),
      zoom: String(getStoredZoom()),
      lang: navigator.language,
      screen: `${window.screen.width}x${window.screen.height}`,
      cores: navigator.hardwareConcurrency ?? 0,
    });
    void reportWatchdogRecovery();
  });
  registerAnalyticsClicks();

  // Ctrl/Cmd + +/-/0 zoom hotkeys (browsers already handle these natively)
  if (isTauriApp()) {
    registerZoomHotkeys();
    // F5 reloads the app in the Tauri webview (packaged builds have no native F5)
    registerReloadHotkey();
    // Ctrl/Cmd+Shift+O toggles OPSEC/streamer mode
    registerStreamerModeHotkey();
    // Open every external link (target=_blank, http(s), mailto, tel) through
    // the native OS opener instead of being swallowed by the webview.
    registerExternalLinkHandler();
    // Feed the native watchdog so a UI freeze leaves a trace in the app log.
    startFrontendDiagnostics();
  }

  const renderApp = () =>
    createRoot(document.getElementById("root")!).render(
      <StrictMode>
        <MotionConfig reducedMotion="user">
          <AuthProvider>
            <OfflineProvider>
              <IgnoreListProvider>
                <ArchivePasswordsProvider>
                  <DownloadProvider>
                    <AlertDialogProvider>
                      <AppUpdaterProvider>
                        <UmuProvider>
                          <GlobalAlertDialogBridge />
                          <PrereleaseNotice />
                          <ServerVersionNotice />
                          <BrowserRouter>
                            <DeepLinkHandler />
                            <InterfaceTranslationBoot />
                            <GamepadProvider>
                              <Suspense fallback={<PageLoader />}>
                                <Routes>
                                  <Route element={<FullscreenLayout />}>
                                    <Route index element={<Login />} />
                                    <Route
                                      path="register"
                                      element={<Register />}
                                    />
                                  </Route>

                                  <Route
                                    element={
                                      <GameVaultPlusProvider>
                                        <DashboardLayout />
                                      </GameVaultPlusProvider>
                                    }
                                  >
                                    <Route
                                      index
                                      path="library"
                                      element={<Library />}
                                    />
                                    <Route
                                      path="library/:id"
                                      element={<GameView />}
                                    />
                                    <Route
                                      path="downloads"
                                      element={<Downloads />}
                                    />
                                    <Route
                                      path="community"
                                      element={<Community />}
                                    />
                                    <Route
                                      path="community/:id"
                                      element={<UserProfile />}
                                    />
                                    <Route
                                      path="settings"
                                      element={<Settings />}
                                    />
                                    <Route
                                      path="gamevault-plus"
                                      element={<GameVaultPlus />}
                                    />
                                    <Route
                                      path="admin"
                                      element={
                                        <ProtectedRoute
                                          guarded
                                          requiredRole={
                                            GamevaultUserRoleEnum._3
                                          }
                                        >
                                          <Administration />
                                        </ProtectedRoute>
                                      }
                                    />
                                  </Route>

                                  <Route path="*" element={<NotFound />} />
                                </Routes>
                              </Suspense>
                            </GamepadProvider>
                          </BrowserRouter>
                        </UmuProvider>
                      </AppUpdaterProvider>
                    </AlertDialogProvider>
                  </DownloadProvider>
                </ArchivePasswordsProvider>
              </IgnoreListProvider>
            </OfflineProvider>
          </AuthProvider>
        </MotionConfig>
      </StrictMode>,
    );

  // Load community themes (native settings on desktop, localStorage on web),
  // apply the effective theme, then warm the translation cache and hide the app
  // before the first paint when interface translation is active.
  void initializeThemes()
    .catch(() => applyTheme(getStoredTheme()))
    .then(() => prepareInterfaceTranslation().catch(() => undefined))
    .then(renderApp);
}
