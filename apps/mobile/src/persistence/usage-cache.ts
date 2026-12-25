import {
  persistQuery,
  type QueryPersistence,
} from "@t3tools/client-runtime/state/query-persistence";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { HostResourcesSnapshot } from "@t3tools/contracts/resourceTelemetry";
import {
  USAGE_CONTRACT_VERSION,
  UsageSummary,
  type UsageSummaryInput,
} from "@t3tools/contracts/usage";
import { UsageAttribution } from "@t3tools/contracts/usageAttribution";
import { UsageLimitHistory } from "@t3tools/contracts/usageLimitHistory";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const day = 86_400_000;

// Calendar ranges move at midnight. Reset periods and graph inspections have exact bounds.
function period(input: UsageSummaryInput) {
  if (input.sinceTime && input.untilTime) {
    if (
      input.resolution === "hour" &&
      Date.parse(input.untilTime) - Date.parse(input.sinceTime) === day
    )
      return "24h";
    return [input.sinceTime, input.untilTime];
  }
  if (input.sinceDay === "1970-01-01") return "lifetime";
  return 1 + (Date.parse(input.untilDay) - Date.parse(input.sinceDay)) / day;
}

function keyFor(kind: string, input: UsageSummaryInput, range = period(input)) {
  return (
    "usage:" +
    JSON.stringify([
      kind,
      input.timeZone,
      input.resolution ?? "day",
      range,
      input.modelFilter,
      input.groupBySession ?? false,
    ])
  );
}

function queryInput(key: string): UsageSummaryInput {
  // queryPersistenceKey encodes [label, input].
  return JSON.parse(key)[1] as UsageSummaryInput;
}

function snapshot<A extends UsageSummary>(kind: string, store: QueryPersistence<A>) {
  const read = (id: EnvironmentId, key: string) =>
    store
      .load(id, key)
      .pipe(
        Effect.map(
          Option.filter(
            (value) => value.contractVersion === USAGE_CONTRACT_VERSION && !value.notModified,
          ),
        ),
      );
  const persistence: QueryPersistence<A> = {
    load: (id, key) => {
      const input = queryInput(key);
      // Never use another period's revision in a conditional request.
      if (period(input) === "24h") return Effect.succeedNone;
      return read(id, keyFor(kind, input)).pipe(
        Effect.map(
          Option.filter(
            (value) => value.sinceDay === input.sinceDay && value.untilDay === input.untilDay,
          ),
        ),
      );
    },
    save: (id, key, value) => {
      if (
        value.contractVersion !== USAGE_CONTRACT_VERSION ||
        value.notModified ||
        value.sources.some((source) => source.refreshing) ||
        (!value.buckets.length && value.sources.some((source) => source.status === "failed"))
      )
        return Effect.void;
      // Access prompts contain local paths and require a live session.
      return store.save(id, keyFor(kind, queryInput(key)), { ...value, accessRequests: [] });
    },
  };
  const offline = Effect.fn("UsageCache.offline")(function* (
    id: EnvironmentId,
    input: UsageSummaryInput,
  ) {
    const range = period(input);
    const candidates =
      typeof range === "number" ? [range, ...[30, 90].filter((days) => days > range)] : [range];
    let best: A | null = null;
    for (const candidate of candidates) {
      const item = yield* read(id, keyFor(kind, input, candidate));
      if (Option.isNone(item)) continue;
      const value = item.value;
      if (value.untilDay < input.sinceDay || value.sinceDay > input.untilDay) continue;
      if (!best || Date.parse(value.readAt) > Date.parse(best.readAt)) best = value;
      if (value.sinceDay === input.sinceDay && value.untilDay === input.untilDay && range !== "24h")
        break;
    }
    if (!best) return null;
    if (range === "24h" && input.sinceTime && Date.parse(best.readAt) < Date.parse(input.sinceTime))
      return null;
    if (range !== "24h" && best.sinceDay === input.sinceDay && best.untilDay === input.untilDay)
      return best;
    // A saved day can belong to several tabs. Never add overlapping snapshots together.
    const since = Date.parse(input.sinceTime ?? "");
    const until = Date.parse(input.untilTime ?? "");
    const buckets = best.buckets.filter((bucket) => {
      if (range !== "24h") return bucket.day >= input.sinceDay && bucket.day <= input.untilDay;
      const hour = Date.parse(bucket.hourStart ?? "");
      return hour >= since && hour < until;
    });
    return { ...best, buckets, revision: undefined } as A;
  });
  return { persistence, offline };
}

const summaries = snapshot("summary", persistQuery(UsageSummary));
const attributions = snapshot("attribution", persistQuery(UsageAttribution));
const host = persistQuery(HostResourcesSnapshot);
const history = persistQuery(UsageLimitHistory);
export const usagePersistence = {
  summary: summaries.persistence,
  attribution: attributions.persistence,
  history: {
    load: (id, key) => history.load(id, "usage:" + key),
    save: (id, key, value) => history.save(id, "usage:" + key, value),
  } satisfies QueryPersistence<UsageLimitHistory>,
  host: {
    load: (id) => host.load(id, "usage:host"),
    save: (id, _key, value) => host.save(id, "usage:host", value),
  } satisfies QueryPersistence<HostResourcesSnapshot>,
};
export const offlineSummary = summaries.offline;
export const offlineAttribution = attributions.offline;
