import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react";
import { useWorkspaceInterface } from "../../hooks/useWorkspaceInterface";
import { tickTextContent } from "../../lib/tickTextContent";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { useAtomValue } from "@effect/atom-react";
import { serverEnvironment } from "../../state/server";

export function JobElapsedTime({ thread }: { thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const m = useMessages();
  const enabled = useWorkspaceInterface("jobElapsedTime");
  const memoryRecoveryEnabled = useAtomValue(
    serverEnvironment.configValueAtom(thread.environmentId),
    (config) => config?.settings.autoResumeMemoryKilledThreads === true,
  );
  const start = thread.latestUserAuthoredMessageAt ?? thread.latestUserMessageAt;
  if (!enabled || start === null) return null;
  const startMs = Date.parse(start);
  if (!Number.isFinite(startMs)) return null;
  const status = thread.runtime?.status;
  const live =
    status === "preparing" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting" ||
    thread.remoteWorking === true ||
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks) ||
    (memoryRecoveryEnabled &&
      thread.runtime?.lastErrorCode === "oom_kill" &&
      thread.latestRun?.stopRequested !== true);
  const endMs = thread.latestRun?.completedAt ? Date.parse(thread.latestRun.completedAt) : startMs;
  return (
    <span
      className="text-xs tabular-nums"
      aria-description={gt`Total elapsed time since your latest prompt`}
      data-job-elapsed-time
      ref={tickTextContent(
        (now) => formatDuration(Math.max(0, (live ? now : Math.max(startMs, endMs)) - startMs), m),
        live,
      )}
    />
  );
}
