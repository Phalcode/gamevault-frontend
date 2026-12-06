import {
  BoltIcon,
  ChatBubbleLeftRightIcon,
  CloudArrowUpIcon,
  PaintBrushIcon,
  PuzzlePieceIcon,
  RocketLaunchIcon,
} from "@heroicons/react/24/outline";
import { Badge } from "@tw/badge";
import { isTauriApp } from "@/utils/tauri";
import { PLUS_FEATURES, type PlusFeatureId } from "@/lib/plus/features";
import { DiscordPresenceControl } from "./DiscordPresenceControl";
import { SteamShortcutsControl } from "./SteamShortcutsControl";
import { PlusSection, SectionHeading } from "./SectionHeading";
import { StatusLine } from "./StatusLine";

const FEATURE_ICONS: Record<PlusFeatureId, typeof BoltIcon> = {
  steam: BoltIcon,
  discord: ChatBubbleLeftRightIcon,
  cloudSaves: CloudArrowUpIcon,
  playnite: PuzzlePieceIcon,
  themes: PaintBrushIcon,
};

export function FeatureList({ enabled }: { enabled: boolean }) {
  const isTauri = isTauriApp();

  return (
    <PlusSection>
      <SectionHeading icon={RocketLaunchIcon} title="Features">
        <p className="mt-1 max-w-2xl text-sm leading-6 text-gv-muted">
          GameVault+ integrates with the tools you already use. The Steam and
          Discord syncs are switched on or off right here in the desktop app;
          the other integrations are configured there as well.
        </p>
      </SectionHeading>

      {!enabled && (
        <StatusLine tone="info" className="mt-3 sm:pl-[3.75rem]">
          These features unlock with an active GameVault+ subscription.
        </StatusLine>
      )}

      <ul
        aria-disabled={!enabled}
        className={enabled ? "mt-4 space-y-6" : "mt-4 space-y-6 opacity-60"}
      >
        {PLUS_FEATURES.map((feature) => {
          const Icon = FEATURE_ICONS[feature.id];
          return (
            <li key={feature.id} className="flex gap-3 sm:gap-4">
              <span
                className="mt-0.5 w-0.5 shrink-0 self-stretch rounded-full bg-gv-accent"
                aria-hidden="true"
              />
              <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-gv-panel-soft text-gv-accent ring-1 ring-gv-line">
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  {feature.docsUrl ? (
                    <a
                      href={feature.docsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm font-semibold text-gv-text hover:text-gv-accent"
                    >
                      {feature.title}
                    </a>
                  ) : (
                    <h3 className="text-sm font-semibold text-gv-text">
                      {feature.title}
                    </h3>
                  )}
                  <Badge color="zinc">
                    {feature.platforms === "desktop-and-web"
                      ? "Desktop and Web UI"
                      : "Desktop app only"}
                  </Badge>
                </div>
                <p className="mt-1 text-sm leading-6 text-gv-muted">
                  {feature.description}
                </p>
                {feature.note && (
                  <p className="mt-1 text-xs italic text-gv-muted">
                    {feature.note}
                  </p>
                )}
                {feature.desktopControl &&
                  !(
                    (feature.id === "discord" || feature.id === "steam") &&
                    isTauri
                  ) && (
                    <p className="mt-1.5 text-xs text-gv-muted">
                      {feature.desktopControl}
                    </p>
                  )}
                {feature.id === "discord" && (
                  <DiscordPresenceControl entitled={enabled} />
                )}
                {feature.id === "steam" && (
                  <SteamShortcutsControl entitled={enabled} />
                )}
                {feature.links && (
                  <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
                    {feature.links.map((link) => (
                      <a
                        key={link.href}
                        href={link.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-medium text-gv-accent hover:underline"
                      >
                        {link.label}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </PlusSection>
  );
}
