import {
  ArrowPathIcon,
  SignalSlashIcon,
  WrenchScrewdriverIcon,
} from "@heroicons/react/24/outline";
import { Button } from "@tw/button";
import { PlusSection } from "./SectionHeading";
import { StatusLine } from "./StatusLine";

const REASONS: Record<
  string,
  { title: string; description: string; icon: typeof WrenchScrewdriverIcon }
> = {
  not_configured: {
    title: "GameVault+ isn't set up on this server yet",
    description:
      "The web app needs the GameVault+ service, which the server operator configures. Your library keeps working normally.",
    icon: WrenchScrewdriverIcon,
  },
  unsupported_deployment: {
    title: "GameVault+ isn't available on this deployment",
    description:
      "This web deployment does not include the GameVault+ service. Ask the server operator to enable it.",
    icon: WrenchScrewdriverIcon,
  },
  desktop: {
    title: "GameVault+ sign-in is available in the web app",
    description:
      "The desktop app keeps its native GameVault+ entry. Open this page in a browser to link your Phalcode account there.",
    icon: SignalSlashIcon,
  },
  unreachable: {
    title: "Couldn't reach the GameVault+ service",
    description:
      "The service may be restarting or the connection is offline. Try again in a moment.",
    icon: SignalSlashIcon,
  },
};

export function AvailabilityNotice({
  reason,
  learnMoreUrl,
  onRetry,
  busy = false,
}: {
  reason: string | null;
  learnMoreUrl: string;
  onRetry?: () => void;
  busy?: boolean;
}) {
  const meta =
    REASONS[reason ?? "unsupported_deployment"] ??
    REASONS.unsupported_deployment;
  const Icon = meta.icon;

  return (
    <PlusSection>
      <div className="surface-panel-soft flex flex-col gap-4 rounded-2xl p-5 sm:flex-row sm:items-start">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gv-warning/15 text-gv-warning ring-1 ring-gv-line">
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-gv-text">{meta.title}</h2>
          <StatusLine tone="info" className="mt-1">
            {meta.description}
          </StatusLine>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {onRetry && reason !== "desktop" && (
              <Button type="button" outline onClick={onRetry} disabled={busy}>
                <ArrowPathIcon className="size-4" aria-hidden="true" />
                Try again
              </Button>
            )}
            <Button
              href={learnMoreUrl}
              target="_blank"
              rel="noopener noreferrer"
              plain
            >
              Learn about GameVault+
            </Button>
          </div>
        </div>
      </div>
    </PlusSection>
  );
}
