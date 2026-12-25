import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import {
  USAGE_LIMIT_HISTORY_BUCKET_MINUTES,
  USAGE_LIMIT_HISTORY_MAX_DAYS,
  type UsageLimitHistory as UsageLimitHistoryResult,
  type UsageLimitHistoryInput,
  type UsageLimitHistoryPoint,
  UsageLimitHistoryReadError,
  type UsageLimitHistorySeries,
} from "@t3tools/contracts/usageLimitHistory";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { type LoggedLimitSample, parseLimitLogLine } from "./usageLimitLogBackfill.ts";

const BUCKET_MS = USAGE_LIMIT_HISTORY_BUCKET_MINUTES * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAYS = 14;
/** Unchanged readings are re-recorded this often so flat stretches still show coverage. */
const HEARTBEAT = "15 minutes";
const BACKFILL_BATCH = 500;

interface SampleRow {
  readonly instanceId: string;
  readonly windowId: string;
  readonly observedAtMs: number;
  readonly driver: string;
  readonly windowKind: string;
  readonly windowLabel: string;
  readonly windowDurationMins: number | null;
  readonly usedPercent: number;
  readonly resetsAtMs: number | null;
}

export class UsageLimitHistory extends Context.Service<
  UsageLimitHistory,
  {
    readonly read: (
      input: UsageLimitHistoryInput,
    ) => Effect.Effect<UsageLimitHistoryResult, UsageLimitHistoryReadError>;
  }
>()("t3/usage/UsageLimitHistory") {}

function toRow(
  instanceId: string,
  driver: string,
  observedAtMs: number,
  window: ServerProviderUsageWindow,
): SampleRow {
  const resetsAtMs = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
  return {
    instanceId,
    windowId: window.id,
    observedAtMs,
    driver,
    windowKind: window.kind,
    windowLabel: window.label,
    windowDurationMins: window.windowDurationMins ?? null,
    usedPercent: window.usedPercent,
    resetsAtMs: Number.isFinite(resetsAtMs) ? resetsAtMs : null,
  };
}

function rowsFromProviders(
  providers: ReadonlyArray<ServerProvider>,
  observedAtMs: number,
): SampleRow[] {
  return providers.flatMap((provider) =>
    provider.enabled && provider.usageLimits && !provider.usageLimits.unavailable
      ? provider.usageLimits.windows.map((window) =>
          toRow(provider.instanceId, provider.driver, observedAtMs, window),
        )
      : [],
  );
}

/** Keeps the last reading in each bucket, in time order. */
function bucketRows(
  rows: ReadonlyArray<SampleRow>,
  bucketMs = BUCKET_MS,
): UsageLimitHistorySeries[] {
  const series = new Map<
    string,
    { latest: SampleRow; points: Map<number, UsageLimitHistoryPoint> }
  >();
  for (const row of rows) {
    const key = `${row.instanceId}\u0000${row.windowId}`;
    const entry = series.get(key) ?? { latest: row, points: new Map() };
    if (row.observedAtMs >= entry.latest.observedAtMs) entry.latest = row;
    const bucket = Math.floor(row.observedAtMs / bucketMs) * bucketMs;
    entry.points.set(bucket, [bucket, row.usedPercent, row.resetsAtMs]);
    series.set(key, entry);
  }
  return [...series.values()].map(({ latest, points }) => ({
    instanceId: ProviderInstanceId.make(latest.instanceId),
    driver: ProviderDriverKind.make(latest.driver),
    windowId: latest.windowId,
    windowKind: latest.windowKind as ServerProviderUsageWindow["kind"],
    windowLabel: latest.windowLabel,
    ...(latest.windowDurationMins !== null
      ? { windowDurationMins: latest.windowDurationMins }
      : {}),
    points: [...points.values()].sort((a, b) => a[0] - b[0]),
  }));
}

/** Log files are capped at 10 MiB each, so reading one at a time keeps memory bounded. */
const readLogSamples = Effect.fn("UsageLimitHistory.readLogSamples")(function* (dir: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = yield* fileSystem.readDirectory(dir).pipe(Effect.orElseSucceed(() => []));
  const samples: LoggedLimitSample[] = [];
  for (const name of names) {
    if (!name.startsWith("events") || !name.includes(".log")) continue;
    // A rotated or locked file only costs its own readings.
    const text = yield* fileSystem
      .readFileString(path.join(dir, name))
      .pipe(Effect.orElseSucceed(() => ""));
    for (const line of text.split("\n")) samples.push(...parseLimitLogLine(line));
  }
  return samples;
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  /** Last written reading per series, to skip repeats between heartbeats. */
  const lastWritten = yield* Ref.make(new Map<string, SampleRow>());

  const insert = (rows: ReadonlyArray<SampleRow>) =>
    rows.length === 0
      ? Effect.void
      : sql.withTransaction(
          Effect.forEach(
            rows,
            (row) => sql`
                INSERT OR IGNORE INTO provider_usage_limit_samples (
                  instance_id, window_id, observed_at_ms, driver, window_kind,
                  window_label, window_duration_mins, used_percent, resets_at_ms
                ) VALUES (
                  ${row.instanceId}, ${row.windowId}, ${row.observedAtMs}, ${row.driver},
                  ${row.windowKind}, ${row.windowLabel}, ${row.windowDurationMins},
                  ${row.usedPercent}, ${row.resetsAtMs}
                )
              `,
            { discard: true },
          ),
        );

  const record = Effect.fn("UsageLimitHistory.record")(
    function* (providers: ReadonlyArray<ServerProvider>, heartbeat: boolean) {
      const now = yield* Clock.currentTimeMillis;
      const candidates = rowsFromProviders(providers, now);
      const previous = yield* Ref.get(lastWritten);
      const changed = candidates.filter((row) => {
        const last = previous.get(`${row.instanceId}\u0000${row.windowId}`);
        return (
          heartbeat ||
          !last ||
          last.usedPercent !== row.usedPercent ||
          last.resetsAtMs !== row.resetsAtMs
        );
      });
      if (changed.length === 0) return;
      yield* insert(changed);
      yield* Ref.update(lastWritten, (map) => {
        const next = new Map(map);
        for (const row of changed) next.set(`${row.instanceId}\u0000${row.windowId}`, row);
        return next;
      });
    },
    Effect.ignoreCause({ log: true }),
  );

  const prune = Clock.currentTimeMillis.pipe(
    Effect.flatMap(
      (now) => sql`
    DELETE FROM provider_usage_limit_samples
    WHERE observed_at_ms < ${now - USAGE_LIMIT_HISTORY_MAX_DAYS * DAY_MS}
  `,
    ),
    Effect.ignoreCause({ log: true }),
  );

  // Created here rather than in a numbered migration: this table lives only on the custom
  // branch, and a migration id would collide with upstream's next one after a rebase.
  // A failure here only disables history; it must not stop the server.
  yield* Effect.gen(function* () {
    yield* sql`
    CREATE TABLE IF NOT EXISTS provider_usage_limit_samples (
      instance_id TEXT NOT NULL,
      window_id TEXT NOT NULL,
      observed_at_ms INTEGER NOT NULL,
      driver TEXT NOT NULL,
      window_kind TEXT NOT NULL,
      window_label TEXT NOT NULL,
      window_duration_mins INTEGER,
      used_percent REAL NOT NULL,
      resets_at_ms INTEGER,
      PRIMARY KEY (instance_id, window_id, observed_at_ms)
    )
  `;
    yield* sql`
    CREATE INDEX IF NOT EXISTS provider_usage_limit_samples_observed
    ON provider_usage_limit_samples (observed_at_ms)
  `;
    yield* sql`
    CREATE TABLE IF NOT EXISTS provider_usage_limit_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `;
  }).pipe(Effect.ignoreCause({ log: true }));

  /** First run only: seed history from the provider event logs the server already keeps. */
  const backfill = Effect.gen(function* () {
    const done = yield* sql<{ readonly value: string }>`
      SELECT value AS "value" FROM provider_usage_limit_meta WHERE key = 'backfilled'
    `;
    if (done.length > 0) return;
    const cutoff = (yield* Clock.currentTimeMillis) - USAGE_LIMIT_HISTORY_MAX_DAYS * DAY_MS;
    const samples = yield* readLogSamples(config.providerLogsDir).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
    const rows = samples
      .filter((sample) => sample.observedAtMs >= cutoff)
      .map((sample) => toRow(sample.instanceId, sample.driver, sample.observedAtMs, sample.window));
    for (let index = 0; index < rows.length; index += BACKFILL_BATCH) {
      yield* insert(rows.slice(index, index + BACKFILL_BATCH));
    }
    // Marked even when nothing was found, so later starts do not rescan the logs.
    yield* sql`
      INSERT OR REPLACE INTO provider_usage_limit_meta (key, value) VALUES ('backfilled', '1')
    `;
    yield* Effect.logInfo(`usage limit history: seeded ${rows.length} readings from provider logs`);
  }).pipe(Effect.ignoreCause({ log: true }));

  /** Reads wait for the first seed and reading, so the first page load after an upgrade is not empty. */
  const started = yield* Deferred.make<void>();
  yield* Effect.gen(function* () {
    yield* backfill;
    yield* prune;
    yield* record(yield* providerRegistry.getProviders, true);
  }).pipe(Effect.ensuring(Deferred.succeed(started, undefined)), Effect.forkScoped);

  yield* providerRegistry.streamChanges.pipe(
    Stream.runForEach((providers) => record(providers, false)),
    Effect.forkScoped,
  );

  yield* Effect.forever(
    Effect.sleep(HEARTBEAT).pipe(
      Effect.andThen(providerRegistry.getProviders),
      Effect.flatMap((providers) => record(providers, true)),
      Effect.andThen(prune),
    ),
  ).pipe(Effect.forkScoped);

  const read = Effect.fn("UsageLimitHistory.read")(function* (input: UsageLimitHistoryInput) {
    yield* Deferred.await(started);
    const days = Math.min(Math.max(1, input.days ?? DEFAULT_DAYS), USAGE_LIMIT_HISTORY_MAX_DAYS);
    const now = yield* Clock.currentTimeMillis;
    const rows = yield* sql<SampleRow>`
      SELECT
        instance_id AS "instanceId",
        window_id AS "windowId",
        observed_at_ms AS "observedAtMs",
        driver AS "driver",
        window_kind AS "windowKind",
        window_label AS "windowLabel",
        window_duration_mins AS "windowDurationMins",
        used_percent AS "usedPercent",
        resets_at_ms AS "resetsAtMs"
      FROM provider_usage_limit_samples
      WHERE observed_at_ms >= ${now - days * DAY_MS}
      ORDER BY observed_at_ms
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError(
        (cause) =>
          new UsageLimitHistoryReadError({
            detail: `Could not read limit history: ${String(cause)}`,
          }),
      ),
    );
    return {
      generatedAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
      bucketMinutes: USAGE_LIMIT_HISTORY_BUCKET_MINUTES,
      series: bucketRows(rows),
    } satisfies UsageLimitHistoryResult;
  });

  return UsageLimitHistory.of({ read });
});

export const layer = Layer.effect(UsageLimitHistory, make);
