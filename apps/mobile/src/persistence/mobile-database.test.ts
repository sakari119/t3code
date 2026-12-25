import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { vi } from "vite-plus/test";
import {
  UsageDay,
  USAGE_CONTRACT_VERSION,
  type UsageSummary,
  type UsageSummaryInput,
} from "@t3tools/contracts/usage";
import { layer as queryStore } from "../connection/pull-request-cache-store";
import { offlineSummary, offlineAttribution, usagePersistence } from "./usage-cache";

const openDatabaseAsync = vi.hoisted(() => vi.fn());

vi.mock("expo-sqlite", () => ({ openDatabaseAsync }));

import * as MobileDatabase from "./mobile-database";

describe("offline client cache", () => {
  const environmentId =
    "cached-environment" as import("@t3tools/contracts/baseSchemas").EnvironmentId;
  const otherEnvironment =
    "other-environment" as import("@t3tools/contracts/baseSchemas").EnvironmentId;

  async function sqliteDatabase(reopen = false) {
    const { DatabaseSync } = await import("node:sqlite");
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec("PRAGMA user_version = 1");
    const database = {
      execAsync: async (sql: string) => {
        sqlite.exec(sql);
      },
      runAsync: async (sql: string, ...args: Array<string | number>) =>
        sqlite.prepare(sql).run(...args),
      getFirstAsync: async (sql: string, ...args: Array<string | number>) =>
        sqlite.prepare(sql).get(...args),
      getAllAsync: async (sql: string, ...args: Array<string | number>) =>
        sqlite.prepare(sql).all(...args),
      withExclusiveTransactionAsync: async (run: (transaction: unknown) => Promise<void>) => {
        await run(database);
      },
      closeAsync: async () => {
        sqlite.close();
      },
    };
    openDatabaseAsync.mockResolvedValueOnce(database);
    if (reopen) openDatabaseAsync.mockResolvedValueOnce(database);
    return sqlite;
  }

  it.effect("restores usage by machine and model filter after a date change", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => sqliteDatabase(true));
      let database = yield* MobileDatabase.make;
      const input: UsageSummaryInput = {
        sinceDay: UsageDay.make("2026-12-01"),
        untilDay: UsageDay.make("2026-12-30"),
        resolution: "day",
        timeZone: "UTC",
      };
      const bucket = {
        day: input.untilDay,
        provider: "claude",
        model: "claude-fable-5",
        totals: {
          uncachedInputTokens: 23,
          cachedInputTokens: 0,
          cacheCreationTokens: 0,
          outputTokens: 5,
          reasoningTokens: 0,
        },
        costUsd: 0.35,
        cacheSavingsUsd: 0,
        costSource: "modelPriced",
        records: 1,
        unpricedRecords: 0,
        sessions: 1,
      } as const;
      const summary: UsageSummary = {
        ...input,
        contractVersion: USAGE_CONTRACT_VERSION,
        readAt: "2026-12-30T09:00:00Z",
        buckets: [{ ...bucket, day: input.sinceDay }, bucket],
        sources: [],
        pricing: { status: "fresh", source: "test", fetchedAt: null, knownModels: 1 },
        scanDurationMs: 1,
      };
      const key = JSON.stringify(["summary", input]);
      const week = {
        ...input,
        sinceDay: UsageDay.make("2026-12-25"),
        untilDay: UsageDay.make("2026-12-31"),
      };
      const withStore = <A, E>(effect: Effect.Effect<A, E>) =>
        effect.pipe(
          Effect.provide(queryStore),
          Effect.provideService(MobileDatabase.MobileDatabase, database),
        );
      yield* withStore(usagePersistence.summary.save(environmentId, key, summary));
      yield* withStore(
        usagePersistence.summary.save(environmentId, key, {
          ...summary,
          buckets: [],
          notModified: true,
        }),
      );
      database = yield* MobileDatabase.make;
      expect((yield* withStore(offlineSummary(environmentId, week)))?.buckets).toEqual([bucket]);
      expect(yield* withStore(offlineSummary(otherEnvironment, week))).toBeNull();
      expect(
        yield* withStore(
          offlineSummary(environmentId, {
            ...week,
            modelFilter: { include: [{ model: "other" }] },
          }),
        ),
      ).toBeNull();
      expect(yield* withStore(offlineAttribution(environmentId, input))).toBeNull();
      yield* withStore(
        usagePersistence.attribution.save(environmentId, key, {
          ...summary,
          buckets: [{ ...bucket, ownership: { kind: "assigned", subjectKey: "thread:chat" } }],
          subjects: [],
          projects: [],
          links: [],
        }),
      );
      expect(
        (yield* withStore(offlineAttribution(environmentId, week)))?.buckets[0]?.ownership,
      ).toEqual({ kind: "assigned", subjectKey: "thread:chat" });
      yield* database.clearCacheKind(environmentId, "pull-request");
      expect((yield* database.inspectCaches)[0]).toMatchObject({ kind: "usage", recordCount: 2 });
      const hourly = {
        ...input,
        resolution: "hour" as const,
        sinceDay: UsageDay.make("2026-12-29"),
        sinceTime: "2026-12-29T09:00:00Z",
        untilTime: "2026-12-30T09:00:00Z",
      };
      yield* withStore(
        usagePersistence.summary.save(environmentId, JSON.stringify(["summary", hourly]), {
          ...summary,
          sinceDay: hourly.sinceDay,
          buckets: [{ ...bucket, hourStart: "2026-12-30T08:00:00Z" }],
        }),
      );
      expect(
        (yield* withStore(
          offlineSummary(environmentId, {
            ...hourly,
            sinceTime: "2026-12-29T09:15:00Z",
            untilTime: "2026-12-30T09:15:00Z",
          }),
        ))?.buckets,
      ).toEqual([{ ...bucket, hourStart: "2026-12-30T08:00:00Z" }]);
      yield* database.clearEnvironmentCache(environmentId);
      expect(yield* withStore(offlineSummary(environmentId, week))).toBeNull();
    }),
  );

  it.effect("restores saved records and clears them with the environment", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => sqliteDatabase());
      const database = yield* MobileDatabase.make;
      yield* database.saveCache(environmentId, "pull-request", "v1:list", 1, '{"entries":[]}');
      yield* database.saveCache(otherEnvironment, "pull-request", "v1:list", 1, "other");
      expect(yield* database.loadCache(environmentId, "pull-request", "v1:list")).toEqual(
        Option.some('{"entries":[]}'),
      );
      yield* database.clearEnvironmentCache(environmentId);
      expect((yield* database.loadCache(environmentId, "pull-request", "v1:list"))._tag).toBe(
        "None",
      );
      expect((yield* database.loadCache(otherEnvironment, "pull-request", "v1:list"))._tag).toBe(
        "Some",
      );
    }),
  );

  it.effect(
    "trims pull-request caches by expiry, count, and UTF-8 bytes without touching other scopes",
    () =>
      Effect.gen(function* () {
        const sqlite = yield* Effect.promise(() => sqliteDatabase());
        const database = yield* MobileDatabase.make;
        const now = 1_700_000_000_000;
        using _now = vi.spyOn(Date, "now").mockReturnValue(now);

        const insert = sqlite.prepare(
          `INSERT INTO client_cache (environment_id, kind, cache_key, schema_version, payload, updated_at)
         VALUES (?, ?, ?, 1, ?, ?)`,
        );
        // 30-day expired entry and other environment / kind entries that must be untouched.
        insert.run(
          environmentId,
          "pull-request",
          "expired",
          "old",
          now - 30 * 24 * 60 * 60_000 - 1,
        );
        insert.run(
          otherEnvironment,
          "pull-request",
          "other-env",
          "x".repeat(1024),
          now - 40 * 24 * 60 * 60_000,
        );
        insert.run(environmentId, "other-kind", "other-kind", "keep", now - 40 * 24 * 60 * 60_000);

        // Fill 8 entries of 4 MiB each using 4-byte UTF-8 emojis (1,048,576 code points = 4 MiB)
        // plus tied timestamps to exercise deterministic `ORDER BY updated_at DESC, cache_key` eviction.
        const fourMibUtf8 = "😀".repeat(1024 * 1024);
        for (let index = 0; index < 8; index += 1) {
          insert.run(environmentId, "pull-request", `patch-${index}`, fourMibUtf8, now - 1_000);
        }

        // Adding a newest entry pushes total over 32 MiB, evicting the expired entry and `patch-7` (highest key on tie).
        yield* database.saveCache(environmentId, "pull-request", "newest", 1, "ok");

        const remaining = (
          sqlite
            .prepare(
              "SELECT cache_key FROM client_cache WHERE environment_id = ? AND kind = 'pull-request' ORDER BY cache_key",
            )
            .all(environmentId) as Array<{ readonly cache_key: string }>
        ).map((row) => row.cache_key);

        expect(remaining).toEqual([
          "newest",
          "patch-0",
          "patch-1",
          "patch-2",
          "patch-3",
          "patch-4",
          "patch-5",
          "patch-6",
        ]);

        // Verify other environment and other kind rows survived intact.
        const untouched = sqlite
          .prepare(
            "SELECT COUNT(*) AS count FROM client_cache WHERE environment_id = ? OR kind = ?",
          )
          .get(otherEnvironment, "other-kind") as { readonly count: number };
        expect(untouched.count).toBe(2);

        // Verify 256-row cap with small entries.
        sqlite.exec(
          `DELETE FROM client_cache WHERE environment_id = '${environmentId}' AND kind = 'pull-request'`,
        );
        for (let index = 0; index < 257; index += 1) {
          insert.run(
            environmentId,
            "pull-request",
            `row-${String(index).padStart(3, "0")}`,
            "x",
            now - 1_000,
          );
        }
        yield* database.saveCache(environmentId, "pull-request", "row-top", 1, "x");
        const countRow = sqlite
          .prepare(
            "SELECT COUNT(*) AS count FROM client_cache WHERE environment_id = ? AND kind = 'pull-request'",
          )
          .get(environmentId) as { readonly count: number };
        expect(countRow.count).toBe(256);
      }),
  );

  it.effect("skips schema migration on reopen once user_version is current", () =>
    Effect.gen(function* () {
      const { DatabaseSync } = yield* Effect.promise(() => import("node:sqlite"));
      const sqlite = new DatabaseSync(":memory:");
      sqlite.exec("PRAGMA user_version = 1");
      const withExclusiveTransactionAsync = vi.fn(
        async (run: (transaction: unknown) => Promise<void>) => {
          await run(database);
        },
      );
      const database = {
        execAsync: async (sql: string) => {
          sqlite.exec(sql);
        },
        runAsync: async (sql: string, ...args: Array<string | number>) =>
          sqlite.prepare(sql).run(...args),
        getFirstAsync: async (sql: string, ...args: Array<string | number>) =>
          sqlite.prepare(sql).get(...args),
        getAllAsync: async (sql: string, ...args: Array<string | number>) =>
          sqlite.prepare(sql).all(...args),
        withExclusiveTransactionAsync,
        closeAsync: async () => undefined,
      };
      openDatabaseAsync.mockResolvedValueOnce(database).mockResolvedValueOnce(database);

      const first = yield* MobileDatabase.make;
      yield* first.saveCache(environmentId, "shell", "snapshot", 1, '{"ok":true}');
      expect(withExclusiveTransactionAsync).toHaveBeenCalledTimes(1);

      const reopened = yield* MobileDatabase.make;
      expect(withExclusiveTransactionAsync).toHaveBeenCalledTimes(1);
      expect(yield* reopened.loadCache(environmentId, "shell", "snapshot")).toEqual(
        Option.some('{"ok":true}'),
      );
      sqlite.close();
    }),
  );
});
