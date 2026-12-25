import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  UsageProviderKind,
  type UsageModelFilter,
  type UsageSummary,
  UsageSummaryInput,
} from "@t3tools/contracts/usage";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { errorDisplayMessage } from "../errors/translatable.ts";
import { EnvironmentRpcUnavailableError } from "../rpc/client.ts";
import type { EnvironmentPresentation } from "../connection/presentation.ts";
import { executeAtomQuery, runAtomCommand, squashAtomCommandFailure } from "./runtime.ts";
import type { createServerEnvironmentAtoms } from "./server.ts";

const isEnvironmentRpcUnavailable = Schema.is(EnvironmentRpcUnavailableError);

const decodeHistoryEnvironments = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ environmentIds: Schema.Array(EnvironmentId), days: Schema.Int }),
  ),
);

export function createQuotaHistoryAtomFamily(
  server: Pick<
    ReturnType<typeof createServerEnvironmentAtoms>,
    "usageLimitHistory" | "configValueAtom"
  >,
) {
  return Atom.family((key: string) =>
    Atom.make((get) => {
      const { environmentIds, days } = decodeHistoryEnvironments(key);
      return environmentIds.map((environmentId) => ({
        environmentId,
        providers: get(server.configValueAtom(environmentId))?.providers ?? [],
        history: AsyncResult.getOrElse(
          get(server.usageLimitHistory({ environmentId, input: { days } })),
          () => null,
        ),
      }));
    }),
  );
}

const decodeAttributionKey = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      input: UsageSummaryInput,
      environments: Schema.Array(
        Schema.Struct({ environmentId: EnvironmentId, label: Schema.String }),
      ),
    }),
  ),
);

export function usageAttributionKey(
  input: UsageSummaryInput,
  environments: readonly {
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly canReadDiagnostics: boolean;
    readonly isConnected: boolean;
  }[],
) {
  return JSON.stringify({
    input,
    environments: environments
      .filter((e) => e.canReadDiagnostics && e.isConnected)
      .map(({ environmentId, label }) => ({ environmentId, label })),
  });
}

export function createUsageAttributionAtomFamily(
  server: Pick<
    ReturnType<typeof createServerEnvironmentAtoms>,
    "usageAttribution" | "usageModelFilterAtom"
  >,
) {
  return Atom.family((key: string) =>
    Atom.make((get) => {
      const { input, environments } = decodeAttributionKey(key);
      const responses = environments.map(({ environmentId, label }) => ({
        environmentId,
        label,
        result: get(
          server.usageAttribution({
            environmentId,
            input: {
              ...usageSummaryInput(input, get(server.usageModelFilterAtom(environmentId))),
              maxStaleMs: 60_000,
            },
          }),
        ),
      }));
      const ready = responses.flatMap(({ environmentId, label, result }) => {
        const summary = AsyncResult.getOrElse(result, () => null);
        return summary ? [{ environmentId, label, summary }] : [];
      });
      return { ready, responses };
    }),
  );
}

/** The Usage tab asks each environment with that environment's configured model filter. */
export function usageSummaryInput(
  input: UsageSummaryInput,
  modelFilter: UsageModelFilter | undefined,
): UsageSummaryInput {
  return modelFilter === undefined ? input : { ...input, modelFilter };
}

export function withoutUsageProviders<E extends { readonly summary: UsageSummary | null }>(
  environments: readonly E[],
  hiddenProviders: ReadonlySet<UsageProviderKind>,
): readonly E[] {
  if (hiddenProviders.size === 0) return environments;
  return environments.map((environment) =>
    environment.summary === null
      ? environment
      : {
          ...environment,
          summary: {
            ...environment.summary,
            buckets: environment.summary.buckets.filter(
              (bucket) => !hiddenProviders.has(bucket.provider),
            ),
            sources: environment.summary.sources.filter(
              (source) => !hiddenProviders.has(source.fingerprint.provider),
            ),
          },
        },
  );
}

export function toggleUsageProvider(
  hidden: ReadonlySet<UsageProviderKind>,
  provider: UsageProviderKind | null,
) {
  if (provider === null) return new Set(hidden.size === 0 ? UsageProviderKind.literals : []);
  const next = new Set(hidden);
  if (next.has(provider)) next.delete(provider);
  else next.add(provider);
  return next;
}

/** The server's reason a reset credit could not be used, or a generic line when it gave none. */
export function resetCreditFailureText(
  result: { readonly cause: Cause.Cause<unknown> },
  resolve: M = mSource,
): string {
  // Squashing an interrupt-only cause invents Effect's own "All fibers interrupted" text.
  const failed = Cause.hasFails(result.cause) || Cause.hasDies(result.cause);
  return (
    (failed ? errorDisplayMessage(squashAtomCommandFailure(result), resolve) : null) ??
    resolve(msg("Could not use the reset credit."))
  );
}

/** One key per environment selection; JSON keeps an id containing a comma whole. */
export function environmentIdsKey(environmentIds: Iterable<EnvironmentId>): string {
  const sorted = [...environmentIds].sort();
  return sorted.length === 0 ? "" : JSON.stringify(sorted);
}

const limitsRefreshAfter = new Map<EnvironmentId, number>();
const limitsRefreshes = new Map<
  EnvironmentId,
  { readonly done: Promise<unknown>; readonly automatic: boolean }
>();

export async function refreshUsageLimits<A>(
  environmentId: EnvironmentId,
  refresh: () => Promise<A>,
  automatic = false,
): Promise<A | undefined> {
  const pending = limitsRefreshes.get(environmentId);
  if (pending !== undefined && (automatic || !pending.automatic)) {
    return automatic ? undefined : ((await pending.done) as A);
  }
  const refreshAfter = limitsRefreshAfter.get(environmentId) ?? 0;
  // oxlint-disable-next-line effecttsgo/global-date -- plain async function that throttles automatic refreshes against a wall-clock cooldown
  if (automatic && Date.now() < refreshAfter) return;
  // A manual refresh asks providers to read again, so it runs after an automatic one, not with it.
  const entry = {
    done: (pending?.done.catch(() => undefined) ?? Promise.resolve()).then(refresh),
    automatic,
  };
  limitsRefreshes.set(environmentId, entry);
  try {
    return await entry.done;
  } finally {
    if (limitsRefreshes.get(environmentId) === entry) limitsRefreshes.delete(environmentId);
    // oxlint-disable-next-line effecttsgo/global-date -- plain async function that stamps the next allowed automatic refresh
    limitsRefreshAfter.set(environmentId, Date.now() + 5 * 60_000);
  }
}

/**
 * Rescans the window in each environment after asking it for new rates. Reads of that window
 * wait for the rates, so a view mounted meanwhile neither asks early nor reuses a recent scan.
 */
export async function refreshUsage({
  registry,
  server,
  presentations,
  environmentIds,
  input,
}: {
  registry: AtomRegistry.AtomRegistry;
  server: Pick<
    ReturnType<typeof createServerEnvironmentAtoms>,
    | "usageSummary"
    | "usageAttribution"
    | "holdUsageSummary"
    | "refreshUsageRates"
    | "usageModelFilterAtom"
  >;
  presentations: {
    readonly presentationAtom: (
      environmentId: EnvironmentId,
    ) => Atom.Atom<Pick<EnvironmentPresentation, "connection"> | null>;
  };
  environmentIds: readonly EnvironmentId[];
  input: UsageSummaryInput;
}): Promise<void> {
  await Promise.all(
    environmentIds.map((environmentId) => {
      const target = {
        environmentId,
        input: usageSummaryInput(input, registry.get(server.usageModelFilterAtom(environmentId))),
      };
      return server.holdUsageSummary(registry, target, async (ready) => {
        const query = server.usageSummary(target);
        const presentation = presentations.presentationAtom(environmentId);
        const controller = new AbortController();
        const abortWhenDisconnected = () => {
          if (registry.get(presentation)?.connection.phase !== "connected") controller.abort();
        };
        const unsubscribe = registry.subscribe(presentation, abortWhenDisconnected);
        abortWhenDisconnected();
        try {
          const ratesResult = await runAtomCommand(
            registry,
            server.refreshUsageRates,
            { environmentId, input: {} },
            { reportFailure: false, signal: controller.signal },
          );
          const sessionUnavailable =
            ratesResult._tag === "Failure" &&
            isEnvironmentRpcUnavailable(squashAtomCommandFailure(ratesResult));
          const forced = !sessionUnavailable && !controller.signal.aborted;
          // Restart a read mounted meanwhile while it still waits, so it never asks the server.
          registry.refresh(query);
          ready(forced);
          if (!forced) return;
          await executeAtomQuery(registry, query, {
            reportFailure: false,
            signal: controller.signal,
          });
          registry.refresh(
            server.usageAttribution({
              environmentId,
              input: { ...target.input, maxStaleMs: 60_000 },
            }),
          );
        } finally {
          unsubscribe();
        }
      });
    }),
  );
}
