import { useEffect, type ReactNode } from "react";
import {
  ExclamationTriangleIcon,
  InformationCircleIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { useGameVaultPlus } from "@/context/GameVaultPlusContext";
import { trackEvent } from "@/utils/analytics";
import { FALLBACK_PLUS_LINKS } from "@/lib/plus/config";
import { AccountSection } from "@/components/plus/AccountSection";
import { FeatureList } from "@/components/plus/FeatureList";
import { SubscriptionSection } from "@/components/plus/SubscriptionSection";

function PlusHeader({ learnMoreUrl }: { learnMoreUrl: string }) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
      <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-[#f4efe3] ring-1 ring-gv-line">
        <img
          src="/logo-plus.svg"
          alt=""
          className="size-10"
          aria-hidden="true"
        />
      </span>
      <div className="max-w-2xl">
        <h1 className="text-2xl font-bold tracking-[-0.03em] text-gv-text">
          GameVault+
        </h1>
        <p className="mt-1.5 text-sm leading-6 text-gv-muted">
          Upgrade to GameVault+ for a premium subscription that enhances your
          GameVault experience beyond the free version and gain access to
          exclusive features and benefits while supporting the developers.{" "}
          <a
            href={learnMoreUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-gv-accent hover:underline"
          >
            Click here to learn more...
          </a>
        </p>
      </div>
    </div>
  );
}

function LoadingSkeleton() {
  return (
    <div className="space-y-6" aria-hidden="true">
      {[0, 1].map((index) => (
        <div
          key={index}
          className="surface-panel-soft space-y-3 rounded-2xl p-5 motion-safe:animate-pulse"
        >
          <div className="h-4 w-40 rounded bg-gv-panel-strong" />
          <div className="h-3 w-64 rounded bg-gv-panel-strong" />
          <div className="h-9 w-36 rounded-xl bg-gv-panel-strong" />
        </div>
      ))}
    </div>
  );
}

function Banner({
  tone,
  children,
  onDismiss,
}: {
  tone: "info" | "danger";
  children: ReactNode;
  onDismiss?: () => void;
}) {
  const info = tone === "info";
  const Icon = info ? InformationCircleIcon : ExclamationTriangleIcon;
  return (
    <div
      role={info ? "status" : "alert"}
      aria-live="polite"
      className={
        info
          ? "flex items-start gap-3 rounded-xl border border-gv-line bg-gv-panel-soft px-4 py-3 text-sm text-gv-text"
          : "flex items-start gap-3 rounded-xl border border-gv-danger/30 bg-gv-danger/10 px-4 py-3 text-sm text-gv-text"
      }
    >
      <Icon
        className={
          info
            ? "mt-0.5 size-4 shrink-0 text-gv-accent-cool"
            : "mt-0.5 size-4 shrink-0 text-gv-danger"
        }
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1">{children}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          className="cursor-pointer rounded-md p-0.5 text-gv-muted transition-colors hover:text-gv-text"
        >
          <XMarkIcon className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export default function GameVaultPlus() {
  const {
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
  } = useGameVaultPlus();

  useEffect(() => {
    trackEvent("gamevault_plus_view");
  }, []);

  // The provider now lives above the dashboard, so the state it holds may be
  // from app start. Refresh it whenever the page is opened, like the previous
  // per-route provider did by mounting.
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const learnMoreUrl = state.links.learnMore || FALLBACK_PLUS_LINKS.learnMore;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 pb-12">
      <PlusHeader learnMoreUrl={learnMoreUrl} />

      {loading ? (
        <LoadingSkeleton />
      ) : (
        <>
          {notice && (
            <Banner tone="info" onDismiss={clearNotice}>
              {notice}
            </Banner>
          )}
          {actionError && <Banner tone="danger">{actionError}</Banner>}

          {/*
            Deliberately do not branch on `state.available`: a server-side
            configuration or an unreachable GameVault+ service must never hide
            this page or act as a feature switch. Only the Phalcode entitlement
            controls the features.
          */}
          <AccountSection
            state={state}
            busy={busy}
            popupBlocked={popupBlocked}
            onLogin={login}
            onLogout={logout}
            onContinueInWindow={startInThisWindow}
          />

          <SubscriptionSection state={state} busy={busy} onRecheck={recheck} />

          <FeatureList enabled={state.entitled} />
        </>
      )}
    </div>
  );
}
