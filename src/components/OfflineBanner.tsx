import { Button } from "@/components/tailwind/button";
import { useOnlineStatus } from "@/context/OfflineContext";

/**
 * Offline notice for the desktop Library. The background poller recovers on its
 * own, but the user gets an immediate way to re-check instead of waiting for
 * the next 15-second tick.
 */
export function OfflineBanner() {
  const { isChecking, checkNow } = useOnlineStatus();

  return (
    <div className="surface-panel-soft rounded-3xl p-8 text-sm text-gv-muted text-center">
      <p className="font-semibold text-gv-text mb-2">Offline Mode</p>
      <p>Server games are unavailable while offline.</p>
      <p className="mt-1">Installed games remain fully playable above.</p>
      <Button
        outline
        className="mt-4"
        onClick={checkNow}
        disabled={isChecking}
        data-analytics-id="library.offlineRetry"
      >
        {isChecking ? "Checking connection…" : "Retry connection"}
      </Button>
    </div>
  );
}
