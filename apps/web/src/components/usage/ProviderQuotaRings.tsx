import { ProviderQuotaRing } from "./ProviderQuotaRing";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { collectLimitAccounts, collectLimitPools } from "@t3tools/shared/usageLimits";
import { serverEnvironment } from "../../state/server";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useUsageInterfaceOption } from "./usageInterface";

export function ProviderQuotaRings({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const enabled = useUsageInterfaceOption("quotaRings");
  return enabled ? <EnvironmentQuotaRings environmentId={environmentId} /> : null;
}

function EnvironmentQuotaRings({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const minute = useNowMinute();
  const pools = collectLimitPools(
    collectLimitAccounts(
      new Map([
        [
          environmentId,
          {
            entry: { target: { label: "" } },
            serverConfig: config,
          },
        ],
      ]),
    ),
    Date.parse(`${minute}:00Z`),
  );
  if (!pools.some((pool) => pool.windows.some((window) => window.members.length > 0))) return null;
  return (
    <div className="flex shrink-0 items-center gap-1" data-provider-quota-rings>
      {pools.map((pool) => (
        <ProviderQuotaRing key={pool.driver} pool={pool} />
      ))}
    </div>
  );
}
