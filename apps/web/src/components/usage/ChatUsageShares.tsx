import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT, useLocale } from "gt-react";
import { useWorkspaceInterface } from "../../hooks/useWorkspaceInterface";
import { useUsageDetails } from "../../state/usageDetails";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { PROVIDER_PRESENTATION } from "./usageProviders";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";

export function ChatUsageShares({ threadRef }: { threadRef: ScopedThreadRef }) {
  const enabled = useWorkspaceInterface("chatUsageShares");
  return enabled ? <RecordedShares threadRef={threadRef} /> : null;
}

function RecordedShares({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const locale = useLocale();
  const { details, loading, partial } = useUsageDetails({ kind: "thread", ...threadRef });
  if (details.total.records === 0) return null;
  const percent = (part: number, total: number) =>
    total > 0
      ? new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(
          part / total,
        )
      : "?";
  return (
    <div className="flex shrink-0 items-center gap-2" data-chat-usage-shares>
      {details.providers.map((row) => {
        if (!row.provider) return null;
        const provider = PROVIDER_PRESENTATION[row.provider];
        const tokenShare = percent(row.totals.tokens, details.total.tokens);
        const costShare = percent(row.totals.costUsd, details.total.costUsd);
        return (
          <SharedTooltipTrigger
            key={row.key}
            render={
              <span
                className="flex items-center gap-1 text-3xs tabular-nums"
                role="img"
                aria-label={gt`${{ provider: provider.label }}: ${{ tokenShare }} tokens, ${{ costShare }} cost`}
              />
            }
            label={
              <div className="space-y-1">
                <p>{provider.label}</p>
                <p>{gt`Tokens: ${{ tokenShare }} · ${{ tokens: formatTokens(row.totals.tokens, locale) }}`}</p>
                <p>{gt`Cost: ${{ costShare }} · ${{ cost: formatUsd(row.totals.costUsd, locale) }}`}</p>
                {row.totals.unpricedTokens > 0 || partial || loading ? (
                  <p>{gt`Some usage is unavailable or unpriced.`}</p>
                ) : null}
              </div>
            }
          >
            <ProviderInstanceIcon
              driverKind={provider.driverKind}
              displayName={provider.label}
              iconClassName="size-3.5"
            />
            <span className="flex flex-col leading-3">
              <span>{tokenShare} T</span>
              <span className="text-muted-foreground">{costShare} $</span>
            </span>
          </SharedTooltipTrigger>
        );
      })}
    </div>
  );
}
