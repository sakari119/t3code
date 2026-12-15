import type { ServerProvider } from "@t3tools/contracts";
import { formatResetsIn, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { remainingPercent, type LimitPool } from "@t3tools/shared/usageLimits";
import { quotaPoolTotals } from "@t3tools/shared/usageLimitHistory";
import { msg, useGT, useLocale, useMessages } from "gt-react";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function ProviderQuotaRing({
  pool,
  provider,
  now,
  mode = "plans",
}: {
  readonly provider?: ServerProvider;
  readonly pool: LimitPool;
  readonly now: number;
  readonly mode?: "plans" | "windows";
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const remainingShare = (window: LimitPool["windows"][number]) => {
    const totals = quotaPoolTotals(window);
    return totals.capacity > 0 ? totals.remaining / totals.capacity : 0;
  };
  const window = pool.windows
    .filter((entry) => entry.members.length > 0)
    .sort((a, b) => remainingShare(a) - remainingShare(b))[0];
  if (!window && !provider) return null;
  const name =
    provider?.displayName ?? providerClients.get(pool.driver)?.label ?? String(pool.driver);
  const format = (value: number) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 0, style: "percent" }).format(
      value / 100,
    );
  const remaining = window ? Math.max(0, Math.min(100, remainingShare(window) * 100)) : 0;
  const label = window
    ? gt`${{ provider: name }}: ${{ remaining: format(remaining) }} remaining · ${{ window: window.label }}`
    : `${name} · ${(provider?.usageLimits && limitsNotice(provider.usageLimits, m)) ?? m(msg("No limits reported."))}`;
  const sector = window ? 100 / window.members.length : 0;
  const accountCount = new Set(
    pool.windows.flatMap((entry) => entry.members.map((member) => member.account.key)),
  ).size;
  const ringWindows = window && accountCount === 1 ? [window] : pool.windows;
  return (
    <SharedTooltipTrigger
      side="top"
      label={
        !window ? (
          label
        ) : (
          <div className="space-y-1">
            <p>{label}</p>
            {mode === "windows"
              ? pool.windows.map((entry) => (
                  <p
                    key={entry.id}
                  >{gt`${{ window: entry.label }}: ${{ remaining: format(remainingShare(entry) * 100) }} remaining`}</p>
                ))
              : null}
            {window.members.map((member, index) => (
              <p key={member.account.key} className="text-xs text-muted-foreground">
                {gt`Plan ${{ index: index + 1 }}: ${{ plan: member.account.plan ?? member.account.displayName ?? name }} · ${{ remaining: format(remainingPercent(member.window)) }} remaining`}
                {formatResetsIn(member.window, now, m)
                  ? ` · ${formatResetsIn(member.window, now, m)}`
                  : null}
              </p>
            ))}
            {window.columns.some((column) => column.window === null) ? (
              <p className="text-xs text-warning">{gt`Some plan limits are unavailable.`}</p>
            ) : null}
          </div>
        )
      }
      render={
        <Link
          to="/usage"
          aria-label={label}
          className="relative flex size-6 shrink-0 items-center justify-center rounded-full outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          data-provider-quota-ring
        >
          <svg viewBox="0 0 40 40" className="absolute inset-0 size-full -rotate-90" aria-hidden>
            {!window ? (
              <circle
                cx="20"
                cy="20"
                r="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeDasharray="4 4"
                className="text-muted-foreground"
              />
            ) : mode === "windows" ? (
              ringWindows.map((entry, index, entries) => {
                const left = Math.max(0, Math.min(100, remainingShare(entry) * 100));
                const r = 18 - index * (7 / Math.max(1, entries.length));
                const width = Math.min(2, 5 / entries.length);
                return (
                  <g key={entry.id}>
                    <circle
                      cx="20"
                      cy="20"
                      r={r}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={width}
                      opacity="0.15"
                    />
                    <circle
                      cx="20"
                      cy="20"
                      r={r}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={width}
                      pathLength="100"
                      strokeDasharray={`${left} 100`}
                    />
                  </g>
                );
              })
            ) : (
              <>
                <circle
                  cx="20"
                  cy="20"
                  r="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  className="text-muted-foreground/20"
                />
                <circle
                  cx="20"
                  cy="20"
                  r="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  pathLength="100"
                  strokeDasharray={`${remaining} ${100 - remaining}`}
                  className="text-foreground/80"
                />
                {window.members.length > 1
                  ? window.members.map((member, index) => {
                      const width = Math.max(0, sector - Math.min(2, sector * 0.15));
                      const fill = (width * remainingPercent(member.window)) / 100;
                      return (
                        <g key={member.account.key}>
                          <circle
                            cx="20"
                            cy="20"
                            r="14"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            pathLength="100"
                            strokeDasharray={`${width} ${100 - width}`}
                            strokeDashoffset={-sector * index}
                            className="text-muted-foreground/20"
                          />
                          <circle
                            cx="20"
                            cy="20"
                            r="14"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            pathLength="100"
                            strokeDasharray={`${fill} ${100 - fill}`}
                            strokeDashoffset={-sector * index}
                            className="text-foreground/60"
                          />
                        </g>
                      );
                    })
                  : null}
              </>
            )}
          </svg>
          <ProviderInstanceIcon
            driverKind={pool.driver}
            displayName={name}
            acpRegistryIconUrl={provider?.iconUrl}
            accentColor={provider?.accentColor}
            showBadge={Boolean(provider?.accentColor)}
            badgeContent="none"
            badgeClassName="-right-0.5 -bottom-0.5 size-1.5 min-w-1.5 px-0"
            iconClassName="size-3"
          />
        </Link>
      }
    />
  );
}
