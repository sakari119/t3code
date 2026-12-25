import {
  type UsageAttributionLink,
  type UsageOwnership,
  type UsageSubject,
  usageSubjectKey,
} from "@t3tools/contracts/usageAttribution";
import type { UsageBucket, UsageProviderKind } from "@t3tools/contracts/usage";

export interface UsageSessionOwner {
  readonly provider: UsageProviderKind;
  readonly nativeId: string;
  readonly subject: UsageSubject;
  readonly parentSessionIds?: readonly string[];
  readonly nativeSubagent?: boolean;
}

/** IDs and transcript paths are evidence. Working directories and timestamps are not ownership. */
export function makeUsageOwnership(owners: readonly UsageSessionOwner[]) {
  const sessions = new Map<string, Map<string, UsageSubject>>();
  const agents = new Map<string, UsageSessionOwner[]>();
  for (const owner of owners) {
    const subjectKey = usageSubjectKey(owner.subject);
    const key = `${owner.provider}\u0000${owner.nativeId}`;
    if (owner.nativeSubagent) {
      const matches = agents.get(key) ?? [];
      matches.push(owner);
      agents.set(key, matches);
    } else {
      const matches = sessions.get(key) ?? new Map();
      matches.set(subjectKey, owner.subject);
      sessions.set(key, matches);
    }
  }
  const resolve = (bucket: UsageBucket): UsageOwnership => {
    const session = bucket.session;
    if (!session) return { kind: "unassigned", reason: "noSession" };
    const agent =
      bucket.provider === "claude"
        ? /\/subagents\/agent-([^/]+)\.jsonl$/.exec(
            session.transcriptPath.replaceAll("\\", "/"),
          )?.[1]
        : undefined;
    let matches: ReadonlyMap<string, UsageSubject> | undefined;
    if (agent !== undefined) {
      const candidates = agents.get(`${bucket.provider}\u0000${agent}`) ?? [];
      matches = new Map(
        candidates
          .filter((owner) => owner.parentSessionIds?.includes(session.id))
          .map((owner) => [usageSubjectKey(owner.subject), owner.subject]),
      );
    } else {
      matches = sessions.get(`${bucket.provider}\u0000${session.id}`);
    }
    if (!matches?.size) return { kind: "unassigned", reason: session.id ? "noMatch" : "noSession" };
    if (matches.size > 1) return { kind: "unassigned", reason: "ambiguous" };
    for (const subjectKey of matches.keys()) return { kind: "assigned", subjectKey };
    return { kind: "unassigned", reason: "noMatch" };
  };
  return { resolve };
}

export function uniqueUsageLinks(links: readonly UsageAttributionLink[]): UsageAttributionLink[] {
  return [...new Map(links.map((link) => [JSON.stringify(link), link])).values()];
}
