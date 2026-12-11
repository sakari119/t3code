import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { ReactNode } from "react";
import { useGT } from "gt-react";
import { useWorkspaceInterface } from "../../hooks/useWorkspaceInterface";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function ComposerContextRing({
  usage,
  children,
}: {
  usage: ContextWindowSnapshot | null;
  children: ReactNode;
}) {
  const gt = useGT();
  const enabled = useWorkspaceInterface("contextRing");
  if (!enabled || usage === null) return <>{children}</>;
  const percent =
    usage.usedPercentage === null
      ? null
      : Math.round(Math.max(0, Math.min(100, usage.usedPercentage)));
  const label =
    percent === null ? gt`Context usage unavailable` : gt`Context: ${{ percent }}% used`;
  return (
    <SharedTooltipTrigger
      render={
        <span
          className="relative flex size-5 shrink-0 items-center justify-center"
          role="img"
          aria-label={label}
        />
      }
      label={label}
    >
      <svg
        className="absolute inset-0 size-5 -rotate-90"
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
      >
        <circle cx="16" cy="16" r="13" stroke="currentColor" strokeWidth="2" opacity="0.15" />
        <circle
          cx="16"
          cy="16"
          r="13"
          stroke="currentColor"
          strokeWidth="2"
          pathLength="100"
          strokeDasharray={`${percent ?? 0} 100`}
        />
      </svg>
      {children}
    </SharedTooltipTrigger>
  );
}
