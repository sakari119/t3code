import { useMemo, useState, useEffect } from "react";
import type { LimitPresentations } from "@t3tools/shared/usageLimits";
import {
  needsResetSamples,
  recordResets,
  resetNoticeList,
  readResetHistory,
  localUpdateTime as local,
  scanTarget,
  updateOptions,
  type codexResetDetails,
  currentDigest,
  parseAccounts,
  UpdateSettings,
} from "@t3tools/client-runtime/state/quotaResets";
import { createQuotaHistoryAtomFamily } from "@t3tools/client-runtime/state/usage";
import { AuthProvidersManageScope, AuthDiagnosticsReadScope } from "@t3tools/contracts/auth";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useGT } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { readUpdates } from "@t3tools/client-runtime/state/quotaResets";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { View, Pressable, TextInput, Switch } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Sheet } from "../../components/ui/Sheet";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SymbolView } from "../../components/ui/AppSymbol";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";

export function useUpdates() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const raw = AsyncResult.isSuccess(preferences) ? preferences.value.providerUpdates : undefined;
  const settings = useMemo(() => readUpdates(raw), [raw]);
  return [
    settings,
    (value: UpdateSettings) => void save({ providerUpdates: JSON.stringify(value) }),
  ] as const;
}

const historyAtom = createQuotaHistoryAtomFamily(serverEnvironment);

type Props = {
  readonly settings: UpdateSettings;
  readonly save: (value: UpdateSettings) => void;
  readonly hosts: LimitPresentations;
  readonly now: number;
  readonly claude: boolean;
  readonly forecast: ReturnType<typeof codexResetDetails>;
};

export function ProviderNotices({ settings, save, hosts, now, claude, forecast }: Props) {
  const gt = useGT();
  const [draft, edit] = useState<UpdateSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const scan = useAtomCommand(serverEnvironment.readProviderUpdates, { reportFailure: false });
  const value = draft ?? settings;
  const accounts = parseAccounts(value.accounts);
  const host = scanTarget(hosts, value);
  const digest = currentDigest(settings, now);
  const fields = [
    ["day", "24h >"],
    ["week", "7d >"],
    ["confidence", gt`Confidence` + " ≥"],
  ] as const;
  const patch = (change: Partial<UpdateSettings>) => edit({ ...value, ...change });
  const run = async () => {
    if (!accounts || !host || busy) return;
    setFailed(false);
    if (!readEnvironmentScope(host[0], AuthProvidersManageScope)) {
      setFailed(true);
      return;
    }
    setBusy(true);
    try {
      const result = await scan({
        environmentId: host[0],
        input: { accounts, analyze: value.analyze },
      });
      if (result._tag !== "Success") {
        setFailed(true);
        return;
      }
      const next = { ...value, host: host[0], digest: result.value };
      save(next);
      edit(result.value.issues.length || !result.value.posts.length ? next : null);
    } finally {
      setBusy(false);
    }
  };
  const store = () => {
    save(updateOptions(settings, value));
    edit(null);
  };
  const status = failed
    ? gt`Scan failed`
    : digest?.issues.length
      ? gt`Unavailable` + " · " + digest.issues.join(", ")
      : digest && !digest.posts.length
        ? gt`No relevant posts`
        : "";
  const info = gt`Eligible Claude plans get 2× usage until`;
  const probabilities = forecast
    ? [
        ["24h", forecast.chance24],
        ["48h", forecast.chance48],
        ["7d", forecast.chance7d],
      ]
        .map(([period, n]) => period + " " + (n === null ? "?" : n + "%"))
        .join("  ·  ")
    : null;
  const label = gt`Provider updates`;
  const paid = gt`X accounts (up to 5, paid reads)`;
  const model = gt`Summarize with the title model (may cost extra)`;
  const requireWeek = gt`Require a 7-day forecast`;
  const summary = gt`Codex reset`;
  const preferences = useAtomValue(mobilePreferencesAtom);
  const saveHistory = useAtomCommand(saveMobilePreferences);
  const ready = AsyncResult.isSuccess(preferences);
  const raw = ready ? preferences.value.resetHistory : undefined;
  const saved = useMemo(() => readResetHistory(raw), [raw]);
  const [expanded, setExpanded] = useState(false);
  const pending = needsResetSamples(saved, forecast, now);
  const environmentIds = pending
    ? [...hosts.keys()]
        .filter(
          (id) =>
            readEnvironmentScope(id, AuthDiagnosticsReadScope) &&
            hosts.get(id)?.serverConfig?.providers.some((p) => p.driver === "codex"),
        )
        .sort()
    : [];
  const histories = useAtomValue(historyAtom(JSON.stringify({ environmentIds, days: 14 })));
  const next = recordResets(
    saved,
    forecast,
    histories.map(({ environmentId, history }) => ({
      host: hosts.get(environmentId)?.entry.target.label ?? environmentId,
      history,
    })),
    now,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the original source after the public feed rotates to a new post.
  useEffect(() => {
    if (next === saved || !ready) return;
    void saveHistory({ resetHistory: JSON.stringify(next) });
  }, [next, saved, saveHistory, ready]);
  const { items, historyCount } = resetNoticeList({
    history: next,
    forecast,
    settings,
    now,
    expanded,
    claude,
    info,
    labels: {
      estimate: gt`Estimated reset`,
      reported: gt`Reported reset`,
      observed: gt`Observed refill`,
    },
  });
  const historyLabel = gt`Reset history`;
  const [open, setOpen] = useState<string | null>(null);
  const item = items.find((i) => i.url === open);
  return (
    <View className="gap-2">
      {items.map((i) => (
        <Pressable
          key={i.url}
          accessibilityRole="button"
          onPress={() => setOpen(i.url)}
          className="min-h-12 flex-row items-center gap-2 rounded-2xl bg-grouped-card px-4 py-2"
        >
          <Text numberOfLines={2} className="flex-1 text-sm font-t3-medium text-foreground">
            {i.headline}
          </Text>
          <SymbolView name="questionmark.circle.fill" size={15} tintColorClassName="accent-icon" />
        </Pressable>
      ))}
      {item ? (
        <Sheet title={label} onClose={() => setOpen(null)}>
          <ScrollView contentContainerClassName="gap-4 px-5 pt-2 pb-8">
            <Text className="text-sm text-foreground">{item.text}</Text>
            <Pressable
              accessibilityRole="link"
              className="min-h-11"
              onPress={() => void tryOpenExternalUrl(item.url)}
            >
              <Text className="text-sm text-foreground underline">
                {new URL(item.url).hostname} ↗
              </Text>
            </Pressable>
          </ScrollView>
        </Sheet>
      ) : null}
      <View className="flex-row flex-wrap items-center justify-between">
        <Pressable
          accessibilityRole="button"
          onPress={() => edit(settings)}
          className="min-h-11 flex-row items-center gap-2 self-start px-2"
        >
          <Text className="text-sm text-foreground-muted">{label}</Text>
          <SymbolView name="chevron.down" size={12} tintColorClassName="accent-icon" />
        </Pressable>
        {historyCount ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => setExpanded(!expanded)}
            className="min-h-11 flex-row items-center gap-2 px-2"
          >
            <Text className="text-sm text-foreground-muted">
              {historyLabel} ({historyCount})
            </Text>
            <SymbolView
              name={expanded ? "chevron.up" : "chevron.down"}
              size={12}
              tintColorClassName="accent-icon"
            />
          </Pressable>
        ) : null}
      </View>
      {draft ? (
        <Sheet title={label} onClose={() => edit(null)}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerClassName="gap-4 px-5 pb-10 pt-2"
          >
            <View pointerEvents={busy ? "none" : "auto"} className="gap-3">
              {probabilities ? (
                <Text className="text-xs text-foreground-muted">
                  {summary} · {probabilities}
                </Text>
              ) : null}
              {fields.map(([key, title]) =>
                key === "week" && !value.requireWeek ? null : (
                  <View key={key} className="flex-row items-center gap-3">
                    <Text className="flex-1 text-sm text-foreground">{title}</Text>
                    <Pressable
                      className="size-11 items-center justify-center rounded-full bg-grouped-card"
                      onPress={() => patch({ [key]: Math.max(0, value[key] - 1) })}
                    >
                      <Text className="text-lg text-foreground">−</Text>
                    </Pressable>
                    <Text className="w-12 text-center text-sm tabular-nums text-foreground">
                      {value[key]}%
                    </Text>
                    <Pressable
                      className="size-11 items-center justify-center rounded-full bg-grouped-card"
                      onPress={() => patch({ [key]: Math.min(100, value[key] + 1) })}
                    >
                      <Text className="text-lg text-foreground">+</Text>
                    </Pressable>
                  </View>
                ),
              )}
              <View className="flex-row items-center gap-2">
                <Text className="flex-1 text-sm text-foreground">{requireWeek}</Text>
                <Switch
                  value={value.requireWeek}
                  onValueChange={(next) => patch({ requireWeek: next })}
                />
              </View>
              <View className="flex-row flex-wrap gap-2">
                {[...hosts].map(([id, h]) => (
                  <Pressable
                    className="min-h-11 justify-center rounded-full bg-grouped-card px-3"
                    key={id}
                    onPress={() => patch({ host: id })}
                  >
                    <Text className="text-sm text-foreground">
                      {host?.[0] === id ? "✓ " : ""}
                      {h.entry.target.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Text className="text-sm text-foreground">{paid}</Text>
              <TextInput
                accessibilityLabel={paid}
                className="min-h-11 rounded-xl bg-grouped-card px-3 text-sm text-foreground"
                placeholder={gt`@thsottiaux, @OpenAI`}
                autoCorrect={false}
                autoCapitalize="none"
                maxLength={100}
                value={value.accounts}
                onChangeText={(accounts) => patch({ accounts })}
              />
              <View className="flex-row items-center gap-2">
                <Text className="flex-1 text-sm text-foreground">{model}</Text>
                <Switch value={value.analyze} onValueChange={(analyze) => patch({ analyze })} />
              </View>
              {digest || status ? (
                <Text className="text-xs text-foreground-muted">
                  {digest ? local(digest.at) : null} {status}
                </Text>
              ) : null}
              <View className="flex-row gap-2">
                <Pressable
                  className="min-h-12 flex-1 items-center justify-center rounded-full bg-grouped-card disabled:opacity-40"
                  disabled={!accounts || busy}
                  onPress={store}
                >
                  <Text className="text-sm text-foreground">{gt`Save`}</Text>
                </Pressable>
                <Pressable
                  className="min-h-12 flex-1 items-center justify-center rounded-full bg-accent disabled:opacity-40"
                  disabled={!accounts || !host || busy}
                  onPress={() => void run()}
                >
                  <Text className="text-sm text-white">{busy ? "…" : gt`Save and scan`}</Text>
                </Pressable>
              </View>
            </View>
          </ScrollView>
        </Sheet>
      ) : null}
    </View>
  );
}
