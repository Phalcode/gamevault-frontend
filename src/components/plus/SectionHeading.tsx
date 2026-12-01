import clsx from "clsx";
import type { ComponentType, ReactNode } from "react";
import { ArrowTopRightOnSquareIcon } from "@heroicons/react/24/outline";

export function SectionHeading({
  icon: Icon,
  title,
  titleHref,
  children,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  titleHref?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <span
        className="mt-0.5 h-10 w-0.5 shrink-0 rounded-full bg-gv-accent"
        aria-hidden="true"
      />
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-gv-panel-soft text-gv-accent ring-1 ring-gv-line">
        <Icon className="size-4.5" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-semibold tracking-[-0.01em] text-gv-text">
          {titleHref ? (
            <a
              href={titleHref}
              target="_blank"
              rel="noopener noreferrer"
              className="group inline-flex items-center gap-1.5 hover:text-gv-accent"
            >
              {title}
              <ArrowTopRightOnSquareIcon
                className="size-3.5 text-gv-muted group-hover:text-gv-accent"
                aria-hidden="true"
              />
            </a>
          ) : (
            title
          )}
        </h2>
        {children}
      </div>
    </div>
  );
}

export function PlusSection({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={clsx(
        "border-t border-gv-line pt-6 first:border-t-0",
        className,
      )}
    >
      {children}
    </section>
  );
}
