import { Switch } from "@tw/switch";
import { useDiscordPresence } from "@/hooks/useDiscordPresence";
import type { DiscordPresenceStatus } from "@/lib/discordPresence";

function PresenceStatusText({
  status,
}: {
  status: DiscordPresenceStatus | null;
}) {
  if (!status) return null;
  if (status.connected) {
    return (
      <p className="mt-1 text-xs leading-5 text-gv-muted">
        {status.published
          ? `Sharing “${status.published}” with Discord.`
          : "Connected to Discord. Start a game and it shows up on your profile."}
      </p>
    );
  }
  if (!status.lastError) {
    return (
      <p className="mt-1 text-xs leading-5 text-gv-muted">
        Waiting for a running game. GameVault checks Discord as soon as it sees
        one.
      </p>
    );
  }
  return (
    <p className="mt-1 text-xs leading-5 text-gv-muted">
      Discord is not reachable. Make sure the Discord app is running and signed
      in.
    </p>
  );
}

/**
 * Discord Rich Presence switch on the GameVault+ tab.
 *
 * Only rendered in the desktop app; the web build cannot reach Discord's local
 * IPC socket. The switch stays disabled until the subscription is active.
 */
export function DiscordPresenceControl({ entitled }: { entitled: boolean }) {
  const { available, loaded, enabled, status, toggle } = useDiscordPresence();

  if (!available) return null;

  return (
    <div className="mt-3">
      <div className="flex items-center gap-3">
        <Switch
          name="discordPresence"
          color="indigo"
          aria-label="Discord Rich Presence sync"
          checked={enabled}
          disabled={!entitled || !loaded}
          onChange={toggle}
        />
        <span className="text-xs font-medium text-gv-text">Sync</span>
      </div>
      {entitled && enabled ? <PresenceStatusText status={status} /> : null}
    </div>
  );
}
