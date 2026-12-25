import { useAtomValue } from "@effect/atom-react";
import { UsageDay, type UsageSummaryInput } from "@t3tools/contracts/usage";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { createUsageDetailsViewAtomFamily } from "@t3tools/client-runtime/state/usageDetails";
import { buildUsageDetails, type UsageDetailsSelection } from "@t3tools/shared/usageDetails";
import { useNowMinute } from "../hooks/useNowMinute";
import { environmentPresentations } from "./presentation";
import { environmentSession } from "./session";
import { serverEnvironment } from "./server";

const usageView = createUsageDetailsViewAtomFamily({
  server: serverEnvironment,
  presentations: environmentPresentations,
  sessions: environmentSession,
});

export function useUsageDetailsView(
  input?: UsageSummaryInput,
  environmentIds?: readonly EnvironmentId[],
) {
  const nowMinute = useNowMinute();
  const window: UsageSummaryInput = input ?? {
    sinceDay: UsageDay.make("1970-01-01"),
    untilDay: UsageDay.make(nowMinute.slice(0, 10)),
    timeZone: "UTC",
    resolution: "day",
  };
  return useAtomValue(
    usageView(JSON.stringify({ ...window, ...(environmentIds ? { environmentIds } : {}) })),
  );
}

export function useUsageDetails(selection: UsageDetailsSelection) {
  const state = useUsageDetailsView();
  return { ...state, details: buildUsageDetails(state.view, selection) };
}
