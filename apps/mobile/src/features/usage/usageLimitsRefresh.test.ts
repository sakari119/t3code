import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderResetCredits } from "@t3tools/contracts/providerUsageLimits";
import { dueForReset, resetTargets } from "./resetCreditSchedule";
import { activeLimitInput } from "./threadLimitUsage";
import { environmentIdsKey } from "@t3tools/client-runtime/state/usage";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

type RefreshResult = AsyncResult.AsyncResult<void, string>;

it("uses the exact active reset window for thread usage, including partial hours", () => {
  const window = {
    id: "session",
    kind: "session",
    label: "Session",
    usedPercent: 20,
    windowDurationMins: 300,
    resetsAt: "2026-12-25T10:13:00+11:00",
  } as const;
  const now = Date.parse("2026-12-24T22:00:00Z");
  expect(activeLimitInput(window, now)).toMatchObject({
    sinceTime: "2026-12-24T18:13:00.000Z",
    untilTime: "2026-12-24T23:13:00.000Z",
  });
  expect(activeLimitInput(window, Date.parse(window.resetsAt))).toBeNull();
  expect(activeLimitInput(window, now - 5 * 3600000)).toBeNull();
  expect(activeLimitInput({ ...window, windowDurationMins: 0 }, now)).toBeNull();
});

it("permits a scheduled reset only in the last five minutes of the selected grant", () => {
  const now = Date.parse("2026-12-24T00:00:00Z");
  const expiry = now + 300000;
  expect(dueForReset(expiry, now - 1)).toBe(false);
  expect(dueForReset(expiry, now)).toBe(true);
  expect(dueForReset(expiry, expiry - 1)).toBe(true);
  expect(dueForReset(expiry, expiry)).toBe(false);
  const targets = (resetCredits: ServerProviderResetCredits) =>
    resetTargets(
      {
        key: "a",
        driver: ProviderDriverKind.make("claudeAgent"),
        email: undefined,
        displayName: null,
        environments: [],
        plan: undefined,
        sourceLabel: null,
        accentColor: undefined,
        limits: { windows: [], checkedAt: new Date(now).toISOString(), resetCredits },
        redeem: {
          environmentId: EnvironmentId.make("local"),
          input: { instanceId: ProviderInstanceId.make("claude") },
        },
      },
      now,
    );
  const grant = {
    creditId: "weekly",
    availableCount: 2,
    label: "Weekly",
    description: "Weekly reset",
    expiresAt: new Date(expiry).toISOString(),
  };
  const selected = targets({ availableCount: 2, options: [grant] })[0]!;
  expect(selected.input).toEqual({ instanceId: "claude", creditId: "weekly" });
  for (const change of [
    { creditId: "replacement" },
    { availableCount: 1 },
    { expiresAt: new Date(expiry + 1000).toISOString() },
  ]) {
    expect(targets({ availableCount: 2, options: [{ ...grant, ...change }] })[0]?.id).not.toBe(
      selected.id,
    );
  }
  expect(targets({ availableCount: 1, nextExpiresAt: grant.expiresAt })).toEqual([]);
  expect(targets({ availableCount: 0, options: [grant] })).toEqual([]);
  expect(
    targets({ availableCount: 1, options: [{ ...grant, expiresAt: new Date(now).toISOString() }] }),
  ).toEqual([]);
});

const state = vi.hoisted(() => ({
  refresh: (_environmentId: string): Promise<RefreshResult> => {
    throw new Error("refresh not set up");
  },
  fresh: [] as Array<boolean | undefined>,
}));
vi.mock("../../state/server", async () => {
  const Effect = await import("effect/Effect");
  return {
    serverEnvironment: {
      refreshProviders: {
        label: "refresh providers",
        run: (
          _registry: unknown,
          input: {
            readonly environmentId: string;
            readonly input?: { readonly limitsOnly?: boolean; readonly fresh?: boolean };
          },
        ) => {
          expect(input.input?.limitsOnly).toBe(true);
          state.fresh.push(input.input?.fresh);
          return Effect.promise(() => state.refresh(input.environmentId)).pipe(
            Effect.flatMap((result) =>
              result._tag === "Failure" ? Effect.failCause(result.cause) : Effect.void,
            ),
          );
        },
      },
    },
  };
});

import { limitsRefreshFailuresAtom, refreshEnvironmentLimits } from "./usageLimitsRefresh";

const success: RefreshResult = AsyncResult.success(undefined);
const failure: RefreshResult = AsyncResult.failure(Cause.fail("offline"));

function setup(refresh: (environmentId: string) => Promise<RefreshResult>) {
  state.refresh = refresh;
  const registry = AtomRegistry.make();
  return {
    registry,
    failures: (ids: readonly EnvironmentId[]) => {
      const atom = limitsRefreshFailuresAtom(environmentIdsKey(ids));
      registry.mount(atom);
      return registry.get(atom);
    },
  };
}

it("skips an automatic refresh inside the throttle window without touching the outcome", async () => {
  const a = EnvironmentId.make("mobile-limits-throttle");
  const { registry, failures } = setup(() => Promise.resolve(failure));
  failures([a]);
  await refreshEnvironmentLimits(registry, a);
  expect(failures([a])).toEqual([a]);
  state.refresh = () => Promise.resolve(success);
  await refreshEnvironmentLimits(registry, a, { automatic: true });
  expect(failures([a])).toEqual([a]);
  await refreshEnvironmentLimits(registry, a);
  expect(failures([a])).toEqual([]);
  // Only the user's refreshes reached the server, and each asked providers to read again.
  expect(state.fresh).toEqual([true, true]);
});
