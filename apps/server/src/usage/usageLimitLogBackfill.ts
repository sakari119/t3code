import type { SDKRateLimitInfo } from "@anthropic-ai/claude-agent-sdk";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";

import { claudeRateLimitEventToUpdate } from "../provider/claudeUsageLimits.ts";
import {
  type CodexRateLimitSnapshot,
  codexRateLimitsToLimits,
} from "../provider/codexUsageLimits.ts";

export interface LoggedLimitSample {
  readonly instanceId: string;
  readonly driver: string;
  readonly observedAtMs: number;
  readonly window: ServerProviderUsageWindow;
}

/** Only native protocol lines can carry rate-limit frames; skip the rest without parsing JSON. */
const LINE_PATTERN = /^\[([^\]]+)\] NTIVE: (.*)$/;
const INSTANCE_PATTERN = /provider-instance:([^:]+):/;

interface NativeRecord {
  readonly provider?: string;
  readonly providerSessionId?: string;
  readonly event?: { readonly payload?: unknown };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function claudeWindows(payload: Record<string, unknown>): ServerProviderUsageWindow[] {
  if (payload.type !== "rate_limit_event") return [];
  const info = asRecord(payload.rate_limit_info);
  if (!info) return [];
  const names = { overageIncluded: undefined };
  const windows: ServerProviderUsageWindow[] = [];
  // Current CLIs report each window under unifiedWindows; older ones report one at the top level.
  const unified = asRecord(info.unifiedWindows);
  const entries: Array<[string, Record<string, unknown>]> = unified
    ? Object.entries(unified).flatMap(([type, value]) => {
        const window = asRecord(value);
        return window ? [[type, window] as [string, Record<string, unknown>]] : [];
      })
    : typeof info.rateLimitType === "string"
      ? [[info.rateLimitType, info]]
      : [];
  for (const [type, window] of entries) {
    const update = claudeRateLimitEventToUpdate(
      {
        status: "allowed",
        rateLimitType: type,
        utilization: window.utilization,
        resetsAt: window.resetsAt,
      } as SDKRateLimitInfo,
      names,
    );
    if (update) windows.push(...update.windows);
  }
  return windows;
}

function codexWindows(
  payload: Record<string, unknown>,
  checkedAt: string,
): ServerProviderUsageWindow[] {
  if (payload.method !== "account/rateLimits/updated") return [];
  const snapshot = asRecord(asRecord(payload.params)?.rateLimits);
  if (!snapshot) return [];
  return [
    ...codexRateLimitsToLimits({
      snapshot: snapshot as unknown as CodexRateLimitSnapshot,
      checkedAt,
    }).windows,
  ];
}

/** Reads limit readings from one provider event-log line, or none. */
export function parseLimitLogLine(line: string): LoggedLimitSample[] {
  if (!line.includes("rate_limit_event") && !line.includes("account/rateLimits/updated")) return [];
  const match = LINE_PATTERN.exec(line);
  if (!match) return [];
  const observedAtMs = Date.parse(match[1]!);
  if (!Number.isFinite(observedAtMs)) return [];
  let record: NativeRecord;
  try {
    record = JSON.parse(match[2]!) as NativeRecord;
  } catch {
    return [];
  }
  const payload = asRecord(record.event?.payload);
  const driver = record.provider;
  if (!payload || !driver) return [];
  const instanceId = INSTANCE_PATTERN.exec(record.providerSessionId ?? "")?.[1] ?? driver;
  const windows =
    driver === "codex"
      ? codexWindows(payload, match[1]!)
      : driver === "claudeAgent"
        ? claudeWindows(payload)
        : [];
  return windows.map((window) => ({ instanceId, driver, observedAtMs, window }));
}
