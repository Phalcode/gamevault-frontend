import {
  ArrowRightEndOnRectangleIcon,
  ArrowRightStartOnRectangleIcon,
  UserIcon,
} from "@heroicons/react/24/outline";
import { Button } from "@tw/button";
import { trackEvent } from "@/utils/analytics";
import { plusErrorCopy } from "@/lib/plus/config";
import type { PlusState } from "@/lib/plus/types";
import { PlusSection, SectionHeading } from "./SectionHeading";
import { StatusLine } from "./StatusLine";

export function AccountSection({
  state,
  busy,
  popupBlocked,
  onLogin,
  onLogout,
  onContinueInWindow,
}: {
  state: PlusState;
  busy: "login" | "logout" | "recheck" | null;
  popupBlocked: boolean;
  onLogin: () => Promise<void>;
  onLogout: () => Promise<void>;
  onContinueInWindow: () => void;
}) {
  const linked = state.linked;
  const disabled = busy !== null;

  return (
    <PlusSection>
      <SectionHeading icon={UserIcon} title="Account">
        <p className="mt-1 max-w-2xl text-sm leading-6 text-gv-muted">
          Link your Phalcode account to access your GameVault+ subscription, or
          create a new account.
        </p>
      </SectionHeading>

      <div className="mt-4 space-y-3 pl-0 sm:pl-[3.75rem]">
        {linked ? (
          <StatusLine tone="success" live>
            Logged in as{" "}
            <span className="font-medium" translate="no">
              {state.displayName ?? "Phalcode account"}
            </span>
          </StatusLine>
        ) : (
          <StatusLine tone="warning" live>
            You are not logged in
          </StatusLine>
        )}

        {state.error === "session_expired" && (
          <StatusLine tone="warning">
            {plusErrorCopy("session_expired")}
          </StatusLine>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {linked && (
            <Button
              href={state.links.account}
              target="_blank"
              rel="noopener noreferrer"
              outline
              onClick={() =>
                trackEvent("gamevault_plus_account_portal_clicked")
              }
            >
              <UserIcon className="size-4" aria-hidden="true" />
              Manage
            </Button>
          )}
          {linked && state.error === "session_expired" && (
            <Button
              type="button"
              color="indigo"
              onClick={() => void onLogin()}
              disabled={disabled}
            >
              <ArrowRightEndOnRectangleIcon
                className="size-4"
                aria-hidden="true"
              />
              {busy === "login" ? "Waiting for sign-in…" : "Sign in again"}
            </Button>
          )}
          {linked ? (
            <Button
              type="button"
              color="red"
              onClick={() => void onLogout()}
              disabled={disabled}
            >
              <ArrowRightStartOnRectangleIcon
                className="size-4"
                aria-hidden="true"
              />
              {busy === "logout" ? "Disconnecting…" : "Disconnect"}
            </Button>
          ) : (
            <Button
              type="button"
              color="indigo"
              onClick={() => void onLogin()}
              disabled={disabled}
            >
              <ArrowRightEndOnRectangleIcon
                className="size-4"
                aria-hidden="true"
              />
              {busy === "login" ? "Waiting for sign-in…" : "Login or Register"}
            </Button>
          )}
        </div>

        {popupBlocked && (
          <div className="rounded-xl border border-gv-warning/30 bg-gv-warning/10 p-3">
            <StatusLine tone="warning">
              Your browser blocked the sign-in window. Allow pop-ups for this
              site, or continue in this window.
            </StatusLine>
            <Button
              type="button"
              outline
              className="mt-2"
              onClick={onContinueInWindow}
              disabled={disabled}
            >
              Continue in this window
            </Button>
          </div>
        )}
      </div>
    </PlusSection>
  );
}
