import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import { ClaudeProviderCapabilities } from "./Adapters/ClaudeAdapter.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const forkCases = (
  [
    ["codex", "interrupted"],
    ["claudeAgent", "failed"],
  ] as const
).map(([driverName, status]) => {
  const driver = ProviderDriverKind.make(driverName);
  const instanceId = ProviderInstanceId.make(driver);
  const modelSelection = { instanceId, model: "test-model" };
  const adapter: ProviderAdapter.ProviderAdapter["Service"] = {
    instanceId,
    driver,
    getCapabilities: () =>
      Effect.succeed(driver === "codex" ? CodexProviderCapabilities : ClaudeProviderCapabilities),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
    openSession: () => Effect.die("Execution is paused after dispatch for handoff inspection"),
  };
  const layer = ProviderReplayHarness.layerWithRegistry(
    { name: `fork-boundary-${driver}` },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { runEffectWorker: false },
  );

  return { driver, status, instanceId, modelSelection, adapter, layer };
});

it.effect.each([1, 2] as const)(
  "edits before run %s while preserving the source and shared folder",
  (boundary) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const sink = yield* EventSink.EventSinkV2;
      const now = yield* DateTime.now;
      const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "test-model" };
      const sourceThreadId = ThreadId.make("edit-source");
      const targetThreadId = ThreadId.make("edit-target");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("edit-create"),
        threadId: sourceThreadId,
        projectId: ProjectId.make("edit-project"),
        title: "Original",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: "main",
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      yield* sink.write({
        events: [1, 2].map((ordinal) => ({
          id: EventId.make(`edit-run-${ordinal}`),
          type: "run.created" as const,
          threadId: sourceThreadId,
          runId: RunId.make(`edit-run-${ordinal}`),
          occurredAt: now,
          payload: {
            id: RunId.make(`edit-run-${ordinal}`),
            threadId: sourceThreadId,
            ordinal,
            providerInstanceId: modelSelection.instanceId,
            modelSelection,
            providerThreadId: null,
            userMessageId: MessageId.make(`edit-message-${ordinal}`),
            rootNodeId: null,
            activeAttemptId: null,
            status: "completed" as const,
            requestedAt: now,
            startedAt: now,
            completedAt: now,
            checkpointId: null,
            contextHandoffId: null,
          },
        })),
      });
      const before = yield* orchestrator.getThreadProjection(sourceThreadId);
      yield* orchestrator.dispatch({
        type: "thread.fork",
        commandId: CommandId.make("edit-fork"),
        sourceThreadId,
        targetThreadId,
        sourcePoint: { type: "before_run", runId: RunId.make(`edit-run-${boundary}`) },
        createdBy: "user",
        creationSource: "web",
      });
      const target = yield* orchestrator.getThreadProjection(targetThreadId);
      assert.equal(target.thread.projectId, before.thread.projectId);
      assert.equal(target.thread.worktreePath, before.thread.worktreePath);
      assert.equal(target.thread.branch, before.thread.branch);
      const sourceAfter = yield* orchestrator.getThreadProjection(sourceThreadId);
      assert.deepEqual(sourceAfter.thread, before.thread);
      assert.deepEqual(sourceAfter.messages, before.messages);
      assert.deepEqual(sourceAfter.runs, before.runs);
      if (boundary === 1) {
        assert.lengthOf(target.contextTransfers, 0);
        assert.lengthOf(target.runs, 0);
        assert.lengthOf(target.messages, 0);
      } else {
        assert.equal(target.thread.forkedFrom?.type, "run");
        assert.equal(target.contextTransfers[0]?.sourcePoint.runId, RunId.make("edit-run-1"));
      }
    }).pipe(Effect.provide(forkCases[0]!.layer)),
);
