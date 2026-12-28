import { useGT, useLocale } from "gt-react";
import { ChartAreaIcon, MonitorIcon } from "lucide-react";
import { formatUsd, formatTokens } from "@t3tools/shared/usageFormat";
import { TokenActivity, useActivityUsage } from "./TokenActivity";
import { UsageLimitsSection } from "./UsageLimits";
import { UsageProviderChart } from "./UsageProviderChart";
import { providersWithUsage, PROVIDER_PRESENTATION } from "./usageProviders";

export default function HomeWidgets() {
  const gt = useGT();
  const locale = useLocale();
  const { usage, cells, window, now, hiddenProviders } = useActivityUsage();
  const { merged, environments } = usage;
  const connected = environments.filter((env) => env.isConnected).length;
  const days = cells.slice(-30).map((cell) => cell.day);
  const daily = merged.daily.filter((day) => day.day >= days[0]!);
  const cost = daily.reduce((total, day) => total + day.costUsd, 0);
  const providers = providersWithUsage(merged.providers).filter((provider) =>
    daily.some((day) => day.byProvider.has(provider)),
  );
  return (
    <div
      data-home-widgets=""
      className="@container mx-auto w-full max-w-(--chat-content-max-width) pb-8"
    >
      <div className="grid min-w-0 grid-cols-1 gap-2.5 @[34rem]:grid-cols-2">
        <UsageLimitsSection
          selectedEnvironmentIds={null}
          hiddenProviders={hiddenProviders}
          now={now}
          home
        />
        {merged.records > 0 ? (
          <>
            <TokenActivity cells={cells} />
            <section className="flex min-w-0 flex-col justify-between gap-2 rounded-xl border border-border/60 bg-card p-3">
              <h2 className="flex items-center gap-1.5 text-xs font-medium">
                <ChartAreaIcon className="size-3.5 text-muted-foreground" />
                {gt`Usage`}
                <span className="ms-auto text-muted-foreground tabular-nums">
                  {gt`30 days`}{" "}
                  {merged.costQuality.unpricedShare === 0 ? `· ${formatUsd(cost, locale)}` : null}
                </span>
              </h2>
              <div className="[--usage-plot-height:6.5rem]">
                <UsageProviderChart
                  providers={providers}
                  days={days}
                  daily={daily}
                  hours={[]}
                  hourly={[]}
                  metric="tokens"
                  referenceTime={undefined}
                  resolution="day"
                  timeZone={window.timeZone}
                  hour12={false}
                />
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-2xs text-muted-foreground">
                {providers.map((provider) => {
                  const tokens = daily.reduce(
                    (total, day) => total + (day.byProvider.get(provider)?.totalTokens ?? 0),
                    0,
                  );
                  const info = PROVIDER_PRESENTATION[provider];
                  return (
                    <span key={provider} className="flex items-center gap-1">
                      <span
                        className="size-1.5 rounded-full"
                        style={{ backgroundColor: info.color }}
                      />
                      {info.label} {formatTokens(tokens, locale)}
                    </span>
                  );
                })}
              </div>
            </section>
          </>
        ) : null}
        {environments.length > 0 ? (
          <section className="col-span-full flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border/60 bg-card px-3 py-2.5 text-xs">
            <h2 className="flex items-center gap-1.5 font-medium">
              <MonitorIcon className="size-3.5 text-muted-foreground" />
              {gt`Devices`}{" "}
              <span className="text-muted-foreground tabular-nums">
                {connected}/{environments.length}
              </span>
            </h2>
            {environments.map((env) => (
              <div className="flex min-w-0 items-center gap-1.5" key={env.environmentId}>
                <span
                  className={
                    env.isConnected
                      ? "size-1.5 shrink-0 rounded-full bg-success-foreground"
                      : "size-1.5 shrink-0 rounded-full bg-muted-foreground/50"
                  }
                />
                <span className="truncate">{env.label}</span>
                <span className="text-2xs text-muted-foreground">
                  {env.isConnected ? gt`Connected` : gt`Offline`}
                </span>
              </div>
            ))}
          </section>
        ) : null}
      </div>
    </div>
  );
}
