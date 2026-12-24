import type { LimitAccount } from "@t3tools/shared/usageLimits";

export const RESET_LEAD_MS = 5 * 60_000;

export function dueForReset(expiry: number, now: number) {
  return now >= expiry - RESET_LEAD_MS && now < expiry;
}

/** Only a grant with a provider ID can be redeemed without selecting a replacement. */
export function resetTargets(account: LimitAccount, now: number) {
  const { redeem, limits } = account;
  const credits = limits.resetCredits;
  if (!redeem || !credits?.availableCount) return [];
  const options = credits.options?.length
    ? credits.options
    : [
        {
          creditId: credits.nextCreditId,
          expiresAt: credits.nextExpiresAt,
          availableCount: credits.availableCount,
          label: "",
        },
      ];
  return options.flatMap(({ creditId, expiresAt, availableCount, label }) => {
    if (!creditId || !expiresAt || !availableCount) return [];
    const expiry = Date.parse(expiresAt);
    if (!(expiry > now)) return [];
    const { environmentId, input } = redeem;
    const target = { ...input, creditId };
    const id = JSON.stringify([
      account.driver,
      environmentId,
      "instanceId" in input ? [input.instanceId] : [input.sourceId, input.accountId],
      creditId,
      expiry,
      availableCount,
    ]);
    return [{ id, environmentId, input: target, expiry, label }];
  });
}
export type ResetTarget = ReturnType<typeof resetTargets>[number];
