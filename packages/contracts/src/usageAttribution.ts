import * as Schema from "effect/Schema";

import {
  EnvironmentId,
  ForwardCompatibleArray,
  NodeId,
  ProjectId,
  ThreadId,
} from "./baseSchemas.ts";
import { UsageBucket, UsageSummary } from "./usage.ts";

export const UsageSubject = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("thread"),
    id: ThreadId,
    projectId: ProjectId,
    title: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("subagent"),
    id: NodeId,
    threadId: ThreadId,
    projectId: ProjectId,
    title: Schema.String,
  }),
]);
export type UsageSubject = typeof UsageSubject.Type;

export const UsageOwnership = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("assigned"), subjectKey: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("unassigned"),
    reason: Schema.Literals(["noSession", "noMatch", "ambiguous"]),
  }),
]);
export type UsageOwnership = typeof UsageOwnership.Type;

export const UsageAttributedBucket = Schema.Struct({
  ...UsageBucket.fields,
  ownership: UsageOwnership,
});
export type UsageAttributedBucket = typeof UsageAttributedBucket.Type;

export const UsageAttributionLink = Schema.Struct({
  parentThreadId: ThreadId,
  child: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("local"), subjectKey: Schema.String }),
    Schema.Struct({
      kind: Schema.Literal("remote"),
      environmentId: EnvironmentId,
      threadId: ThreadId,
    }),
  ]),
});
export type UsageAttributionLink = typeof UsageAttributionLink.Type;

export const UsageAttribution = Schema.Struct({
  ...UsageSummary.fields,
  buckets: ForwardCompatibleArray(UsageAttributedBucket),
  subjects: ForwardCompatibleArray(UsageSubject),
  projects: ForwardCompatibleArray(Schema.Struct({ id: ProjectId, title: Schema.String })),
  links: ForwardCompatibleArray(UsageAttributionLink),
});
export type UsageAttribution = typeof UsageAttribution.Type;

export function usageSubjectKey(subject: Pick<UsageSubject, "kind" | "id">): string {
  return `${subject.kind}:${subject.id}`;
}
