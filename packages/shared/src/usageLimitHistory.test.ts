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
  startOfLocalDay,
} from "./usageLimitHistory.ts";

const HOUR = 60 * 60 * 1000;
const MIN15 = 15 * 60 * 1000;

/** A local-time anchor so day boundaries match the helpers in any time zone. */
const day0 = startOfLocalDay(new Date(2026, 10, 20, 12).getTime());
const at = (day: number, hour: number, minute = 0) =>
  addLocalDays(day0, day) + hour * HOUR + minute * 60 * 1000;

describe("quota forecast", () => {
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
      { usedPercent: 90, resetsAtMs: now + HOUR, windowDurationMins: 120 },
      { hours: 3, multiplier: 1, horizonMs: 4 * HOUR },
    );
    expect(forecast?.ratePerHour).toBe(10);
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
    const current = { usedPercent: 30, resetsAtMs: now + HOUR };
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
