import { useAtomValue } from "@effect/atom-react";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  ServerProviderUsageWindow,
  UsageLimitsReport,
} from "@t3tools/contracts/providerUsageLimits";
import type { UsageProviderKind, UsageSummaryInput } from "@t3tools/contracts/usage";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { useGT, useLocale } from "gt-react-native";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";
import { useNowMinuteMs } from "../../lib/clock";
import { activeLimitInput, threadLimitUsage } from "./threadLimitUsage";
import { UsageDetailsBars } from "./UsageDetailsBars";
import { SavedUsage } from "./SavedUsage";
import { usageView, useAllThreadUsage } from "./usageDetailsView";
import { AccountLimits } from "./UsageLimitsSection";
import { usageProviderKind } from "./usageProviders";

interface ThreadSelection {
  readonly threadId: ThreadId;
  readonly environmentId: EnvironmentId;
}

function WindowActivity({
  environmentId,
  threadId,
  provider,
  window,
  input,
}: ThreadSelection & {
  readonly provider: UsageProviderKind;
  readonly window: ServerProviderUsageWindow;
  readonly input: UsageSummaryInput;
}) {
  const gt = useGT();
  const locale = useLocale();
  const state = useAtomValue(
    usageView(JSON.stringify({ environmentIds: [environmentId], ...input })),
  );
  const { details, share } = threadLimitUsage(
    state.environments,
    environmentId,
    threadId,
    provider,
    window,
  );
  if (details.unavailable.length)
    return (
      <Text className="text-xs text-foreground-muted">
        {state.loading ? gt`Loading usage…` : gt`Recorded usage unavailable.`}
      </Text>
    );
  const partial = state.partial || details.missingChildren > 0;
  return (
    <View className="gap-1 rounded-xl bg-subtle px-3 py-2">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="shrink text-xs font-t3-medium text-foreground">{gt`Chat usage`}</Text>
        <Text className="text-xs font-t3-medium tabular-nums text-foreground">
          {formatTokens(details.total.tokens, locale)} {gt`Tokens`} ·{" "}
          {formatUsd(details.total.costUsd, locale)}
        </Text>
      </View>
      {partial ? (
        <Text className="text-xs text-foreground-muted">{gt`Partial usage`}</Text>
      ) : share !== null ? (
        <Text className="text-xs text-foreground-muted">{gt`${{ share: new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(share) }} of tokens`}</Text>
      ) : null}
      {state.saved[0] ? <SavedUsage at={state.saved[0].summary.readAt} /> : null}
      {details.total.unpricedTokens > 0 ? (
        <Text className="text-xs text-foreground-muted">{gt`${{ tokens: formatTokens(details.total.unpricedTokens, locale) }} unpriced tokens`}</Text>
      ) : null}
    </View>
  );
}

export function ThreadUsageSheet({
  threadId,
  environmentId,
  report,
  onClose,
}: ThreadSelection & {
  readonly report: UsageLimitsReport | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const now = useNowMinuteMs();
  const { state, details } = useAllThreadUsage({ environmentId, threadId }, now);
  return (
    <Sheet title={gt`Chat usage`} onClose={onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-3 px-4 pt-2 pb-8"
      >
        <Text className="text-xs text-foreground-muted">{gt`Limits apply to the account. Chat percentages show the share of recorded provider tokens in this environment.`}</Text>
        {report?.accounts.map((account) => {
          const provider = usageProviderKind(account.driver);
          const label = providerClients.get(account.driver)?.label ?? account.driver;
          return (
            <View key={account.id} className="rounded-2xl bg-grouped-card">
              <AccountLimits
                first
                driver={account.driver}
                accentColor={account.accentColor}
                label={label}
                instanceLabel={account.displayName ?? account.label}
                detail={account.plan}
                limits={account.limits}
                now={now}
                renderWindowUsage={(window) => {
                  const range = activeLimitInput(window, now);
                  return range && provider ? (
                    <WindowActivity
                      environmentId={environmentId}
                      threadId={threadId}
                      input={range}
                      window={window}
                      provider={provider}
                    />
                  ) : (
                    <Text className="text-xs text-foreground-muted">{gt`Recorded usage unavailable.`}</Text>
                  );
                }}
              />
            </View>
          );
        })}
        {!report?.accounts.length ? (
          <Text className="text-xs text-foreground-muted">{gt`Usage limits unavailable`}</Text>
        ) : null}
        <View className="rounded-2xl bg-grouped-card p-4">
          <Text className="text-sm font-t3-medium text-foreground">{gt`All recorded · API estimate`}</Text>
          {state.saved[0] ? <SavedUsage at={state.saved[0].summary.readAt} /> : null}
          {details.unavailable.length ? (
            <Text className="text-xs text-foreground-muted">
              {state.loading ? gt`Loading usage…` : gt`Recorded usage unavailable.`}
            </Text>
          ) : (
            <UsageDetailsBars details={details} />
          )}
          {state.partial || details.missingChildren > 0 ? (
            <Text className="text-xs text-foreground-muted">{gt`Partial usage`}</Text>
          ) : null}
        </View>
      </ScrollView>
    </Sheet>
  );
}
