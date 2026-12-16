// @effect-diagnostics globalDate:off -- Fixtures are local calendar times, matching the helpers under test.
import { describe, expect, it } from "vite-plus/test";

import {
  addLocalDays,
  averageDailyUsage,
  consumptionSlices,
  dailyUsage,
  hourlyUsage,
  hourOfDayProfile,
  levelSlots,
  type LimitHistoryPoint,
  projectLimit,
  forecastQuota,
  quotaDrainPerHour,
  quotaHistorySegments,
  startOfLocalDay,
  sumQuotaSeries,
  quotaPacePoints,
  quotaGraphSample,
  observedQuotaConsumption,
  type QuotaGraphHistory,
} from "./usageLimitHistory.ts";
import { estimateQuotaActivity, type QuotaActivityHour } from "./usageQuotaAttribution.ts";

const HOUR = 60 * 60 * 1000;
const MIN15 = 15 * 60 * 1000;

describe("quota graph inspection and calibration", () => {
  const history: QuotaGraphHistory = {
    segments: [
      {
        kind: "reading",
        points: [
          { atMs: 0, usedPercent: 0 },
          { atMs: HOUR, usedPercent: 2 },
        ],
      },
      {
        kind: "gap",
        points: [
          { atMs: HOUR, usedPercent: 2 },
          { atMs: 2 * HOUR, usedPercent: 4 },
        ],
      },
      {
        kind: "reading",
        points: [
          { atMs: 2 * HOUR, usedPercent: 4 },
          { atMs: 3 * HOUR, usedPercent: 0 },
        ],
      },
    ],
    resets: [3 * HOUR],
    forecast: null,
  };
  it("interpolates the plotted value and never turns a gap or reset into measured consumption", () => {
    expect(quotaGraphSample(history, HOUR / 2)).toMatchObject({
      kind: "reading",
      usedPercent: 1,
      drainPerHour: 2,
    });
    expect(quotaGraphSample(history, 1.5 * HOUR)).toEqual({ kind: "gap", atMs: 1.5 * HOUR });
    expect(quotaGraphSample(history, 4 * HOUR)).toEqual({ kind: "missing", atMs: 4 * HOUR });
    expect(observedQuotaConsumption(history, 0, HOUR)).toBe(2);
    expect(observedQuotaConsumption(history, 0, 2 * HOUR)).toBeNull();
    expect(observedQuotaConsumption(history, 2 * HOUR, 3 * HOUR)).toBeNull();
  });
  it("keeps an unseen quota increase in the residual and excludes incomplete or mismatched data", () => {
    const hours = new Map<number, QuotaActivityHour>();
    for (let index = 0; index <= 8; index++)
      hours.set(index * HOUR, {
        atMs: index * HOUR,
        total: { tokens: 100, costUsd: 1, unpricedTokens: 0 },
        unassigned: { tokens: 0, costUsd: 0, unpricedTokens: 0 },
        projects: new Map(),
        chats: new Map(),
      });
    const series: QuotaGraphHistory = {
      segments: [
        {
          kind: "reading",
          points: Array.from({ length: 10 }, (_, index) => ({
            atMs: index * HOUR,
            usedPercent: index < 9 ? index * 2 : 26,
          })),
        },
      ],
      resets: [],
      forecast: null,
    };
    const input = {
      hours,
      history: series,
      atMs: 8 * HOUR,
      now: 10 * HOUR,
      scopeEligible: true,
      partial: false,
    };
    expect(estimateQuotaActivity(input)).toMatchObject({
      kind: "estimate",
      samples: 8,
      quotaPerUsd: 2,
      consumed: 10,
      predicted: 2,
      residual: 8,
    });
    expect(estimateQuotaActivity({ ...input, scopeEligible: false })).toEqual({
      kind: "unavailable",
      reason: "scope",
    });
    expect(estimateQuotaActivity({ ...input, partial: true })).toEqual({
      kind: "unavailable",
      reason: "partial",
    });
    expect(
      estimateQuotaActivity({
        ...input,
        history: {
          ...series,
          members: [series, { ...series, segments: [] }],
        },
      }),
    ).toEqual({ kind: "unavailable", reason: "history" });
    const reportedHours = new Map(hours);
    reportedHours.set(input.atMs, {
      ...hours.get(input.atMs)!,
      total: {
        tokens: 100,
        costUsd: 0,
        reportedCostUsd: 1,
        unpricedTokens: 0,
      },
    });
    expect(estimateQuotaActivity({ ...input, hours: reportedHours })).toEqual({
      kind: "unavailable",
      reason: "unpriced",
    });
    expect(estimateQuotaActivity({ ...input, now: 8.5 * HOUR })).toEqual({
      kind: "unavailable",
      reason: "current",
    });
    expect(
      estimateQuotaActivity({ ...input, history: { ...series, resets: [8.5 * HOUR] } }),
    ).toEqual({ kind: "unavailable", reason: "history" });
  });
});

/** A local-time anchor so day boundaries match the helpers in any time zone. */
const day0 = startOfLocalDay(new Date(2026, 10, 20, 12).getTime());
const at = (day: number, hour: number, minute = 0) =>
  addLocalDays(day0, day) + hour * HOUR + minute * 60 * 1000;

describe("quota forecast", () => {
  it("adds subscriptions at shared times and preserves each reset", () => {
    const first = [
      { atMs: 0, usedPercent: 20 },
      { atMs: 10, usedPercent: 40 },
      { atMs: 10, usedPercent: 0 },
      { atMs: 20, usedPercent: 20 },
    ];
    const second = [
      { atMs: 0, usedPercent: 50 },
      { atMs: 5, usedPercent: 60 },
      { atMs: 20, usedPercent: 90 },
    ];
    expect(sumQuotaSeries([first, second])).toEqual([
      { atMs: 0, usedPercent: 70 },
      { atMs: 5, usedPercent: 90 },
      { atMs: 10, usedPercent: 110 },
      { atMs: 10, usedPercent: 70 },
      { atMs: 20, usedPercent: 110 },
    ]);
    expect(sumQuotaSeries([first, []])).toEqual([]);
    expect(sumQuotaSeries([first, second.slice(1)])[0]).toEqual({ atMs: 5, usedPercent: 90 });
    expect(
      quotaPacePoints(
        { windowDurationMins: 120, resetsAt: new Date(2 * HOUR).toISOString() },
        0,
        3 * HOUR,
      ),
    ).toEqual([
      { atMs: 0, usedPercent: 0 },
      { atMs: 2 * HOUR, usedPercent: 100 },
      { atMs: 2 * HOUR, usedPercent: 0 },
      { atMs: 3 * HOUR, usedPercent: 50 },
    ]);
  });

  it("anchors pace to early resets and clips partial intervals", () => {
    const window = { windowDurationMins: 240, resetsAt: new Date(9 * HOUR).toISOString() };
    expect(quotaPacePoints(window, 2 * HOUR, 10 * HOUR, [HOUR, 3 * HOUR, 5 * HOUR])).toEqual([
      { atMs: 2 * HOUR, usedPercent: 50 },
      { atMs: 3 * HOUR, usedPercent: 100 },
      { atMs: 3 * HOUR, usedPercent: 0 },
      { atMs: 5 * HOUR, usedPercent: 100 },
      { atMs: 5 * HOUR, usedPercent: 0 },
      { atMs: 9 * HOUR, usedPercent: 100 },
      { atMs: 9 * HOUR, usedPercent: 0 },
      { atMs: 10 * HOUR, usedPercent: 25 },
    ]);
  });

  it("uses observed consumption and resets without counting the reset as drain", () => {
    const now = at(0, 12);
    const points: LimitHistoryPoint[] = [
      [now - 2 * HOUR, 40, now - HOUR],
      [now - HOUR, 0, now + HOUR],
      [now, 20, now + HOUR],
    ];
    const forecast = forecastQuota(
      points,
      now,
      { atMs: now, usedPercent: 90, resetsAtMs: now + HOUR, windowDurationMins: 120 },
      { hours: 3, multiplier: 1, horizonMs: 4 * HOUR },
    );
    expect(forecast?.drainPerHour).toBe(10);
    // Later windows follow this window's average: 90% in its first hour.
    expect(forecast?.pacePerHour).toBe(90);
    expect(forecast?.emptyAtMs).toBe(now + HOUR);
    expect(forecast?.resets).toEqual([now + HOUR, now + 3 * HOUR]);
    expect(
      forecast?.points
        .filter((point) => point.atMs === now + HOUR)
        .map((point) => point.usedPercent),
    ).toEqual([100, 0]);
  });

  it("requires enough readings and supports a stop-now scenario", () => {
    const now = at(0, 12);
    const current = { atMs: now, usedPercent: 30, resetsAtMs: now + HOUR };
    expect(
      forecastQuota([], now, current, { hours: 6, multiplier: 1, horizonMs: 3 * HOUR }),
    ).toBeNull();
    const stopped = forecastQuota([], now, current, {
      hours: 6,
      multiplier: 0,
      horizonMs: 3 * HOUR,
    });
    expect(stopped?.emptyAtMs).toBeNull();
    expect(stopped?.points.at(-1)?.usedPercent).toBe(0);
    const monthly = forecastQuota([], now, current, {
      hours: 6,
      multiplier: 0,
      horizonMs: 30 * 24 * HOUR,
    });
    expect(monthly?.points.at(-1)?.atMs).toBe(now + 30 * 24 * HOUR);
  });

  it("measures drain up to the live reading, and reports idle time as zero", () => {
    const now = at(0, 12);
    const reset = now + 24 * HOUR;
    // 15-minute buckets end before now; the live reading closes the last hour.
    const points: LimitHistoryPoint[] = [
      [now - 75 * 60_000, 50, reset],
      [now - 45 * 60_000, 52, reset],
      [now - 15 * 60_000, 54, reset],
      [now - 5 * 60_000, 56, reset],
    ];
    // Half of the first 2% falls inside the hour, then 2% and 2%.
    expect(quotaDrainPerHour(points, now, 1)).toBeCloseTo(5, 5);
    const idle: LimitHistoryPoint[] = Array.from({ length: 30 }, (_, index) => [
      now - (29 - index) * MIN15,
      94,
      reset,
    ]);
    expect(quotaDrainPerHour(idle, now, 6)).toBe(0);
    // Readings that start inside the span must cover half of it, and gaps over a day are unknown.
    expect(quotaDrainPerHour(points.slice(-2), now, 1)).toBeNull();
    expect(
      quotaDrainPerHour(
        [
          [now - 30 * HOUR, 10, reset],
          [now - HOUR, 60, reset],
        ],
        now,
        6,
      ),
    ).toBeNull();
  });

  it("uses the window average after a reset instead of repeating an idle drain", () => {
    const now = at(0, 12);
    const week = 7 * 24 * 60;
    const reset = now + 12 * HOUR;
    const idle: LimitHistoryPoint[] = Array.from({ length: 25 }, (_, index) => [
      now - (24 - index) * MIN15,
      93,
      reset,
    ]);
    const forecast = forecastQuota(
      idle,
      now,
      { atMs: now, usedPercent: 93, resetsAtMs: reset, windowDurationMins: week },
      { hours: 6, multiplier: 1, horizonMs: 7 * 24 * HOUR },
    );
    expect(forecast?.drainPerHour).toBe(0);
    expect(forecast?.pacePerHour).toBeCloseTo(93 / 156, 5);
    expect(forecast?.resets).toEqual([reset]);
    const end = forecast!.points.at(-1)!;
    expect(end.atMs).toBe(now + 7 * 24 * HOUR);
    // 156 hours of the next window at this window's average use it up the same way again.
    expect(end.usedPercent).toBeCloseTo(93, 5);
    // Without a window length the next window is unknown, so the line ends at the reset.
    const unknown = forecastQuota(
      idle,
      now,
      { atMs: now, usedPercent: 93, resetsAtMs: reset },
      { hours: 6, multiplier: 1, horizonMs: 7 * 24 * HOUR },
    );
    expect(unknown?.points.at(-1)).toEqual({ atMs: reset, usedPercent: 0 });
  });
});

describe("quotaHistorySegments", () => {
  it("bridges missing readings as gaps and drops to zero at a reset", () => {
    const start = at(0, 0);
    const firstReset = start + 3 * HOUR;
    const points: LimitHistoryPoint[] = [
      [start - HOUR, 20, firstReset],
      [start + 15 * 60_000, 22, firstReset],
      [start + 30 * 60_000, 25, firstReset],
      // Server offline for two hours, across the reset.
      [start + 4 * HOUR, 4, firstReset + 7 * 24 * HOUR],
      [start + 4 * HOUR + MIN15, 5, firstReset + 7 * 24 * HOUR],
    ];
    const { segments, resets } = quotaHistorySegments(points, start);
    expect(resets).toEqual([firstReset]);
    expect(segments.map((segment) => segment.kind)).toEqual(["gap", "reading", "gap", "reading"]);
    // The line starts at the last reading before the range, so it reaches the left edge.
    expect(segments[0]!.points[0]).toEqual({ atMs: start - HOUR, usedPercent: 20 });
    expect(segments[3]!.points.slice(0, 2)).toEqual([
      { atMs: firstReset, usedPercent: 25 },
      { atMs: firstReset, usedPercent: 0 },
    ]);
    expect(segments.at(-1)!.points.at(-1)).toEqual({
      atMs: start + 4 * HOUR + MIN15,
      usedPercent: 5,
    });
  });
});

describe("consumptionSlices", () => {
  it("counts increases and ignores flat readings", () => {
    const reset = at(7, 0);
    const points: LimitHistoryPoint[] = [
      [at(0, 9), 10, reset],
      [at(0, 9, 15), 10, reset],
      [at(0, 9, 30), 14, reset],
    ];
    expect(consumptionSlices(points)).toEqual([
      { startMs: at(0, 9, 15), endMs: at(0, 9, 30), percent: 4 },
    ]);
  });

  it("counts the new reading in full after a reset", () => {
    const points: LimitHistoryPoint[] = [
      [at(0, 9), 80, at(0, 10)],
      [at(0, 11), 5, at(0, 15)],
    ];
    expect(consumptionSlices(points).map((slice) => slice.percent)).toEqual([5]);
  });

  it("ignores small downward probe noise", () => {
    const reset = at(7, 0);
    const points: LimitHistoryPoint[] = [
      [at(0, 9), 40, reset],
      [at(0, 9, 15), 39.5, reset],
      [at(0, 9, 30), 41, reset],
    ];
    expect(consumptionSlices(points).map((slice) => slice.percent)).toEqual([1.5]);
  });
});

describe("dailyUsage and hourlyUsage", () => {
  const reset = at(30, 0);
  const points: LimitHistoryPoint[] = [
    [at(0, 8), 0, reset],
    [at(0, 10), 6, reset],
    [at(1, 8), 6, reset],
    [at(1, 9), 9, reset],
  ];

  it("sums usage per local day and marks days without readings", () => {
    const days = dailyUsage(points, at(2, 12), 3);
    expect(days.map((day) => day.dayStartMs)).toEqual([at(0, 0), at(1, 0), at(2, 0)]);
    expect(days.map((day) => Math.round(day.percent * 100) / 100)).toEqual([6, 3, 0]);
    expect(days.map((day) => day.hasData)).toEqual([true, true, false]);
    expect(averageDailyUsage(days)).toBe(4.5);
  });

  it("spreads usage across the hours between readings", () => {
    const hours = hourlyUsage(points, at(0, 0));
    expect(hours).toHaveLength(24);
    expect(hours[8]).toBeCloseTo(3);
    expect(hours[9]).toBeCloseTo(3);
    expect(hours[10]).toBe(0);
  });
});

describe("projectLimit", () => {
  it("uses the same-hour average from past days", () => {
    const reset = at(30, 0);
    const points: LimitHistoryPoint[] = [];
    // Three past days that each use 4% between 09:00 and 10:00.
    for (let day = 0; day < 3; day += 1) {
      points.push([at(day, 9), day * 4, reset], [at(day, 10), day * 4 + 4, reset]);
    }
    points.push([at(3, 8), 12, reset]);
    const profile = hourOfDayProfile(points, at(3, 8));
    expect(profile?.[9]).toBeCloseTo(4);

    const projection = projectLimit(points, at(3, 8), { horizonMs: 3 * HOUR });
    expect(projection?.method).toBe("profile");
    // Reset is far away, so the horizon applies: 08:00-11:00 adds the 09:00 hour only.
    expect(projection?.resetsAtMs).toBe(reset);
  });

  it("falls back to the recent rate and finds the run-out time", () => {
    const reset = at(0, 20);
    const points: LimitHistoryPoint[] = [];
    for (let step = 0; step <= 8; step += 1) {
      points.push([at(0, 8) + step * MIN15, 80 + step * 2.5, reset]);
    }
    const projection = projectLimit(points.slice(0, 5), at(0, 9));
    expect(projection?.method).toBe("recent");
    // At 90% and 10%/h, the limit is reached at 10:00, before the 20:00 reset.
    expect(projection?.runsOutAtMs).toBeCloseTo(at(0, 10), -3);
    expect(projection?.percentAtEnd).toBe(100);
  });

  it("returns a flat projection without enough data", () => {
    const projection = projectLimit([[at(0, 9), 20, at(0, 12)]], at(0, 9));
    expect(projection?.method).toBe("none");
    expect(projection?.percentAtEnd).toBe(20);
    expect(projection?.runsOutAtMs).toBeNull();
  });
});

describe("levelSlots", () => {
  it("keeps the latest reading per slot and leaves empty slots null", () => {
    const reset = at(7, 0);
    const slots = levelSlots(
      [
        [at(0, 0, 5), 10, reset],
        [at(0, 0, 20), 12, reset],
        [at(0, 1, 15), 15, reset],
        [at(1, 0, 5), 99, reset],
      ],
      at(0, 0),
    );
    expect(slots).toHaveLength(48);
    expect(slots.slice(0, 4)).toEqual([12, null, 15, null]);
  });
});

describe("rollover edge cases", () => {
  it("treats a small dip without a reset as noise, not a new window", () => {
    const reset = at(7, 0);
    const slices = consumptionSlices([
      [at(0, 8), 50, reset],
      [at(0, 9), 48.9, reset],
      [at(0, 10), 49.5, reset],
    ]);
    expect(slices.map((slice) => Math.round(slice.percent * 10) / 10)).toEqual([0.6]);
  });

  it("does not count a reset time that had already passed as a new window", () => {
    const stale = at(0, 7);
    const slices = consumptionSlices([
      [at(0, 8), 40, stale],
      [at(0, 9), 41, stale],
    ]);
    expect(slices.map((slice) => slice.percent)).toEqual([1]);
  });

  it("starts a new window's usage at its reset time", () => {
    const slices = consumptionSlices([
      [at(0, 23), 90, at(1, 0, 30)],
      [at(1, 2), 4, at(1, 5)],
    ]);
    expect(slices).toEqual([{ startMs: at(1, 0, 30), endMs: at(1, 2), percent: 4 }]);
    const days = dailyUsage(
      [
        [at(0, 23), 90, at(1, 0, 30)],
        [at(1, 2), 4, at(1, 5)],
      ],
      at(1, 12),
      2,
    );
    expect(days.map((day) => Math.round(day.percent * 100) / 100)).toEqual([0, 4]);
  });

  it("always advances the projection, ending at the reset", () => {
    const reset = at(3, 0);
    const points: LimitHistoryPoint[] = [];
    for (let step = 0; step <= 8; step += 1)
      points.push([at(0, 8) + step * MIN15, 10 + step * 0.1, reset]);
    const projection = projectLimit(points, at(0, 10));
    const times = projection?.points.map((point) => point.atMs) ?? [];
    expect(times.every((time, index) => index === 0 || time > times[index - 1]!)).toBe(true);
    expect(times.at(-1)).toBe(reset);
  });
});
