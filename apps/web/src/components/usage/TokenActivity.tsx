import { useGT, useLocale } from "gt-react";
import { useState } from "react";
import { CalendarDaysIcon } from "lucide-react";
import { formatCount, formatDayShort, formatTokens } from "@t3tools/shared/usageFormat";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useUsage } from "../../state/usage";
import { useHiddenUsageProviders } from "./usagePagePreferences";
import {
  CALENDAR_WEEKS,
  tokenCalendarDays,
  tokenCalendarWindow,
} from "@t3tools/shared/tokenCalendar";

type Cells = ReturnType<typeof tokenCalendarDays>;

export function useActivityUsage(
  selected?: Parameters<typeof useUsage>[1],
  hidden?: Parameters<typeof useUsage>[2],
) {
  const minute = useNowMinute();
  const now = new Date(minute + ":00Z");
  const window = tokenCalendarWindow(now);
  const defaults = useHiddenUsageProviders();
  const hiddenProviders = hidden ?? defaults;
  const usage = useUsage(window, selected, hiddenProviders);
  const cells = tokenCalendarDays(window, usage.merged.daily);
  return { usage, cells, window, now: now.getTime(), hiddenProviders };
}

function cellColor(intensity: number) {
  if (!intensity) return "var(--muted-foreground)";
  return `color-mix(in oklab, #1663ff, white ${Math.round(intensity ** 2 * 96)}%)`;
}

const HEADER_CELL_SIZE = 6;
const HEADER_CELL_STEP = HEADER_CELL_SIZE + 1;

export function SearchTokenGrid() {
  const { cells } = useActivityUsage();
  return (
    <div
      aria-hidden="true"
      data-stage-art="token-activity"
      className="pointer-events-none absolute right-0 top-0 z-0 select-none"
      style={{
        maskImage: "linear-gradient(to bottom, black 45%, #0003 100%)",
      }}
    >
      <svg
        className="block"
        width={CALENDAR_WEEKS * HEADER_CELL_STEP}
        height={7 * HEADER_CELL_STEP - 1}
        style={{
          maskImage: "linear-gradient(110deg, transparent 5%, #0005 35%, #000b 84%, #0007)",
        }}
      >
        {cells.map(({ day, intensity }, index) => (
          <rect
            key={day}
            x={Math.floor(index / 7) * HEADER_CELL_STEP}
            y={(index % 7) * HEADER_CELL_STEP}
            width={HEADER_CELL_SIZE}
            height={HEADER_CELL_SIZE}
            fill={intensity ? cellColor(intensity) : "#214473"}
            opacity={intensity ? 0.47 + intensity * 0.53 : 0.26}
          />
        ))}
      </svg>
    </div>
  );
}

export function TokenActivity({ cells }: { readonly cells: Cells }) {
  const gt = useGT();
  const locale = useLocale();
  const [active, setActive] = useState<string | null>(null);
  const total = cells.reduce((sum, cell) => sum + cell.tokens, 0);
  const highlighted = cells.find((cell) => cell.day === active);
  const focusDay = highlighted?.day ?? cells.at(-1)?.day;
  const month = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
  const detail = (cell: Cells[number]) =>
    `${formatDayShort(cell.day, locale)} · ${formatCount(cell.tokens, locale)} ${gt`tokens`}`;
  return (
    <section className="flex min-w-0 flex-col justify-between gap-2 rounded-xl border border-border/60 bg-card p-3">
      <h2 className="flex items-center gap-1.5 text-xs font-medium">
        <CalendarDaysIcon className="size-3.5 text-muted-foreground" />
        {gt`Activity`}
        <span className="ms-auto text-muted-foreground tabular-nums">
          {formatTokens(total, locale)} {gt`tokens`}
        </span>
      </h2>
      <div className="mx-auto w-full max-w-md">
        <div aria-hidden="true" className="relative mb-1 h-3 text-3xs text-muted-foreground">
          {cells.map(({ day }, i) =>
            day.endsWith("-01") && i < cells.length - 14 ? (
              <span
                key={day}
                className="absolute"
                style={{ left: (Math.floor(i / 7) / CALENDAR_WEEKS) * 100 + "%" }}
              >
                {month.format(new Date(day))}
              </span>
            ) : null,
          )}
        </div>
        <div
          role="group"
          aria-label={gt`Daily processed tokens`}
          className="grid grid-flow-col grid-rows-7 gap-0.75"
          style={{ gridTemplateColumns: `repeat(${CALENDAR_WEEKS}, minmax(0,1fr))` }}
          onPointerLeave={(event) => {
            if (!event.currentTarget.contains(document.activeElement)) setActive(null);
          }}
          onBlur={() => setActive(null)}
        >
          {cells.map((cell, index) => (
            <button
              key={cell.day}
              type="button"
              aria-label={detail(cell)}
              tabIndex={focusDay === cell.day ? 0 : -1}
              className="aspect-square min-w-0 rounded-xs ring-inset hover:ring-1 hover:ring-foreground focus-visible:ring-1 focus-visible:ring-foreground"
              style={{
                backgroundColor: cell.tokens
                  ? cellColor(cell.intensity)
                  : "color-mix(in srgb, var(--muted-foreground) 15%, transparent)",
              }}
              onPointerEnter={() => setActive(cell.day)}
              onFocus={() => setActive(cell.day)}
              onClick={() => setActive(cell.day)}
              onKeyDown={(event) => {
                const step =
                  event.key === "ArrowLeft"
                    ? -7
                    : event.key === "ArrowRight"
                      ? 7
                      : event.key === "ArrowUp"
                        ? -1
                        : event.key === "ArrowDown"
                          ? 1
                          : 0;
                if (!step) return;
                event.preventDefault();
                const target = event.currentTarget.parentElement?.children[index + step];
                if (target instanceof HTMLButtonElement) target.focus();
              }}
            />
          ))}
        </div>
      </div>
      <div className="text-2xs text-muted-foreground tabular-nums">
        {highlighted
          ? detail(highlighted)
          : `${formatDayShort(cells[0]!.day, locale)} – ${formatDayShort(cells.at(-1)!.day, locale)}`}
      </div>
    </section>
  );
}

export function UsageActivityPanel({
  selected,
  hidden,
}: {
  selected: Parameters<typeof useUsage>[1];
  hidden: Parameters<typeof useUsage>[2];
}) {
  const { usage, cells } = useActivityUsage(selected, hidden);
  return usage.merged.records > 0 ? <TokenActivity cells={cells} /> : null;
}
