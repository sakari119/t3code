import { useAtomValue } from "@effect/atom-react";
import { UsageDay, type UsageSummaryInput } from "@t3tools/contracts/usage";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { buildUsageDetails } from "@t3tools/shared/usageDetails";
import { createUsageDetailsViewAtomFamily } from "@t3tools/client-runtime/state/usageDetails";
import { serverEnvironment } from "../../state/server";
import { savedAttribution } from "../../state/offline-usage";
import { environmentSession } from "../../state/session";
import { environmentPresentations } from "../../state/presentation";

export const usageView = createUsageDetailsViewAtomFamily({
  server: serverEnvironment,
  presentations: environmentPresentations,
  sessions: environmentSession,
  offlineAttribution: savedAttribution,
});

export function useAllThreadUsage(
  {
    environmentId,
    threadId,
  }: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
  now: number,
) {
  const input: UsageSummaryInput = {
    sinceDay: UsageDay.make("1970-01-01"),
    untilDay: UsageDay.make(new Date(now).toISOString().slice(0, 10)),
    timeZone: "UTC",
    resolution: "day",
  };
  const state = useAtomValue(
    usageView(JSON.stringify({ environmentIds: [environmentId], ...input })),
  );
  const details = buildUsageDetails(state.view, { kind: "thread", environmentId, threadId });
  return { state, details };
}
