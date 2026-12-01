import clsx from "clsx";
import type { ReactNode } from "react";
import {
  CheckCircleIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
} from "@heroicons/react/24/outline";

export type StatusTone = "success" | "warning" | "info";

const TONES: Record<
  StatusTone,
  {
    icon: typeof CheckCircleIcon;
    iconClass: string;
    textClass: string;
  }
> = {
  success: {
    icon: CheckCircleIcon,
    iconClass: "text-gv-success",
    textClass: "text-gv-text",
  },
  warning: {
    icon: ExclamationTriangleIcon,
    iconClass: "text-gv-warning",
    textClass: "text-gv-text",
  },
  info: {
    icon: InformationCircleIcon,
    iconClass: "text-gv-accent-cool",
    textClass: "text-gv-muted",
  },
};

export function StatusLine({
  tone,
  children,
  live = false,
  className,
}: {
  tone: StatusTone;
  children: ReactNode;
  live?: boolean;
  className?: string;
}) {
  const meta = TONES[tone];
  const Icon = meta.icon;
  return (
    <p
      className={clsx(
        "flex items-start gap-2 text-sm",
        meta.textClass,
        className,
      )}
      role={live ? "status" : undefined}
      aria-live={live ? "polite" : undefined}
    >
      <Icon
        className={clsx("mt-0.5 size-4 shrink-0", meta.iconClass)}
        aria-hidden="true"
      />
      <span>{children}</span>
    </p>
  );
}
