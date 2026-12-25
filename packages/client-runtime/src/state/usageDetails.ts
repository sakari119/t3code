import { AuthDiagnosticsReadScope, sessionGrantsScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { UsageSummaryInput } from "@t3tools/contracts/usage";
import type { UsageAttribution } from "@t3tools/contracts/usageAttribution";
import { buildUsageAttribution } from "@t3tools/shared/usageAttribution";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type { createEnvironmentPresentationAtoms } from "./presentation.ts";
import type { createServerEnvironmentAtoms } from "./server.ts";
import type { createEnvironmentSessionAtoms } from "./session.ts";
import { createUsageAttributionAtomFamily } from "./usage.ts";
import { sessionDeniesScope } from "./session.ts";

const decodeInput = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      ...UsageSummaryInput.fields,
      environmentIds: Schema.optional(Schema.Array(EnvironmentId)),
    }),
  ),
);

/** Mounted detail views share a scan by time span. Sidebar rows do not start scans until their tooltip opens. */
export function createUsageDetailsViewAtomFamily({
  server,
  presentations,
  sessions,
  offlineAttribution,
}: {
  readonly offlineAttribution?: (
    environmentId: EnvironmentId,
    input: UsageSummaryInput,
  ) => Atom.Atom<AsyncResult.AsyncResult<UsageAttribution | null, unknown>>;
  readonly server: ReturnType<typeof createServerEnvironmentAtoms>;
  readonly presentations: ReturnType<typeof createEnvironmentPresentationAtoms>;
  readonly sessions: ReturnType<typeof createEnvironmentSessionAtoms>;
}) {
  const attribution = createUsageAttributionAtomFamily(server);
  return Atom.family((inputKey: string) =>
    Atom.make((get) => {
      const { environmentIds, ...input } = decodeInput(inputKey);
      const environments = [];
      const saved = [];
      const missing = [];
      let pending = false;
      for (const [environmentId, presentation] of get(presentations.presentationsAtom)) {
        if (environmentIds && !environmentIds.includes(environmentId)) continue;
        if (presentation.connection.phase !== "connected") {
          if (
            !offlineAttribution ||
            !presentation.entry.enabled ||
            presentation.connection.awaitingApproval ||
            sessionDeniesScope(
              get(sessions.sessionStateAtom(environmentId)),
              AuthDiagnosticsReadScope,
            )
          )
            continue;
          const cached = get(offlineAttribution(environmentId, input));
          const summary = AsyncResult.getOrElse(cached, () => null);
          if (summary)
            saved.push({ environmentId, label: presentation.entry.target.label, summary });
          else if (cached.waiting || cached._tag === "Initial") pending = true;
          else missing.push(environmentId);
          continue;
        }
        const result = get(sessions.sessionStateAtom(environmentId));
        const session = AsyncResult.getOrElse(result, () => null);
        if (
          result._tag === "Failure" ||
          session === null ||
          !sessionGrantsScope(session, AuthDiagnosticsReadScope)
        )
          continue;
        environments.push({ environmentId, label: presentation.entry.target.label });
      }
      const { responses, ready: live } = get(attribution(JSON.stringify({ input, environments })));
      const ready = [...live, ...saved];
      // Hourly graphs and filtered tooltips only need the raw summaries.
      let view: ReturnType<typeof buildUsageAttribution> | undefined;
      return {
        get view() {
          return (view ??= buildUsageAttribution(ready));
        },
        environments: ready,
        saved,
        loading: pending || responses.some((response) => response.result.waiting),
        failed: [
          ...missing,
          ...responses
            .filter((response) => response.result._tag === "Failure")
            .map((response) => response.environmentId),
        ],
        refreshing: ready.some((environment) =>
          environment.summary.sources.some((source) => source.refreshing === true),
        ),
        partial:
          missing.length > 0 ||
          pending ||
          responses.some((response) => response.result._tag === "Failure") ||
          ready.some(
            (environment) =>
              environment.summary.sources.some(
                (source) => source.status === "partial" || source.status === "failed",
              ) || (environment.summary.accessRequests?.length ?? 0) > 0,
          ),
      };
    }),
  );
}
