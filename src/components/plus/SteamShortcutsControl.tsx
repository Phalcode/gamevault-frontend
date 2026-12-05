import { Switch } from "@tw/switch";
import { useSteamShortcuts } from "@/hooks/useSteamShortcuts";
import type { SteamShortcutsStatus } from "@/lib/steamShortcuts";

function SteamStatusText({ status }: { status: SteamShortcutsStatus | null }) {
  if (!status) return null;

  if (status.error) {
    return (
      <p className="mt-1 text-xs leading-5 text-gv-muted">{status.error}</p>
    );
  }
  if (!status.available) {
    return (
      <p className="mt-1 text-xs leading-5 text-gv-muted">
        Waiting for Steam. Install Steam and sign in once, then the installed
        games appear automatically.
      </p>
    );
  }
  if (status.managed === 0) {
    return (
      <p className="mt-1 text-xs leading-5 text-gv-muted">
        No installed games yet. New installations are added automatically.
      </p>
    );
  }
  return (
    <p className="mt-1 text-xs leading-5 text-gv-muted">
      {status.managed} {status.managed === 1 ? "game" : "games"} synced to
      Steam. Restart Steam to see them.
    </p>
  );
}

/**
 * Steam library sync switch on the GameVault+ tab.
 *
 * Only rendered in the desktop app; the web build cannot reach Steam's local
 * config files. The switch stays disabled until the subscription is active.
 */
export function SteamShortcutsControl({ entitled }: { entitled: boolean }) {
  const { available, loaded, enabled, status, toggle } = useSteamShortcuts();

  if (!available) return null;

  return (
    <div className="mt-3">
      <div className="flex items-center gap-3">
        <Switch
          name="steamShortcuts"
          color="indigo"
          aria-label="Steam library sync"
          checked={enabled}
          disabled={!entitled || !loaded}
          onChange={toggle}
        />
        <span className="text-xs font-medium text-gv-text">Sync</span>
      </div>
      {entitled && enabled ? <SteamStatusText status={status} /> : null}
    </div>
  );
}
