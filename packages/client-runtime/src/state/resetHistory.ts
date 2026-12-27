import {
  USAGE_LIMIT_HISTORY_BUCKET_MINUTES,
  type UsageLimitHistory,
} from "@t3tools/contracts/usageLimitHistory";
import { resetPostUrl } from "@t3tools/shared/codexResetPost";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { codexResetDetails } from "./quotaResets.ts";
import { localUpdateTime, providerNotices, type UpdateSettings } from "./providerUpdates.ts";

const day = 86400000;
const bucket = USAGE_LIMIT_HISTORY_BUCKET_MINUTES * 60000;
const ResetRecord = Schema.Struct({
  url: Schema.String,
  text: Schema.String,
  posted: Schema.Number,
  deadline: Schema.NullOr(Schema.Number),
  score: Schema.NullOr(Schema.Number),
  reported: Schema.NullOr(Schema.Number),
  observed: Schema.optional(
    Schema.Struct({ from: Schema.Number, to: Schema.Number, host: Schema.String }),
  ),
});
type RecordEntry = typeof ResetRecord.Type;
export const ResetHistory = Schema.Array(ResetRecord);
export type ResetHistory = typeof ResetHistory.Type;
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(ResetHistory));
export function readResetHistory(raw?: string): ResetHistory {
  return raw ? Option.getOrElse(decode(raw), () => []) : [];
}

type Forecast = ReturnType<typeof codexResetDetails>;
type Source = { readonly history: Pick<UsageLimitHistory, "series"> | null; readonly host: string };

// Each point marks the start of a bucket, not the exact time of the last sample.
function observedWindow(reported: number, sources: readonly Source[], now: number) {
  for (const { history, host } of sources) {
    for (const series of history?.series ?? []) {
      if (series.driver !== "codex" || series.windowKind !== "weekly") continue;
      for (const [index, [at, used, reset]] of series.points.entries()) {
        const before = series.points[index - 1];
        if (
          !before ||
          before[2] === null ||
          reset === null ||
          reset <= before[2] ||
          at <= before[0] ||
          at - before[0] > 4 * bucket ||
          at > now ||
          before[1] - used < 10 ||
          used > 5 ||
          at + bucket >= before[2] ||
          at + bucket < reported - 3600000 ||
          before[0] > reported + 6 * 3600000
        )
          continue;
        return { from: before[0], to: Math.min(now, at + bucket), host };
      }
    }
  }
  return undefined;
}

function matchingReset(row: RecordEntry, forecast: Forecast) {
  if (row.reported) return row.reported;
  const reported = forecast?.last;
  const end = Math.min(row.posted + 7 * day, (row.deadline ?? row.posted + day) + day);
  return reported && reported > row.posted && reported <= end ? reported : null;
}

export function needsResetSamples(saved: ResetHistory, forecast: Forecast, now: number) {
  return saved.some((row) => {
    const match = matchingReset(row, forecast);
    return !row.observed && match !== null && now - match < 14 * day;
  });
}

export function recordResets(
  saved: ResetHistory,
  forecast: Forecast,
  sources: readonly Source[],
  now: number,
): ResetHistory {
  let changed = false;
  const records: RecordEntry[] = [];
  for (const row of saved) {
    if (!resetPostUrl(row.url) || row.url === forecast?.withdrawn) {
      changed = true;
      continue;
    }
    // Match only a subsequent global reset within the forecast window plus one day of grace.
    const match = matchingReset(row, forecast);
    const observed =
      match && !row.observed && now - match < 14 * day
        ? observedWindow(match, sources, now)
        : undefined;
    if (match !== row.reported || observed) {
      changed = true;
      records.push({ ...row, reported: match, ...(observed ? { observed } : {}) });
    } else records.push(row);
  }
  const watch = forecast?.watch;
  const signal = forecast?.signal;
  const ref = watch && !watch.expired ? watch.reference : null;
  const url = ref?.url ?? signal?.url;
  const posted = ref?.at ?? signal?.at;
  const text = ref?.quote || signal?.text;
  if (
    url &&
    posted &&
    text &&
    posted <= now &&
    posted > (forecast?.last ?? 0) &&
    url !== forecast?.withdrawn
  ) {
    const existing = records.findIndex((record) => record.url === url);
    const deadline = forecast?.estimate?.url === url ? forecast.estimate.at : null;
    if (existing < 0 && (records.length < 20 || posted > records[records.length - 1]!.posted)) {
      records.unshift({
        url,
        posted,
        text,
        deadline,
        score: forecast?.score ?? signal?.score ?? null,
        reported: null,
      });
      changed = true;
    } else if (existing >= 0) {
      const previous = records[existing]!;
      if (
        !previous.reported &&
        ((!previous.deadline && deadline) || text.length > previous.text.length)
      ) {
        records[existing] = {
          ...previous,
          deadline: previous.deadline ?? deadline,
          score: previous.score ?? forecast?.score ?? null,
          text: text.length > previous.text.length ? text : previous.text,
        };
        changed = true;
      }
    }
  }
  return changed ? records.sort((a, b) => b.posted - a.posted).slice(0, 20) : saved;
}

export function resetHistoryItems(
  history: ResetHistory,
  labels: { estimate: string; reported: string; observed: string },
) {
  return history
    .filter((row) => resetPostUrl(row.url))
    .map((row) => {
      const reported = row.reported
        ? labels.reported + " · " + localUpdateTime(row.reported)
        : null;
      const estimate = row.deadline
        ? labels.estimate + " · " + localUpdateTime(row.deadline)
        : null;
      const observed = row.observed
        ? labels.observed +
          " · " +
          row.observed.host +
          " · " +
          localUpdateTime(row.observed.from) +
          " – " +
          localUpdateTime(row.observed.to)
        : null;
      const source = "@" + row.url.split("/")[3] + " · " + localUpdateTime(row.posted);
      return {
        url: row.url,
        headline: "Codex · " + (reported ?? estimate ?? source),
        text: [
          source,
          row.text,
          estimate && row.score !== null ? estimate + " · " + row.score + "%" : estimate,
          reported,
          observed,
        ]
          .filter(Boolean)
          .join("\n\n"),
      };
    });
}

export function resetNoticeList(input: {
  history: ResetHistory;
  forecast: Forecast;
  settings: UpdateSettings;
  now: number;
  expanded: boolean;
  claude: boolean;
  info: string;
  labels: Parameters<typeof resetHistoryItems>[1];
}) {
  const { history, forecast, settings, now, expanded, claude, info, labels } = input;
  const active = forecast?.watch?.reference?.url;
  const entries = resetHistoryItems(history, labels).filter((i) => i.url !== active);
  const recent = history.find(
    (row) => row.reported && now - row.reported < day && row.url !== active,
  );
  const shown = expanded ? entries : entries.filter((i) => i.url === recent?.url);
  const notices = providerNotices(settings, now, claude, info, active).filter(
    (i) =>
      i.url !== forecast?.withdrawn &&
      !history.some((row) => row.url === i.url && row.reported) &&
      !shown.some((row) => row.url === i.url),
  );
  return {
    items: [...shown, ...notices],
    historyCount: entries.length > (recent ? 1 : 0) ? entries.length : 0,
  };
}
