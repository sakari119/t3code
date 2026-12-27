import { codexResetDetails, resetSource } from "@t3tools/client-runtime/state/quotaResets";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react";
import { CircleHelpIcon, ExternalLinkIcon, RotateCwIcon } from "lucide-react";
import { createContext } from "react";
import { ensureLocalApi } from "../../localApi";
import { Button } from "../ui/button";
import { Popover, PopoverTrigger, PopoverPopup } from "../ui/popover";

type Forecast = NonNullable<ReturnType<typeof codexResetDetails>>;
export const ResetForecastContext = createContext<Forecast | null>(null);

export function ResetForecast({
  forecast,
  alert = false,
  at,
  now,
}: {
  readonly forecast: Forecast;
  readonly alert?: boolean;
  readonly at: number | undefined;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const { reference, peak, chance24, chance48, last, updated, watch } = forecast;
  const local = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const title = watch?.model
    ? gt`Model estimate`
    : alert
      ? gt`Codex reset alert`
      : gt`Estimated reset`;
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        aria-label={title}
        render={<Button size="xs" variant="ghost-muted" />}
      >
        <span className="inline-flex items-center gap-1 text-info-foreground tabular-nums">
          <RotateCwIcon className="size-3.5" />
          {alert && watch ? (
            <>
              {title} · {watch.score}% · {watch.expired ? gt`Expired` : gt`By`}{" "}
              {local.format(watch.at)}
            </>
          ) : at ? (
            formatDuration(at - now, m) +
            (forecast.score !== null ? " " + forecast.score + "%" : "")
          ) : (
            title
          )}
          <CircleHelpIcon className="size-3.5" />
        </span>
      </PopoverTrigger>
      <PopoverPopup width="md" side="top" align="end">
        <div className="space-y-3 px-4 text-xs text-muted-foreground">
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          {watch ? (
            <p className="font-medium text-foreground">
              {watch.score}% · {watch.expired ? gt`Expired` : gt`By`} {local.format(watch.at)}
            </p>
          ) : null}
          {at && at !== watch?.at ? (
            <p className="font-medium text-info-foreground">{local.format(at)}</p>
          ) : null}
          <p>
            {forecast.combined
              ? gt`Chance of a global reset or a new reset credit`
              : gt`Chance of a global reset`}
          </p>
          {chance24 !== null || chance48 !== null || forecast.chance7d !== null ? (
            <div className="grid grid-cols-2 gap-2">
              {[
                [24, chance24],
                [48, chance48],
                [168, forecast.chance7d],
              ].map(([hours, chance]) =>
                chance != null ? (
                  <div key={hours} className="rounded-lg bg-muted px-3 py-2">
                    {hours === 168 ? "7d" : hours + "h"}
                    <div className="text-lg font-semibold text-foreground tabular-nums">
                      {chance}%
                    </div>
                  </div>
                ) : null,
              )}
            </div>
          ) : null}
          {peak ? (
            <p>
              {gt`Historical peak`} · {local.formatRange(peak.from, peak.to)}
            </p>
          ) : null}
          {last ? (
            <p>
              {gt`Last global reset`} · {local.format(last)}
            </p>
          ) : null}
          {reference ? (
            <blockquote className="rounded-lg border border-border p-3">
              <Button
                size="xs"
                variant="link"
                onClick={() => void ensureLocalApi().shell.openExternal(reference.url)}
              >
                @{reference.author} <ExternalLinkIcon className="size-3" />
              </Button>
              {reference.at !== null ? <div>{local.format(reference.at)}</div> : null}
              {reference.quote ? (
                <p className="mt-1 break-words whitespace-pre-wrap text-foreground">
                  {reference.quote}
                </p>
              ) : null}
            </blockquote>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-1 border-t border-border pt-2">
            <Button
              size="xs"
              variant="link"
              onClick={() => void ensureLocalApi().shell.openExternal(resetSource)}
            >
              {new URL(resetSource).hostname} <ExternalLinkIcon className="size-3" />
            </Button>
            <span>
              {gt`Updated`} · {local.format(updated)}
            </span>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
