import clsx from "clsx";
import {
  ArrowPathIcon,
  CreditCardIcon,
  ShoppingCartIcon,
} from "@heroicons/react/24/outline";
import { Button } from "@tw/button";
import { trackEvent } from "@/utils/analytics";
import { formatDate, formatDateTime } from "@/utils/date";
import { plusErrorCopy } from "@/lib/plus/config";
import type { PlusState } from "@/lib/plus/types";
import { PlusSection, SectionHeading } from "./SectionHeading";
import { StatusLine } from "./StatusLine";

function DateRow({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex items-baseline gap-4">
      <dt className="w-32 shrink-0 text-xs text-gv-muted">{label}</dt>
      <dd
        className="text-xs font-medium tabular-nums text-gv-text"
        title={value ? formatDateTime(value) : undefined}
      >
        {value ? formatDate(value) : "—"}
      </dd>
    </div>
  );
}

export function SubscriptionSection({
  state,
  busy,
  onRecheck,
}: {
  state: PlusState;
  busy: "login" | "logout" | "recheck" | null;
  onRecheck: () => Promise<void>;
}) {
  const linked = state.linked;
  const entitled = state.entitled;
  const disabled = busy !== null;
  const staleMessage = state.stale
    ? state.currentPeriodEnd
      ? plusErrorCopy(state.error)
      : "Couldn't check your GameVault+ subscription with Phalcode. Try rechecking."
    : null;

  return (
    <PlusSection>
      <div className="flex items-start justify-between gap-3">
        <SectionHeading
          icon={CreditCardIcon}
          title="Your GameVault+ Subscription"
        />
        {linked && (
          <button
            type="button"
            onClick={() => void onRecheck()}
            disabled={disabled}
            title="Recheck License"
            aria-label="Recheck License"
            className="mt-1 inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-gv-line-strong bg-gv-panel-strong text-gv-muted transition-colors hover:border-gv-accent/50 hover:text-gv-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gv-accent-cool disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ArrowPathIcon
              className={clsx(
                "size-4.5",
                busy === "recheck" && "motion-safe:animate-spin",
              )}
              aria-hidden="true"
            />
          </button>
        )}
      </div>

      <div className="mt-4 space-y-4 pl-0 sm:pl-[3.75rem]">
        {!linked && (
          <StatusLine tone="warning">
            Please link your Phalcode Account or create a new one to use
            GameVault+
          </StatusLine>
        )}

        {linked && !entitled && (
          <div className="space-y-3">
            <StatusLine tone="warning">
              You are not subscribed to GameVault+
            </StatusLine>
            <Button
              href={state.links.checkoutWithPaywall}
              target="_blank"
              rel="noopener noreferrer"
              color="indigo"
              onClick={() => trackEvent("gamevault_plus_subscribe_clicked")}
            >
              <ShoppingCartIcon className="size-4" aria-hidden="true" />
              Subscribe to GameVault+
            </Button>
          </div>
        )}

        {linked && entitled && (
          <div className="space-y-4">
            <StatusLine tone="success" live>
              <span className="font-medium">Awesome!</span> You are subscribed
              to GameVault+
            </StatusLine>
            <dl className="space-y-1.5">
              <DateRow
                label="Subscribed since:"
                value={state.currentPeriodStart}
              />
              <DateRow label="Renewal Date:" value={state.currentPeriodEnd} />
            </dl>
            <Button
              href={state.links.account}
              target="_blank"
              rel="noopener noreferrer"
              outline
              onClick={() =>
                trackEvent("gamevault_plus_manage_billing_clicked")
              }
            >
              <CreditCardIcon className="size-4" aria-hidden="true" />
              Manage Billing
            </Button>
          </div>
        )}

        {staleMessage && (
          <StatusLine tone="warning" live>
            {staleMessage}
          </StatusLine>
        )}
      </div>
    </PlusSection>
  );
}
