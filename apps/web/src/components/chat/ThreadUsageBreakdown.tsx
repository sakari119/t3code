import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { useUsageDetails } from "../../state/usageDetails";
import { UsageDetailsBars } from "../usage/UsageDetailsBars";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { use } from "react";
import { HiddenThreadContext } from "./backgroundThread";

export function ThreadUsageBreakdown({
  environmentId,
  threadId,
  compact,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly compact: boolean;
}) {
  const hidden = use(HiddenThreadContext);
  return hidden ? null : (
    <ActiveThreadUsageBreakdown
      environmentId={environmentId}
      threadId={threadId}
      compact={compact}
    />
  );
}

function ActiveThreadUsageBreakdown({
  environmentId,
  threadId,
  compact,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly compact: boolean;
}) {
  const gt = useGT();
  const state = useUsageDetails({ kind: "thread", environmentId, threadId });
  return (
    <ThreadDetailsSection
      headingId="thread-details-spending-heading"
      title={gt`Chat usage`}
      showHeading={false}
    >
      <div className="px-2.5" data-thread-details-usage-overflow>
        <div className="mb-2 flex items-center justify-between text-3xs text-muted-foreground">
          <span>
            <T>Chat usage</T>
          </span>
          <span>
            <T>All recorded · API estimate</T>
          </span>
        </div>
        {state.loading && state.details.unavailable.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            <T>Loading usage…</T>
          </p>
        ) : state.details.unavailable.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            <T>Usage unavailable</T>
          </p>
        ) : (
          <UsageDetailsBars details={state.details} compact={compact} />
        )}
        {state.partial ? (
          <p className="mt-1 text-3xs text-warning">
            <T>Some usage is unavailable.</T>
          </p>
        ) : null}
        {state.refreshing ? (
          <p className="mt-1 text-3xs text-muted-foreground">
            <T>Updating usage…</T>
          </p>
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}
