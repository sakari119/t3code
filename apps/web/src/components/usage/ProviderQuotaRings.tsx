import { ProviderQuotaRing } from "./ProviderQuotaRing";
import { useAtomValue } from "@effect/atom-react";
import { type EnvironmentId, isProviderAvailable, type ServerConfig } from "@t3tools/contracts";
import { collectLimitAccounts, collectLimitPools } from "@t3tools/shared/usageLimits";
import { serverEnvironment } from "../../state/server";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useUsageInterfaceOption } from "./usageInterface";

export function ProviderQuotaRings({
  environmentId,
  mode = "plans",
}: {
  readonly environmentId: EnvironmentId;
  readonly mode?: "plans" | "windows";
}) {
  const enabled = useUsageInterfaceOption(mode === "windows" ? "sidebarQuotaRings" : "quotaRings");
  return enabled ? <EnvironmentQuotaRings environmentId={environmentId} mode={mode} /> : null;
}

function EnvironmentQuotaRings({
  environmentId,
  mode,
}: {
  readonly environmentId: EnvironmentId;
  readonly mode: "plans" | "windows";
}) {
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const minute = useNowMinute();
  if (!config) return null;
  const now = Date.parse(`${minute}:00Z`);
  const readAccounts = (serverConfig: Pick<ServerConfig, "providers" | "usageLimitSources">) =>
    collectLimitAccounts(
      new Map([[environmentId, { entry: { target: { label: "" } }, serverConfig }]]),
    );
  const accounts = readAccounts(config);
  const providers =
    mode === "windows"
      ? config.providers.filter(
          (provider) =>
            provider.enabled &&
            ((provider.installed && isProviderAvailable(provider)) ||
              Object.hasOwn(config.settings.providerInstances, provider.instanceId)),
        )
      : [];
  const pools = collectLimitPools(
    mode === "windows" ? accounts.filter((account) => account.sourceLabel !== null) : accounts,
    now,
  );
  if (
    !providers.length &&
    !pools.some((pool) => pool.windows.some((window) => window.members.length))
  )
    return null;
  const byKey = new Map(accounts.map((account) => [account.key, account]));
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1" data-provider-quota-rings>
      {providers.map((provider) => {
        // The dashboard merges duplicate logins. Each sidebar shortcut still needs its own instance.
        const account =
          byKey.get(`${environmentId}:${provider.instanceId}`) ??
          readAccounts({ providers: [provider], usageLimitSources: [] })[0];
        const pool = account ? collectLimitPools([account], now)[0] : undefined;
        return (
          <ProviderQuotaRing
            key={`instance:${provider.instanceId}`}
            provider={provider}
            pool={pool ?? { driver: provider.driver, accounts: [], windows: [] }}
            mode={mode}
            now={now}
          />
        );
      })}
      {pools.map((pool) => (
        <ProviderQuotaRing key={`pool:${pool.driver}`} pool={pool} mode={mode} now={now} />
      ))}
    </div>
  );
}
