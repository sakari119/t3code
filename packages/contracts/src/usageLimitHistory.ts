import * as Schema from "effect/Schema";

import {
  ForwardCompatibleArray,
  IsoDateTime,
  NonNegativeInt,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";
import { ServerProviderUsageWindow } from "./providerUsageLimits.ts";

/** Samples are stored raw and served as the last reading in each bucket. */
export const USAGE_LIMIT_HISTORY_BUCKET_MINUTES = 15 as const;
export const USAGE_LIMIT_HISTORY_MAX_DAYS = 35 as const;

export const UsageLimitHistoryInput = Schema.Struct({
  /** Days of history to return, ending now. Clamped to USAGE_LIMIT_HISTORY_MAX_DAYS. */
  days: Schema.optional(NonNegativeInt),
});
export type UsageLimitHistoryInput = typeof UsageLimitHistoryInput.Type;

/**
 * One bucketed reading, kept compact for the wire:
 * [bucket start epoch ms, used percent 0-100, reset time epoch ms or null].
 */
export const UsageLimitHistoryPoint = Schema.Tuple([
  Schema.Number,
  Schema.Number,
  Schema.NullOr(Schema.Number),
]);
export type UsageLimitHistoryPoint = typeof UsageLimitHistoryPoint.Type;

export const UsageLimitHistorySeries = Schema.Struct({
  instanceId: ProviderInstanceId,
  driver: ProviderDriverKind,
  windowId: TrimmedNonEmptyString,
  windowKind: ServerProviderUsageWindow.fields.kind,
  windowLabel: TrimmedNonEmptyString,
  windowDurationMins: Schema.optional(NonNegativeInt),
  points: ForwardCompatibleArray(UsageLimitHistoryPoint),
});
export type UsageLimitHistorySeries = typeof UsageLimitHistorySeries.Type;

export const UsageLimitHistory = Schema.Struct({
  generatedAt: IsoDateTime,
  bucketMinutes: NonNegativeInt,
  series: ForwardCompatibleArray(UsageLimitHistorySeries),
});
export type UsageLimitHistory = typeof UsageLimitHistory.Type;

export class UsageLimitHistoryReadError extends Schema.TaggedError<UsageLimitHistoryReadError>()(
  "UsageLimitHistoryReadError",
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}
