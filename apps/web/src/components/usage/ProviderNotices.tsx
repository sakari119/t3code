import { useState, useEffect } from "react";
import type { LimitPresentations } from "@t3tools/shared/usageLimits";
import {
  needsResetSamples,
  recordResets,
  resetNoticeList,
  ResetHistory,
  localUpdateTime as local,
  scanTarget,
  updateOptions,
  type codexResetDetails,
  currentDigest,
  parseAccounts,
  UpdateSettings,
} from "@t3tools/client-runtime/state/quotaResets";
import { createQuotaHistoryAtomFamily } from "@t3tools/client-runtime/state/usage";
import { useAtomValue } from "@effect/atom-react";
import { AuthProvidersManageScope, AuthDiagnosticsReadScope } from "@t3tools/contracts/auth";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useGT } from "gt-react";
import { defaultUpdates } from "@t3tools/client-runtime/state/quotaResets";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { ensureLocalApi } from "../../localApi";
import { Popover, PopoverTrigger, PopoverPopup } from "../ui/popover";
import { Button } from "../ui/button";
import { ChevronDownIcon, CircleHelpIcon } from "lucide-react";

export function useUpdates() {
  return useLocalStorage("t3:usage:provider-updates", defaultUpdates, UpdateSettings);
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
  const [saved, saveHistory] = useLocalStorage("t3:usage:reset-history", [], ResetHistory);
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
    if (next === saved) return;
    saveHistory(next);
  }, [next, saved, saveHistory]);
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
  return (
    <div className="flex flex-col gap-2 text-xs">
      {items.map((item) => (
        <div key={item.url} className="flex min-w-0">
          <Popover>
            <PopoverTrigger
              openOnHover
              render={<Button size="xs" variant="ghost-muted" className="max-w-full" />}
            >
              <span className="truncate text-info-foreground">{item.headline}</span>
              <CircleHelpIcon className="size-3.5 shrink-0 text-info-foreground" />
            </PopoverTrigger>
            <PopoverPopup width="md" align="start">
              <div className="space-y-2 px-4 text-xs">
                <p className="whitespace-pre-line break-words">{item.text}</p>
                <Button
                  variant="link"
                  size="xs"
                  onClick={() => void ensureLocalApi().shell.openExternal(item.url)}
                >
                  {new URL(item.url).hostname} ↗
                </Button>
              </div>
            </PopoverPopup>
          </Popover>
        </div>
      ))}
      <div className="flex gap-3">
        {historyCount ? (
          <Button
            size="xs"
            variant="ghost-muted"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {historyLabel} ({historyCount})<ChevronDownIcon className="size-3" />
          </Button>
        ) : null}
        <Button
          variant="ghost-muted"
          size="xs"
          disabled={busy}
          onClick={() => edit(draft ? null : settings)}
        >
          {label}
          <ChevronDownIcon className="size-3" />
        </Button>
      </div>
      {draft ? (
        <fieldset
          disabled={busy}
          className="flex flex-col gap-3 rounded-xl border border-border p-3"
        >
          {probabilities ? (
            <p>
              {summary} · {probabilities}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-4">
            {fields.map(([key, title]) => (
              <label className="flex items-center gap-1" key={key}>
                {title}
                <input
                  className="w-14 rounded bg-muted px-1 py-1"
                  type="number"
                  min={0}
                  max={100}
                  disabled={key === "week" && !value.requireWeek}
                  value={value[key]}
                  onChange={(event) =>
                    patch({
                      [key]: Math.max(0, Math.min(100, Math.round(Number(event.target.value)))),
                    })
                  }
                />
                %
              </label>
            ))}
            <label>
              <input
                type="checkbox"
                checked={value.requireWeek}
                onChange={() => patch({ requireWeek: !value.requireWeek })}
              />{" "}
              {requireWeek}
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label={gt`Environment`}
              className="rounded bg-muted p-2"
              value={host?.[0]}
              onChange={(event) => patch({ host: event.target.value })}
            >
              {[...hosts].map(([id, h]) => (
                <option key={id} value={id}>
                  {h.entry.target.label}
                </option>
              ))}
            </select>
            <label>
              {paid}{" "}
              <input
                value={value.accounts}
                onChange={(event) => patch({ accounts: event.target.value })}
                maxLength={100}
                placeholder={gt`@thsottiaux, @OpenAI`}
                aria-invalid={!accounts}
                className="rounded bg-muted p-2 aria-invalid:ring-1"
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={value.analyze}
                onChange={() => patch({ analyze: !value.analyze })}
              />{" "}
              {model}
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" disabled={!accounts} onClick={store}>{gt`Save`}</Button>
            <Button
              size="xs"
              variant="outline"
              disabled={!accounts || !host}
              onClick={() => void run()}
            >
              {busy ? "…" : gt`Save and scan`}
            </Button>
            {digest ? local(digest.at) : null} {status}
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}
