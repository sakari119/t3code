import { EnvironmentId, NodeId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import {
  type UsageAttribution as UsageAttributionResult,
  type UsageAttributionLink,
  type UsageSubject,
  usageSubjectKey,
} from "@t3tools/contracts/usageAttribution";
import { UsageReadError, type UsageSummaryInput } from "@t3tools/contracts/usage";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { BUILT_IN_USAGE_DRIVERS } from "../provider/builtInDrivers.ts";
import * as UsageService from "./UsageService.ts";
import { makeUsageOwnership, uniqueUsageLinks, type UsageSessionOwner } from "./usageOwnership.ts";

const ThreadRow = Schema.Struct({
  thread_id: ThreadId,
  project_id: ProjectId,
  title: Schema.String,
  parent_thread_id: Schema.NullOr(ThreadId),
  relationship: Schema.NullOr(Schema.String),
});
const NativeRow = Schema.Struct({
  thread_id: ThreadId,
  provider_thread_id: Schema.String,
  driver: ProviderDriverKind,
  native_id: Schema.String,
});
const AgentRow = Schema.Struct({
  subagent_id: NodeId,
  thread_id: ThreadId,
  child_thread_id: Schema.NullOr(ThreadId),
  provider_thread_id: Schema.NullOr(Schema.String),
  driver: ProviderDriverKind,
  native_id: Schema.NullOr(Schema.String),
  title: Schema.NullOr(Schema.String),
  remote_environment_id: Schema.NullOr(EnvironmentId),
  remote_thread_id: Schema.NullOr(ThreadId),
});
const ProjectRow = Schema.Struct({ id: ProjectId, title: Schema.String });

export class UsageAttribution extends Context.Service<
  UsageAttribution,
  {
    readonly read: (
      input: UsageSummaryInput,
    ) => Effect.Effect<UsageAttributionResult, UsageReadError>;
  }
>()("t3/usage/UsageAttribution") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const usage = yield* UsageService.UsageService;
  const providers = new Map(
    BUILT_IN_USAGE_DRIVERS.flatMap((driver) =>
      driver.usage ? [[driver.driverKind, driver.usage.provider] as const] : [],
    ),
  );

  const read = Effect.fn("UsageAttribution.read")(function* (input: UsageSummaryInput) {
    const { ifRevision: _ifRevision, ...window } = input;
    const summary = yield* usage.readSummary({ ...window, groupBySession: true });
    const metadata = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const threads = yield* sql`
        SELECT thread_id, project_id, title,
          json_extract(payload_json, '$.lineage.parentThreadId') AS parent_thread_id,
          json_extract(payload_json, '$.lineage.relationshipToParent') AS relationship
        FROM orchestration_v2_projection_threads
      `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(ThreadRow))));
          const native = yield* sql`
        SELECT thread_id, provider_thread_id, COALESCE(driver, provider) AS driver,
          json_extract(payload_json, '$.nativeThreadRef.nativeId') AS native_id
        FROM orchestration_v2_projection_provider_threads
        WHERE json_extract(payload_json, '$.nativeThreadRef.strength') = 'strong'
          AND thread_id IS NOT NULL
          AND json_extract(payload_json, '$.nativeThreadRef.nativeId') IS NOT NULL
        UNION
        SELECT t.thread_id, t.provider_thread_id, COALESCE(p.driver, p.provider) AS driver,
          json_extract(t.payload_json, '$.nativeThreadRef.nativeId') AS native_id
        FROM orchestration_v2_projection_provider_turns t
        JOIN orchestration_v2_projection_provider_threads p ON p.provider_thread_id = t.provider_thread_id
        WHERE json_extract(t.payload_json, '$.nativeThreadRef.strength') = 'strong'
          AND json_extract(t.payload_json, '$.nativeThreadRef.nativeId') IS NOT NULL
      `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(NativeRow))));
          const agents = yield* sql`
        SELECT subagent_id, thread_id, child_thread_id, provider_thread_id, COALESCE(driver, provider) AS driver,
          CASE WHEN json_extract(payload_json, '$.nativeTaskRef.strength') = 'strong'
            THEN json_extract(payload_json, '$.nativeTaskRef.nativeId') END AS native_id,
          json_extract(payload_json, '$.title') AS title,
          json_extract(payload_json, '$.remoteChild.environmentId') AS remote_environment_id,
          json_extract(payload_json, '$.remoteChild.threadId') AS remote_thread_id
        FROM orchestration_v2_projection_subagents
      `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(AgentRow))));
          const projects = yield* sql`SELECT project_id AS id, title FROM projection_projects`.pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(ProjectRow))),
          );
          return { threads, native, agents, projects };
        }),
      )
      .pipe(
        Effect.mapError(
          (cause) =>
            new UsageReadError({
              reason: "scanFailed",
              detail: "Could not read thread usage ownership.",
              cause,
            }),
        ),
      );

    const threads = new Map(
      metadata.threads.map((thread) => [
        thread.thread_id,
        {
          kind: "thread",
          id: thread.thread_id,
          projectId: thread.project_id,
          title: thread.title,
        } satisfies UsageSubject,
      ]),
    );
    const links: UsageAttributionLink[] = metadata.threads.flatMap((thread) =>
      thread.relationship === "subagent" && thread.parent_thread_id !== null
        ? [
            {
              parentThreadId: thread.parent_thread_id,
              child: { kind: "local", subjectKey: `thread:${thread.thread_id}` },
            },
          ]
        : [],
    );
    const owners: UsageSessionOwner[] = [];
    const agentSubjects: UsageSubject[] = [];
    const providerThreadOwners = new Map<string, UsageSubject | null>();
    for (const agent of metadata.agents) {
      if (agent.remote_environment_id !== null && agent.remote_thread_id !== null) {
        links.push({
          parentThreadId: agent.thread_id,
          child: {
            kind: "remote",
            environmentId: agent.remote_environment_id,
            threadId: agent.remote_thread_id,
          },
        });
        continue;
      }
      const parent = threads.get(agent.thread_id);
      if (!parent) continue;
      if (agent.child_thread_id !== null && !threads.has(agent.child_thread_id)) {
        links.push({
          parentThreadId: agent.thread_id,
          child: { kind: "local", subjectKey: `thread:${agent.child_thread_id}` },
        });
        if (agent.provider_thread_id !== null)
          providerThreadOwners.set(agent.provider_thread_id, null);
        continue;
      }
      const subject: UsageSubject = (agent.child_thread_id === null
        ? undefined
        : threads.get(agent.child_thread_id)) ?? {
        kind: "subagent",
        id: agent.subagent_id,
        threadId: agent.thread_id,
        projectId: parent.projectId,
        title: agent.title ?? "",
      };
      agentSubjects.push(subject);
      links.push({
        parentThreadId: agent.thread_id,
        child: { kind: "local", subjectKey: usageSubjectKey(subject) },
      });
      if (agent.provider_thread_id !== null)
        providerThreadOwners.set(agent.provider_thread_id, subject);
      const provider = providers.get(agent.driver);
      if (provider && agent.native_id)
        owners.push({
          provider,
          nativeId: agent.native_id,
          subject,
          ...(provider === "claude"
            ? {
                nativeSubagent: true,
                parentSessionIds: metadata.native
                  .filter((row) => row.thread_id === agent.thread_id && row.driver === agent.driver)
                  .map((row) => row.native_id),
              }
            : {}),
        });
    }
    for (const row of metadata.native) {
      const provider = providers.get(row.driver);
      const subject = providerThreadOwners.has(row.provider_thread_id)
        ? providerThreadOwners.get(row.provider_thread_id)
        : threads.get(row.thread_id);
      if (provider && subject) owners.push({ provider, nativeId: row.native_id, subject });
    }
    const ownership = makeUsageOwnership(owners);
    const subjects = new Map(
      [...threads.values(), ...agentSubjects].map((subject) => [usageSubjectKey(subject), subject]),
    );
    // Ownership can change without transcript changes. Do not advertise a transcript-only revision.
    const { revision: _revision, notModified: _notModified, ...result } = summary;
    return {
      ...result,
      buckets: summary.buckets.map((bucket) => ({
        ...bucket,
        ownership: ownership.resolve(bucket),
      })),
      subjects: [...subjects.values()],
      projects: metadata.projects,
      links: uniqueUsageLinks(links),
    } satisfies UsageAttributionResult;
  });
  return { read };
});

export const layer = Layer.effect(UsageAttribution, make);
