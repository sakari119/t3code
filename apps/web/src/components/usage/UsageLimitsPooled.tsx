import { ProviderNotices, useUpdates } from "./ProviderNotices";
import { resetCreditExpiries } from "@t3tools/client-runtime/state/quotaResets";
import { quotaPoolTotals } from "@t3tools/shared/usageLimitHistory";
import {
  comparablePools,
  codexResetDetails,
  requestResetForecast,
} from "@t3tools/client-runtime/state/quotaResets";
import {
  CHATGPT_USAGE_URL,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitAccount,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
  paceRemainingPercent,
  remainingPercent,
  type ResetCreditChoice,
} from "@t3tools/shared/usageLimits";
import { T, Var, useGT, useMessages, plural, part } from "gt-react";
import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  AlertTriangleIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ExternalLinkIcon,
  RotateCwIcon,
  TicketIcon,
} from "lucide-react";
import {
  createContext,
  useEffect,
  type ReactNode,
  type RefObject,
  use,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { ensureLocalApi } from "../../localApi";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import {
  deriveProviderInstanceEntries,
  resolveProviderInstanceInitials,
  sortProviderInstanceEntries,
} from "../../providerInstances";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { Button } from "../ui/button";
import { OpenAI } from "../Icons";
import { Alert, AlertTitle } from "../ui/alert";
import { Popover, PopoverCreateHandle, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { PaceIcon, ResetCreditDialog, barColor, usePaceMark, useResetCredit } from "./UsageLimits";
import {
  UsageQuotaHistory,
  QuotaControls,
  QuotaSelect,
  useQuotaControls,
} from "./UsageQuotaHistory";
import { ResetForecast, ResetForecastContext } from "./ResetForecast";
import { useUsageInterfaceOption } from "./usageInterface";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
  formatDuration,
  formatResetsIn,
  resetCreditChoices,
} from "@t3tools/shared/usageLimitsCopy";

export function accountInitials(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase() || "?";
}

function accountHue(email: string): number {
  let hash = 0;
  for (let index = 0; index < email.length; index += 1) {
    hash = (hash * 31 + email.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % 360;
}

export function AccountChip({ email }: { readonly email: string }) {
  const hue = accountHue(email);
  const gt = useGT();
  return (
    <span
      role="img"
      aria-label={gt`Account ${{ initials: accountInitials(email) }}`}
      className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-3xs leading-none font-semibold"
      style={{ backgroundColor: `oklch(0.85 0.08 ${hue})`, color: `oklch(0.35 0.1 ${hue})` }}
    >
      {accountInitials(email)}
    </span>
  );
}

type LimitPresentations = Parameters<typeof collectLimitAccounts>[0];

/** The model picker's initials for the instance that names this account. */
function pickerInitials(account: LimitAccount, presentations: LimitPresentations) {
  if (!account.namedBy) return undefined;
  const { environmentId, instanceId } = account.namedBy;
  const entries = sortProviderInstanceEntries(
    deriveProviderInstanceEntries(presentations.get(environmentId)?.serverConfig?.providers ?? []),
  );
  const entry = entries.find((candidate) => candidate.instanceId === instanceId);
  return entry && resolveProviderInstanceInitials(entry, entries);
}

function AccountAvatar({
  account,
  badgeText,
  className,
}: {
  readonly account: LimitAccount;
  readonly badgeText: string | undefined;
  readonly className?: string;
}) {
  if (account.redeem) {
    return (
      <ProviderInstanceIcon
        driverKind={account.driver}
        displayName={
          account.displayName ??
          providerClients.get(account.driver)?.label ??
          String(account.driver)
        }
        accentColor={account.accentColor}
        showBadge={Boolean(account.displayName)}
        badgeText={badgeText}
        indicatorBackground="var(--popover)"
        className={cn("size-5", className)}
        iconClassName="size-4 text-foreground/80"
      />
    );
  }
  return account.email ? <AccountChip email={account.email} /> : null;
}

function AccountName({
  account,
  className,
}: {
  readonly account: LimitAccount;
  readonly className?: string;
}) {
  if (account.displayName) return <span className={className}>{account.displayName}</span>;
  if (account.email) {
    return (
      <span className={cn("inline-flex min-w-0 items-center", className)}>
        <AccountChip email={account.email} />
      </span>
    );
  }
  return (
    <span className={className}>
      {providerClients.get(account.driver)?.label ?? String(account.driver)}
    </span>
  );
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground tabular-nums">{children}</dd>
    </div>
  );
}

function SegmentPopover({
  account,
  badgeText,
  window,
  reset,
  now,
  redeem,
  onRedeem,
}: {
  readonly account: LimitAccount;
  readonly badgeText: string | undefined;
  readonly window: LimitPoolMember["window"];
  readonly reset: LimitPoolWindow["resets"][number] | undefined;
  readonly now: number;
  readonly redeem: ReturnType<typeof useResetCredit> | null;
  readonly onRedeem: (choice: ResetCreditChoice) => void;
}) {
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const gt = useGT();
  const m = useMessages();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const remaining = remainingPercent(window);
  const timeLeft = paceRemainingPercent(window, now);
  const resetsIn = formatResetsIn(window, now, m, "in");
  const where =
    account.environments.length > 0
      ? account.environments.map((environment) => environment.label).join(", ")
      : account.sourceLabel;
  const choices =
    redeem && account.redeem && account.limits.resetCredits?.availableCount
      ? resetCreditChoices(account.limits.resetCredits, account.redeem.input, now, true, m)
      : [];
  return (
    <div className="flex w-72 max-w-[calc(100vw-3rem)] flex-col gap-2.5 text-xs">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
          <AccountAvatar account={account} badgeText={badgeText} />
          <span dir="auto" className="truncate">
            {account.displayName ?? providerClients.get(account.driver)?.label ?? account.driver}
          </span>
        </span>
        {account.email ? (
          <RedactedSensitiveText
            value={account.email}
            ariaLabel={gt`Toggle account email visibility`}
            revealTooltip={gt`Click to reveal email`}
            hideTooltip={gt`Click to hide email`}
            className="w-fit"
          />
        ) : null}
      </div>
      <dl className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        {account.plan ? (
          <Row label={gt({ context: "subscription plan" })`Plan`}>{account.plan}</Row>
        ) : null}
        {where ? (
          <Row
            label={
              account.environments.length > 0
                ? gt`Signed in`
                : gt({ context: "signed in through a source" })`Via`
            }
          >
            {where}
          </Row>
        ) : null}
      </dl>
      <dl className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        <Row
          label={
            showUsed
              ? gt({ context: "consumed usage" })`Used`
              : gt({ context: "remaining usage" })`Left`
          }
        >
          {showUsed ? 100 - remaining : remaining}%
        </Row>
        {window.resetsAt ? (
          <Row label={gt({ context: "when the usage window resets" })`Resets`}>
            {formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m)}
            {resetsIn ? ` · ${resetsIn}` : ""}
          </Row>
        ) : null}
        {timeLeft !== null ? (
          <Row label={gt`Even pace`}>{gt`${{ timeLeft }}% left by now`}</Row>
        ) : null}
        {reset && reset.restoresPercent > 0 ? (
          <Row label={gt({ context: "a reset credit restores part of the pool" })`Restores`}>
            {gt`+${{ percent: reset.restoresPercent }}% of pool`}
          </Row>
        ) : null}
      </dl>
      {choices.length > 0 && redeem ? (
        <div className="flex flex-col gap-1.5 border-t border-border/60 pt-2.5 text-muted-foreground">
          {choices.map((choice) => (
            <span key={choice.key} className="flex items-center gap-3">
              <span className="tabular-nums">{choice.summary}</span>
              {choice.availableCount > 0 ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={redeem.busyKey !== null || !redeem.canManageProviders}
                  className="ms-auto"
                  onClick={() => onRedeem(choice)}
                >
                  {redeem.busyKey === choice.key ? gt`Using…` : choice.actionLabel}
                </Button>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Every segment on the page shares one popover, so hovering or clicking another
 * segment moves it instead of opening a second one. The payload is the segment
 * it currently describes.
 */
type SegmentPayload = Omit<Parameters<typeof SegmentPopover>[0], "now" | "onRedeem" | "badgeText">;
const SegmentPopoverContext = createContext<ReturnType<
  typeof PopoverCreateHandle<SegmentPayload>
> | null>(null);

function ActiveSegmentPopover({
  handle,
  actions,
  payload,
  pools,
  presentations,
  now,
}: {
  readonly handle: ReturnType<typeof PopoverCreateHandle<SegmentPayload>>;
  readonly actions: RefObject<PopoverPrimitive.Root.Actions | null>;
  readonly payload: SegmentPayload;
  readonly pools: readonly LimitPool[];
  readonly presentations: LimitPresentations;
  readonly now: number;
}) {
  const available = pools.some((pool) =>
    displayLimitWindows(pool).some((window) =>
      window.members.some(
        (member) =>
          member.account.key === payload.account.key &&
          member.window.id === payload.window.id &&
          member.window.kind === payload.window.kind &&
          Boolean(member.account.redeem) === Boolean(payload.redeem),
      ),
    ),
  );
  // The trigger is gone, so the popup has nothing to anchor to: an exit transition would
  // slide it to the viewport origin. Unmount it outright, which also clears Base UI's
  // active-trigger bookkeeping so the segment can open again when it comes back.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the popover handle and unmounts the Base UI popup before paint when its trigger is gone
  useLayoutEffect(() => {
    if (available) return;
    handle.close();
    actions.current?.unmount();
  }, [available, handle, actions]);
  return (
    <PopoverPopup side="top" sideOffset={6}>
      <SegmentPopover
        {...payload}
        badgeText={pickerInitials(payload.account, presentations)}
        now={now}
        onRedeem={(choice) => {
          handle.close();
          payload.redeem?.confirm(choice);
        }}
      />
    </PopoverPopup>
  );
}

/**
 * The confirm is a sibling of the popover, not a child: dialogs stack under
 * popovers, and the popover closes as the confirm opens.
 */
function PoolSegment({
  account,
  ...props
}: {
  readonly account: LimitAccount;
  readonly window: LimitPoolMember["window"];
  readonly reset: LimitPoolWindow["resets"][number] | undefined;
  readonly refillPercent: number;
  readonly color: string;
  readonly now: number;
  readonly index: number;
  readonly showAccountName: boolean;
}) {
  return account.redeem ? (
    <RedeemableSegment account={account} redeemAt={account.redeem} {...props} />
  ) : (
    <SegmentTriggers account={account} redeem={null} {...props} />
  );
}

function RedeemableSegment({
  redeemAt,
  ...props
}: Omit<Parameters<typeof SegmentTriggers>[0], "redeem"> & {
  readonly redeemAt: NonNullable<LimitAccount["redeem"]>;
}) {
  const redeem = useResetCredit(redeemAt.environmentId);
  const gt = useGT();
  return (
    <>
      <SegmentTriggers redeem={redeem} {...props} />
      <ResetCreditDialog
        open={redeem.confirming}
        onOpenChange={redeem.setConfirming}
        choice={redeem.choice}
        onConfirm={() => void redeem.redeem()}
        disabled={!redeem.canManageProviders}
      />
      {/* The popover closed before the confirm, so progress and the outcome need a home outside it. */}
      {redeem.busyKey !== null || redeem.status ? (
        <span role="status" className="col-span-full text-xs text-muted-foreground">
          <AccountName account={props.account} className="font-medium text-foreground" />{" "}
          {redeem.busyKey !== null ? gt`Using reset credit…` : redeem.status}
        </span>
      ) : null}
    </>
  );
}

function SegmentTriggers({
  account,
  window,
  reset,
  redeem,
  refillPercent,
  color,
  now,
  index,
  showAccountName,
}: SegmentPayload & {
  readonly refillPercent: number;
  readonly color: string;
  readonly now: number;
  readonly index: number;
  readonly showAccountName: boolean;
}) {
  const popover = use(SegmentPopoverContext) ?? undefined;
  const payload: SegmentPayload = { account, window, reset, redeem };
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const remaining = remainingPercent(window);
  const timeLeft = paceRemainingPercent(window, now);
  const [segmentRef, paceMark] = usePaceMark(timeLeft === null ? null : 100 - timeLeft);
  const m = useMessages();
  const resetsIn = formatResetsIn(window, now, m);
  const refillIn = formatResetsIn(window, now, m, "refill");
  const credits = account.limits.resetCredits?.availableCount ?? 0;
  const gt = useGT();
  const segmentLabel = [
    showUsed
      ? gt`${{ name: account.displayName ?? (account.email ? accountInitials(account.email) : account.driver) }}: ${{ used: 100 - remaining }}% used`
      : gt`${{ name: account.displayName ?? (account.email ? accountInitials(account.email) : account.driver) }}: ${{ remaining }}% left`,
    resetsIn,
    timeLeft === null ? null : gt`${{ timeLeft }}% of the window left`,
    credits
      ? gt`${plural(
          { count: credits },
          {
            one: part`${{ count: credits }} reset credit banked`,
            other: part`${{ count: credits }} reset credits banked`,
          },
        )}`
      : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <PopoverTrigger
      handle={popover}
      payload={payload}
      openOnHover
      render={
        <button
          ref={segmentRef}
          type="button"
          style={paceMark?.gappedTrack}
          aria-label={segmentLabel}
          className="relative col-span-full h-5 min-w-0 cursor-pointer rounded-md bg-muted text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background data-[popup-open]:ring-1 data-[popup-open]:ring-inset data-[popup-open]:ring-border @2xl/pool:col-span-1 @2xl/pool:h-8"
        />
      }
    >
      <div aria-hidden className="absolute inset-0 overflow-hidden rounded-md">
        {/* Clipped inside the rounded clip so the bar's own corners keep their antialiasing. */}
        <div className="absolute inset-0" style={paceMark?.gap}>
          {/* Used quota is empty, hatched track on the left; what is left fills from the right. */}
          <div className="absolute inset-0 [clip-path:inset(0_0_0_24px)] @2xl/pool:[clip-path:none]">
            {remaining < 100 ? (
              <div
                aria-hidden
                className="absolute inset-y-0 left-0 opacity-25"
                style={{
                  width: `${100 - remaining}%`,
                  backgroundImage: `repeating-linear-gradient(135deg, transparent 0 1px, var(--muted-foreground) 1px 2px, transparent 2px 50%)`,
                  backgroundSize: "7px 7px",
                }}
              />
            ) : null}
            {remaining < 100 && reset && refillPercent > 0 ? (
              <div
                aria-hidden
                className="absolute inset-y-0 opacity-20"
                style={{
                  width: `${Math.min(100 - remaining, refillPercent)}%`,
                  right: `${remaining}%`,
                  // A bare 45° gradient repeats every 5√2px, so some stripes rasterize thinner; a whole-pixel tile doesn't.
                  backgroundImage: `repeating-linear-gradient(135deg, transparent 0 1px, ${color} 1px 2px, transparent 2px 50%)`,
                  backgroundSize: "7px 7px",
                }}
              />
            ) : null}
          </div>
          <div
            aria-hidden
            className="absolute inset-y-0 right-0 rounded-md opacity-35"
            style={{ width: `${remaining}%`, backgroundColor: color }}
          />
        </div>
      </div>
      {paceMark ? (
        <span
          aria-hidden
          className="absolute inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
          style={paceMark.tick}
        />
      ) : null}
      <SegmentLabels payload={payload} color={color} now={now} index={index} />
      <div className="relative hidden h-full min-w-0 items-center justify-end gap-1.5 overflow-hidden rounded-md px-2 text-xs @2xl/pool:flex">
        {/* The chip sits on the used track so the remaining fill on the right stays visible. */}
        {resetsIn || credits ? (
          <span className="me-auto flex min-w-0 items-center gap-1.5 overflow-hidden rounded-sm bg-background/85 px-1.5 py-0.5 text-2xs whitespace-nowrap text-foreground tabular-nums">
            {refillIn ?? ""}
            {credits ? (
              <>
                {resetsIn ? (
                  <span aria-hidden className="text-muted-foreground">
                    ·
                  </span>
                ) : null}
                <span aria-hidden className="inline-flex items-center gap-0.5 font-semibold">
                  <TicketIcon className="size-3" aria-hidden />
                  {credits}
                </span>
              </>
            ) : null}
          </span>
        ) : null}
        {showAccountName ? (
          <AccountName account={account} className="min-w-0 truncate font-medium text-foreground" />
        ) : null}
        {/* A single-account bar repeats the headline percentage. */}
        {showAccountName ? (
          <span className="shrink-0 font-semibold text-foreground tabular-nums">
            {showUsed ? 100 - remaining : remaining}%
          </span>
        ) : null}
      </div>
    </PopoverTrigger>
  );
}

function SegmentLabels({
  payload,
  color,
  now,
  index,
}: {
  readonly payload: SegmentPayload;
  readonly color: string;
  readonly now: number;
  readonly index: number;
}) {
  const { account, window } = payload;
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const remaining = remainingPercent(window);
  const m = useMessages();
  const resetsIn = formatResetsIn(window, now, m, "refill");
  const credits = account.limits.resetCredits?.availableCount ?? 0;
  const gt = useGT();
  return (
    <div className="relative flex h-full min-w-0 items-center gap-1.5 overflow-hidden rounded-md px-1.5 text-2xs @2xl/pool:hidden">
      <span className="relative inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-3xs leading-none font-semibold text-foreground/80 tabular-nums">
        <span
          aria-hidden
          className="absolute inset-0 rounded-sm opacity-35"
          style={{ backgroundColor: color }}
        />
        <span className="sr-only">{`${gt`Segment`} `}</span>
        <span className="relative">{index}</span>
      </span>
      {account.email ? (
        <AccountChip email={account.email} />
      ) : (
        <AccountAvatar account={account} badgeText={undefined} className="shrink-0" />
      )}
      {account.displayName || !account.email ? (
        <AccountName account={account} className="min-w-0 truncate font-medium text-foreground" />
      ) : null}
      <span className="shrink-0 font-semibold text-foreground tabular-nums">
        {showUsed ? 100 - remaining : remaining}%
      </span>
      <span className="ms-auto flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground tabular-nums">
        {resetsIn ?? ""}
        {credits ? (
          <>
            {resetsIn ? <span aria-hidden>·</span> : null}
            <span
              aria-hidden
              className="inline-flex items-center gap-0.5 font-semibold text-foreground"
            >
              <TicketIcon className="size-3" aria-hidden />
              {credits}
            </span>
            <span className="sr-only">
              {gt`${plural(
                { count: credits },
                {
                  one: part`${{ count: credits }} reset credit banked`,
                  other: part`${{ count: credits }} reset credits banked`,
                },
              )}`}
            </span>
          </>
        ) : null}
      </span>
    </div>
  );
}

function PoolBar({
  pool,
  color,
  now,
}: {
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
}) {
  const restores = new Map(pool.resets.map((reset) => [reset.member.account.key, reset]));
  const gt = useGT();
  return (
    <div className="@container/pool min-w-0">
      <div
        className="grid gap-x-1 gap-y-1"
        style={{ gridTemplateColumns: `repeat(${pool.columns.length}, minmax(0, 1fr))` }}
      >
        {pool.columns.map((member, position) =>
          member.window ? (
            <PoolSegment
              key={member.account.key}
              account={member.account}
              window={member.window}
              reset={restores.get(member.account.key)}
              refillPercent={member.refillPercent}
              color={normalizeProviderAccentColor(member.account.accentColor) ?? color}
              now={now}
              index={position + 1}
              showAccountName={pool.columns.length > 1}
            />
          ) : pool.kind === "monthly" && member.account.limits.zeroSpendCap ? (
            <div
              key={member.account.key}
              className="col-span-full flex h-5 min-w-0 items-center justify-center gap-1.5 overflow-hidden rounded-md border border-dashed border-border text-3xs whitespace-nowrap text-muted-foreground @2xl/pool:col-span-1 @2xl/pool:h-8 @2xl/pool:justify-start @2xl/pool:px-2 @2xl/pool:text-xs"
            >
              <AccountName
                account={member.account}
                className="hidden min-w-0 truncate @2xl/pool:inline-flex"
              />
              {gt`$0 cap`}
            </div>
          ) : null,
        )}
      </div>
    </div>
  );
}

function GraphToggle({
  title,
  expanded,
  toggle,
}: {
  readonly title: string;
  readonly expanded: boolean;
  readonly toggle: () => void;
}) {
  const gt = useGT();
  return (
    <Button
      size="icon-xs"
      variant="ghost-muted"
      aria-expanded={expanded}
      aria-label={`${title}, ${expanded ? gt`Show less` : gt`Show more`}`}
      onClick={toggle}
    >
      {expanded ? <ChevronUpIcon /> : <ChevronDownIcon />}
    </Button>
  );
}

function PoolWindowCard({
  driver,
  pool,
  color,
  now,
  label,
  description,
  scopeEligible,
}: {
  readonly driver: LimitPool["driver"];
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
  readonly label?: string | null | undefined;
  readonly description?: string | undefined;
  readonly scopeEligible: boolean;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const totals = quotaPoolTotals(pool);
  const showForecasts = useUsageInterfaceOption("quotaForecasts");
  const [expanded, setExpanded] = useState(false);
  const controls = useQuotaControls();
  const provider = providerClients.get(driver)?.label ?? String(driver);
  const title = label === null ? provider : `${provider} ${label ?? pool.label}`;
  const gt = useGT();
  const m = useMessages();
  const nextRefill = pool.resets.find((reset) => reset.at > now && reset.restoresPercent > 0);
  return (
    <div className="grid items-center gap-x-6 gap-y-2 rounded-2xl border border-border/60 bg-card p-4 md:grid-cols-[11rem_minmax(0,1fr)]">
      <div className="flex items-center gap-2 md:col-span-2">
        <ProviderInstanceIcon
          driverKind={driver}
          displayName={provider}
          indicatorBackground="var(--card)"
          className="size-5"
          iconClassName="size-4"
        />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{title}</h2>
        {showForecasts ? (
          <GraphToggle title={title} expanded={expanded} toggle={() => setExpanded(!expanded)} />
        ) : null}
      </div>
      <div className="flex flex-col gap-1">
        <span className="flex items-baseline gap-2">
          <span className="text-3xl font-semibold text-foreground tabular-nums">
            {showUsed ? Math.round(totals.used) : totals.remaining}%
          </span>
          <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <span>
              {showUsed ? (
                <T context="consumed usage percentage">used</T>
              ) : (
                <T context="remaining usage percentage">left</T>
              )}
              {totals.capacity > 100 ? (
                <span> {gt`of ${{ capacity: totals.capacity }}%`}</span>
              ) : null}
            </span>
            {pool.pace ? <PaceIcon pace={pool.pace} /> : null}
          </span>
        </span>
        {nextRefill && pool.columns.length > 1 ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            <T context="usage limit refill">
              <span className="font-medium text-foreground">
                ↻ +<Var>{Math.round(nextRefill.member.refillPercent)}</Var>%
              </span>{" "}
              in <Var>{formatDuration(nextRefill.at - now, m)}</Var>
            </T>
          </span>
        ) : null}
      </div>
      <PoolBar pool={pool} color={color} now={now} />
      {showForecasts && expanded ? (
        <div className="@container min-w-0 space-y-2 border-t border-border/60 pt-2 md:col-span-2">
          <QuotaControls controls={controls} />
          <UsageQuotaHistory
            key={controls.rangeDays}
            pool={pool}
            title={title}
            color={color}
            now={now}
            scopeEligible={scopeEligible}
            controls={controls}
            caption={
              <div className="pointer-events-none absolute right-2 top-1 text-xs font-medium text-shadow-sm">
                <GraphTimers pool={pool} now={now} />
              </div>
            }
            last
          />
        </div>
      ) : null}
      {description ? (
        <p className="text-xs text-muted-foreground md:col-span-2">{description}</p>
      ) : null}
    </div>
  );
}

function GraphTimers({ pool, now }: { readonly pool: LimitPoolWindow; readonly now: number }) {
  const m = useMessages();
  const next = pool.resets.find(({ at }) => at > now);
  const expiry = resetCreditExpiries(pool, now)[0];
  return (
    <div className="flex shrink-0 flex-col items-end gap-0.5 tabular-nums text-foreground">
      {next ? (
        <span
          className="flex items-center gap-1 tabular-nums"
          aria-label={formatResetsIn(next.member.window, now, m) ?? undefined}
        >
          <RotateCwIcon className="size-3.5" />
          {formatDuration(next.at - now, m)}
        </span>
      ) : null}
      {expiry && expiry - now <= 30 * 86400000 ? (
        <span className="flex items-center gap-1 text-reset-credit">
          <TicketIcon className="size-3.5" />
          {formatDuration(expiry - now, m)}
        </span>
      ) : null}
    </div>
  );
}

function ProviderComparison({
  pools,
  now,
}: {
  readonly pools: readonly LimitPool[];
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState(true);
  const [selection, setSelection] = useState<Record<string, string>>({});
  const controls = useQuotaControls();
  return (
    <section className="min-w-0 space-y-2 rounded-2xl border border-border/60 bg-card px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-medium">{gt`All providers`}</h2>
        <GraphToggle
          title={gt`All providers`}
          expanded={expanded}
          toggle={() => setExpanded(!expanded)}
        />
      </div>
      {expanded ? (
        <div className="@container space-y-2 border-t border-border/60 pt-2">
          <QuotaControls controls={controls} />
          {pools.map((pool, index) => {
            const { driver, windows } = pool;
            const label = providerClients.get(driver)?.label ?? String(driver);
            const color = barColor(driver);
            const items = windows.map((window) => ({
              value: `${window.kind}:${window.id}`,
              label:
                (driver === "cursor"
                  ? cursorUsageWindowDetails(window.id, pool, m)?.label
                  : null) ?? window.label,
              window,
            }));
            const selected =
              items.find((item) => item.value === selection[driver]) ??
              items.find((item) => item.window.kind === "weekly") ??
              items[0];
            if (!selected) return null;
            const caption = (
              <div className="pointer-events-none absolute inset-x-2 top-1 bottom-0 flex flex-col justify-between text-xs font-medium text-muted-foreground text-shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1" style={{ color }}>
                    <ProviderInstanceIcon
                      driverKind={driver}
                      displayName={label}
                      indicatorBackground="var(--card)"
                      className="size-4"
                      iconClassName="size-3.5"
                    />
                    <span className="truncate">{label}</span>
                  </span>
                  <GraphTimers pool={selected.window} now={now} />
                </div>
                <div className="pointer-events-auto flex h-7 max-w-[42%] items-center self-start">
                  {items.length > 1 ? (
                    <QuotaSelect
                      label={label}
                      items={items}
                      value={selected.value}
                      onChange={(value) =>
                        setSelection((previous) => ({ ...previous, [driver]: value }))
                      }
                    />
                  ) : (
                    <span className="truncate">{selected.label}</span>
                  )}
                </div>
              </div>
            );
            return (
              <UsageQuotaHistory
                key={`${driver}:${selected.value}:${controls.rangeDays}`}
                pool={selected.window}
                color={color}
                now={now}
                title={`${label} ${selected.label}`}
                controls={controls}
                caption={caption}
                compact
                last={index === pools.length - 1}
                scopeEligible={
                  selected.window.members.length === pool.accounts.length &&
                  selected.window.members.every(
                    ({ window }) => !window.modelIds?.length && !window.providerIds?.length,
                  )
                }
              />
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

function PoolSection({ pool, now }: { readonly pool: LimitPool; readonly now: number }) {
  const color = barColor(pool.driver);
  const windows = displayLimitWindows(pool);
  const m = useMessages();
  return (
    <section className="flex flex-col gap-3">
      {windows.map((window) => {
        const details =
          pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, m) : undefined;
        return (
          <PoolWindowCard
            driver={pool.driver}
            key={`${window.kind}:${window.id}`}
            pool={window}
            color={color}
            now={now}
            label={details?.label}
            description={details?.description}
            scopeEligible={
              window.members.length === pool.accounts.length &&
              window.members.every(
                ({ window }) => !window.modelIds?.length && !window.providerIds?.length,
              )
            }
          />
        );
      })}
    </section>
  );
}

function useLimitForecast(pools: readonly LimitPool[], now: number, showForecasts: boolean) {
  const canEstimate =
    showForecasts &&
    pools.some(
      (pool) => pool.driver === "codex" && pool.windows.some((window) => window.kind === "weekly"),
    );
  const [forecast, setForecast] = useState<{ slot: number; data: unknown } | null>(null);
  const slot = Math.floor(now / 300000);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- One public forecast request serves all visible Codex charts.
  useEffect(() => {
    if (!canEstimate) return;
    return requestResetForecast((data) => setForecast({ slot, data }));
  }, [canEstimate, slot]);
  const [settings, save] = useUpdates();
  const estimate = canEstimate
    ? codexResetDetails(
        forecast && slot - forecast.slot <= 2 ? forecast.data : null,
        now,
        settings,
        true,
      )
    : null;

  return { estimate, settings, save };
}

function HomeLimitCard({ pool, now }: { pool: LimitPool; now: number }) {
  const gt = useGT();
  const controls = useQuotaControls();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const window = pool.windows.find((candidate) => candidate.kind === "weekly") ?? pool.windows[0];
  if (!window) return null;
  const { driver } = pool;
  const name = providerClients.get(driver)?.label ?? String(driver);
  const totals = quotaPoolTotals(window);
  const title = name + " " + window.label;
  return (
    <section className="min-w-0 space-y-2 rounded-xl border border-border/60 bg-card p-3">
      <div className="flex items-start justify-between gap-2 text-xs">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 font-medium">
            <ProviderInstanceIcon
              driverKind={driver}
              displayName={name}
              indicatorBackground="var(--card)"
              className="size-4"
              iconClassName="size-3.5"
            />
            <span className="truncate">{title}</span>
          </h2>
          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-1 text-muted-foreground">
            <span className="text-xl font-semibold text-foreground tabular-nums">
              {showUsed ? Math.round(totals.used) : totals.remaining}%
            </span>
            {showUsed ? (
              <T context="consumed usage percentage">used</T>
            ) : (
              <T context="remaining usage percentage">left</T>
            )}
            {totals.capacity > 100 ? gt`of ${{ capacity: totals.capacity }}%` : null}
          </div>
        </div>
        <GraphTimers pool={window} now={now} />
      </div>
      <UsageQuotaHistory
        pool={window}
        color={barColor(driver)}
        title={title}
        now={now}
        compact
        last
        controls={controls}
        caption={null}
        scopeEligible={
          window.members.length === pool.accounts.length &&
          window.members.every(
            ({ window }) => !window.modelIds?.length && !window.providerIds?.length,
          )
        }
      />
    </section>
  );
}

export function HomeLimitCards({
  presentations,
  now,
}: {
  presentations: LimitPresentations;
  now: number;
}) {
  const enabled = useUsageInterfaceOption("quotaForecasts");
  const pools = comparablePools(collectLimitPools(collectLimitAccounts(presentations), now));
  const { estimate } = useLimitForecast(pools, now, enabled);
  return enabled && pools.length > 0 ? (
    <ResetForecastContext value={estimate}>
      <div className="col-span-full grid grid-cols-subgrid gap-2.5 [&>section:last-child:nth-child(odd)]:col-span-full">
        {pools.map((pool) => (
          <HomeLimitCard key={pool.driver} pool={pool} now={now} />
        ))}
      </div>
    </ResetForecastContext>
  ) : null;
}

export function UsageLimitsPooled({
  presentations,
  now,
}: {
  readonly presentations: LimitPresentations;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const [segmentPopover] = useState(() => PopoverCreateHandle<SegmentPayload>());
  const segmentPopoverActions = useRef<PopoverPrimitive.Root.Actions | null>(null);
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  const showForecasts = useUsageInterfaceOption("quotaForecasts");
  const comparable = comparablePools(pools);
  const { estimate, settings, save } = useLimitForecast(pools, now, showForecasts);
  const quotaSources = collectHttpQuotaSources(presentations);
  const notices = collectLimitNotices(presentations, m);
  const externalLinks = collectExternalUsageLinks(presentations, m);
  return (
    <div className="flex flex-col gap-8">
      {pools.length === 0 &&
      notices.length === 0 &&
      externalLinks.length === 0 &&
      quotaSources.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>No provider on the selected environments reports subscription limits.</T>
        </p>
      ) : null}
      <ResetForecastContext value={estimate}>
        <div className="flex flex-col gap-2">
          {estimate?.watch ? (
            <div>
              <ResetForecast forecast={estimate} at={estimate.watch.at} now={now} alert />
            </div>
          ) : null}
          <ProviderNotices
            settings={settings}
            save={save}
            hosts={presentations}
            now={now}
            claude={pools.some((pool) => pool.driver === "claudeAgent")}
            forecast={estimate}
          />
        </div>
        {showForecasts && comparable.length > 1 ? (
          <ProviderComparison pools={comparable} now={now} />
        ) : null}
        <SegmentPopoverContext value={segmentPopover}>
          {pools.map((pool) => (
            <PoolSection key={pool.driver} pool={pool} now={now} />
          ))}
        </SegmentPopoverContext>
      </ResetForecastContext>
      <Popover handle={segmentPopover} actionsRef={segmentPopoverActions}>
        {({ payload }) =>
          payload ? (
            <ActiveSegmentPopover
              handle={segmentPopover}
              actions={segmentPopoverActions}
              payload={payload}
              pools={pools}
              presentations={presentations}
              now={now}
            />
          ) : null
        }
      </Popover>
      {quotaSources.map((source) => (
        <section key={source.key} className="space-y-3 rounded-xl border p-4">
          <h2 className="text-sm font-medium">{source.label}</h2>
          {source.quotaAccounts?.map((account) => (
            <div key={account.id} className="space-y-1">
              <h3 className="text-sm font-medium">{account.label}</h3>
              {account.windows.map((window) => {
                const reset = formatResetsIn(window, now, m);
                return (
                  <div
                    key={window.id}
                    className="flex justify-between gap-3 text-sm text-muted-foreground"
                  >
                    <span>{window.label}</span>
                    <span>
                      {gt`${{ remaining: remainingPercent(window) }}% left`}
                      {reset ? ` · ${reset}` : ""}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </section>
      ))}
      {externalLinks.map((link) => (
        <section
          key={link.url}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {link.url === CHATGPT_USAGE_URL ? (
              <OpenAI className="size-5 shrink-0" aria-hidden="true" />
            ) : null}
            <div className="min-w-0 space-y-1">
              <h2 className="text-sm font-medium">{link.label}</h2>
              <p className="text-xs break-words text-muted-foreground">
                {link.accounts.join(", ")}
              </p>
              {link.url === CHATGPT_USAGE_URL ? (
                <p className="text-xs text-muted-foreground">
                  <T>View usage in ChatGPT with your connected account.</T>
                </p>
              ) : link.message ? (
                <p className="max-w-xl text-xs text-muted-foreground">{link.message}</p>
              ) : null}
            </div>
          </div>
          <Button
            variant="ghost-muted"
            size="xs"
            onClick={() => void ensureLocalApi().shell.openExternal(link.url)}
          >
            {gt`Manage usage`}
            <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
          </Button>
        </section>
      ))}
      <LimitNotices notices={notices} />
    </div>
  );
}

function LimitNotices({ notices }: { readonly notices: readonly string[] }) {
  if (notices.length === 0) return null;
  return (
    <Alert variant="warning" controlAlignment="first-line">
      <AlertTriangleIcon />
      {notices.map((notice) => (
        <AlertTitle key={notice} className="break-words">
          {notice}
        </AlertTitle>
      ))}
    </Alert>
  );
}
