import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as UsageLimitHistory from "./UsageLimitHistory.ts";

/** 2026-11-27T12:00:00.000Z */
const NOW_MS = 1_795_780_800_000;
const BUCKET_MS = 15 * 60 * 1000;
/** Two hours earlier: inside the read window and the 90-day pruning cutoff. */
const LOGGED_AT = "2026-11-27T10:00:00.000Z";
const LOGGED_AT_MS = NOW_MS - 2 * 60 * 60 * 1000;

const claude = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  usageLimits: {
    checkedAt: "2026-11-27T12:00:00.000Z",
    windows: [
      {
        id: "seven_day",
        kind: "weekly",
        label: "Weekly",
        usedPercent: 40,
        windowDurationMins: 10080,
        resetsAt: "2026-11-28T09:00:00.000Z",
      },
    ],
  },
} as unknown as ServerProvider;

const codexLogLine = `[${LOGGED_AT}] NTIVE: ${JSON.stringify({
  provider: "codex",
  providerSessionId: "provider-session:provider-instance:codex:shared",
  event: {
    payload: {
      method: "account/rateLimits/updated",
      params: {
        rateLimits: {
          limitId: "codex",
          primary: { usedPercent: 49, windowDurationMins: 10080, resetsAt: 1794989584 },
          secondary: null,
        },
      },
    },
  },
})}\n`;

/** Writes a provider log before the service starts, so the first-run seed can find it. */
const layerSeededLogs = Layer.effectDiscard(
  Effect.gen(function* () {
    const { providerLogsDir } = yield* ServerConfig.ServerConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fileSystem.makeDirectory(providerLogsDir, { recursive: true });
    yield* fileSystem.writeFileString(
      path.join(providerLogsDir, "events._global.log"),
      codexLogLine,
    );
  }),
);

const layerTest = UsageLimitHistory.layer.pipe(
  Layer.provide(layerSeededLogs),
  Layer.updateService(ProviderRegistry.ProviderRegistry, (registry) => ({
    ...registry,
    getProviders: Effect.succeed([claude]),
    streamChanges: Stream.empty,
  })),
  Layer.provide(ProviderRegistry.layerEmpty),
  Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-usage-limit-history-" })),
  Layer.provideMerge(NodeServices.layer),
);

describe("UsageLimitHistory", () => {
  it.effect("records current limits and seeds history from provider logs", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const result = yield* Effect.gen(function* () {
        const history = yield* UsageLimitHistory.UsageLimitHistory;
        return yield* history.read({ days: 90 });
      }).pipe(Effect.provide(layerTest));

      expect(result.bucketMinutes).toBe(15);
      const byKey = new Map(
        result.series.map((series) => [`${series.instanceId}/${series.windowId}`, series]),
      );
      expect(byKey.get("claudeAgent/seven_day")).toMatchObject({
        windowKind: "weekly",
        points: [[NOW_MS, 40, Date.parse("2026-11-28T09:00:00.000Z")]],
      });
      expect(byKey.get("codex/primary")?.points).toEqual([
        [Math.floor(LOGGED_AT_MS / BUCKET_MS) * BUCKET_MS, 49, 1794989584 * 1000],
      ]);
    }),
  );
});
