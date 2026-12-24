import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { sentMessageFromToolItem } from "@t3tools/shared/toolOutput";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import {
  defaultNotificationLayout,
  notificationText,
  type NotificationLayout,
} from "./notificationLayout";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AsyncResult, Atom } from "effect/reactivity";
import { getMessages, msg } from "gt-react-native";
import { appAtomRegistry as registry } from "../../state/atom-registry";
import { environmentThreadDetails, environmentThreadShells } from "../../state/threads";
import { environmentProjects } from "../../state/projects";
import { mobilePreferencesAtom } from "../../state/preferences";
import { usesLocalAgentNotifications } from "./capabilities";
import { cancelLocalNotification, updateLocalNotification } from "./androidNotifications";
import { localNotificationPreferences } from "./localNotificationPreferences";
import { notificationStatusAtom } from "./notificationPermissions";
import { requestThreadMessageJump } from "../threads/threadMessageJump";
import { scopedThreadKey } from "../../lib/scopedEntities";

const labels = {
  working: msg({ context: "thread status" })`Working`,
  waiting: msg({ context: "thread status" })`Waiting`,
  preparing: msg({ context: "thread status, its workspace is being set up" })`Setting up`,
  input: msg({ context: "thread status, waiting for user input" })`Input`,
  action: msg({ context: "thread status, waiting for user action" })`Action required`,
  approval: msg({ context: "thread status, waiting for approval" })`Approval`,
  request: msg({ context: "thread status, a guest request is waiting" })`Request`,
  limited: msg({ context: "thread status, usage limit reached" })`Limited`,
  failed: msg({ context: "thread status" })`Failed`,
  done: msg({ context: "thread status, turn finished" })`Done`,
  stopped: msg({ context: "how a workflow run ended" })`Stopped`,
};

type Status = keyof typeof labels;
function activity(thread: EnvironmentThreadShell, previous: Status | undefined): Status | null {
  const status = resolveThreadListStatus(thread);
  if (status === "connecting" || status === "reconnecting" || status === "offline") return null;
  if (status === "failed" || status === "limited") return previous ? status : null;
  if (status === "working" && thread.runtime?.status === "waiting") return "waiting";
  if (status !== "ready") return status;
  if (!previous) return null;
  switch (thread.latestRun?.status) {
    case "completed":
      return "done";
    case "failed":
      return "failed";
    case "interrupted":
    case "cancelled":
      return "stopped";
    default:
      return null;
  }
}

interface Watch {
  visible: boolean;
  status: Status;
  runId: string | undefined;
  title: string;
  project: string;
  model: string;
  branch: string;
  layout: NotificationLayout;
  preview: string;
  unsubscribe: () => void;
}

export function installLocalAgentNotifications() {
  if (!usesLocalAgentNotifications()) return () => {};
  const watches = new Map<string, Watch>();
  const reportWatches = new Map<string, () => void>();
  const seenReports = new Set<string>();
  const inputs = Atom.make((get) => {
    const prefs = get(mobilePreferencesAtom);
    if (get(notificationStatusAtom) !== "enabled" || !AsyncResult.isSuccess(prefs)) return null;
    return {
      ...localNotificationPreferences(prefs.value),
      layout: prefs.value.notificationLayout ?? defaultNotificationLayout,
      threads: get(environmentThreadShells.threadShellsAtom),
      projects: get(environmentProjects.projectsAtom),
    };
  });
  function remove(path: string) {
    watches.get(path)?.unsubscribe();
    watches.delete(path);
    cancelLocalNotification(path);
  }
  function reset() {
    for (const watch of watches.values()) watch.unsubscribe();
    watches.clear();
    for (const unsubscribe of reportWatches.values()) unsubscribe();
    reportWatches.clear();
    cancelLocalNotification(null);
  }
  reset();
  const stop = registry.subscribe(
    inputs,
    (input) => {
      if (!input) {
        reset();
        return;
      }
      const keep = new Set<string>();
      for (const thread of input.threads) {
        if (
          (!input.notifySubagents &&
            (thread.lineage.relationshipToParent === "subagent" || thread.delegatedFrom != null)) ||
          thread.archivedAt ||
          thread.settledAt ||
          (thread.snoozedUntil && Date.parse(thread.snoozedUntil) > Date.now())
        )
          continue;
        const path = `/threads/${encodeURIComponent(thread.environmentId)}/${encodeURIComponent(thread.id)}`;
        const prev = watches.get(path);
        const status = activity(
          !input.notifySubagents && thread.pendingSubagentRequest
            ? { ...thread, pendingSubagentRequest: null }
            : thread,
          prev?.status,
        );
        if (!status) continue;
        const ongoing = status === "working" || status === "waiting" || status === "preparing";
        const visible = {
          working: input.notifyWorking,
          preparing: input.notifyWorking,
          waiting: input.notifyWaiting,
          input: input.notifyInput,
          action: input.notifyInput,
          approval: input.notifyInput,
          request: input.notifyInput,
          done: input.notifyCompleted,
          failed: true,
          limited: true,
          stopped: true,
        }[status];
        keep.add(path);
        const { layout } = input;
        const project = layout.hidden.includes("project")
          ? undefined
          : input.projects.find(
              (p) => p.environmentId === thread.environmentId && p.id === thread.projectId,
            );
        const title = thread.title;
        const projectName = project && !project.isScratch ? project.title : "";
        const model = layout.hidden.includes("model")
          ? ""
          : formatModelSlugName(thread.modelSelection.model);
        const branch = layout.hidden.includes("branch") ? "" : (thread.branch ?? "");
        const showPreview = !layout.hidden.includes("preview");
        const runId = thread.latestRun?.runId;
        if (
          prev &&
          prev.visible === visible &&
          prev.status === status &&
          prev.layout === layout &&
          prev.project === projectName &&
          prev.branch === branch &&
          prev.model === model &&
          prev.title === title &&
          prev.runId === runId
        )
          continue;
        prev?.unsubscribe();
        const watch: Watch = {
          visible,
          status,
          title,
          project: projectName,
          layout,
          model,
          branch,
          runId,
          preview: showPreview && prev?.runId === runId ? (prev?.preview ?? "") : "",
          unsubscribe: () => {},
        };
        watches.set(path, watch);
        if (!visible) {
          if (prev?.visible) cancelLocalNotification(path);
          continue;
        }
        const post = async (alert: boolean) => {
          const m = await getMessages();
          if (watches.get(path) !== watch) return;
          const text = notificationText(layout, {
            title,
            project: projectName,
            model,
            branch,
            status: m(labels[status]),
            preview: watch.preview,
          });
          updateLocalNotification(path, text.title, text.body, alert, ongoing);
        };
        void post(!ongoing && (prev?.status !== status || prev.runId !== runId));
        if (!runId || !ongoing || !showPreview) continue;
        const detail = environmentThreadDetails.threadAtom({
          environmentId: thread.environmentId,
          threadId: thread.id,
        });
        let timer: ReturnType<typeof setTimeout> | undefined;
        const unsubscribe = registry.subscribe(
          detail,
          () => {
            if (timer !== undefined) return;
            timer = setTimeout(() => {
              timer = undefined;
              const items = registry.get(detail)?.projection.turnItems;
              const last = items?.findLast(
                (item) =>
                  item.type === "assistant_message" &&
                  item.runId === runId &&
                  !item.parentItemId &&
                  item.text.trim().length > 0,
              );
              if (last?.type !== "assistant_message") return;
              const line = last.text
                .trimStart()
                .slice(0, 160)
                .split(/[\r\n]/, 1)[0]
                ?.trim();
              if (line && line !== watch.preview) {
                watch.preview = line;
                void post(false);
              }
            }, 1500);
          },
          { immediate: true },
        );
        watch.unsubscribe = () => {
          clearTimeout(timer);
          unsubscribe();
        };
      }
      for (const path of watches.keys()) if (!keep.has(path)) remove(path);
    },
    { immediate: true },
  );

  const stopReports = registry.subscribe(
    Atom.make((get) => {
      const prefs = get(mobilePreferencesAtom);
      if (get(notificationStatusAtom) !== "enabled" || !AsyncResult.isSuccess(prefs)) return null;
      return get(environmentThreadShells.threadShellsAtom);
    }),
    (threads) => {
      if (!threads) {
        for (const unsubscribe of reportWatches.values()) unsubscribe();
        reportWatches.clear();
        return;
      }
      const keep = new Set<string>();
      for (const thread of threads) {
        const key = `${thread.environmentId}:${thread.id}`;
        keep.add(key);
        if (reportWatches.has(key)) continue;
        const detail = environmentThreadDetails.threadAtom({
          environmentId: thread.environmentId,
          threadId: thread.id,
        });
        let initialized = false;
        const unsubscribe = registry.subscribe(
          detail,
          (state) => {
            if (!state) return;
            const items = state.projection.turnItems;
            if (!initialized) {
              initialized = true;
              for (const item of items) {
                if (isNotifyUserReport(item)) seenReports.add(`${key}:${item.id}`);
              }
              return;
            }
            for (const item of items) {
              if (!isNotifyUserReport(item)) continue;
              const reportKey = `${key}:${item.id}`;
              if (seenReports.has(reportKey)) continue;
              const text = sentMessageFromToolItem(item);
              if (!text) continue;
              seenReports.add(reportKey);
              const path = `/threads/${encodeURIComponent(thread.environmentId)}/${encodeURIComponent(thread.id)}?jumpItemId=${encodeURIComponent(item.id)}`;
              updateLocalNotification(path, thread.title, text, true, false);
            }
          },
          { immediate: true },
        );
        reportWatches.set(key, unsubscribe);
      }
      for (const [key, unsubscribe] of reportWatches) {
        if (keep.has(key)) continue;
        unsubscribe();
        reportWatches.delete(key);
      }
    },
    { immediate: true },
  );
  return () => {
    stop();
    stopReports();
    reset();
  };
}

function isNotifyUserReport(
  item: { readonly type: string; readonly status?: string; readonly toolName?: string | null },
): item is {
  readonly type: "dynamic_tool";
  readonly status: "completed";
  readonly toolName: string;
  readonly id: string;
  readonly output?: unknown;
} {
  return (
    item.type === "dynamic_tool" &&
    item.status === "completed" &&
    resolveT3McpToolId(item.toolName) === "notify_user"
  );
}

export function requestJumpFromReportLink(path: string): string {
  const match = /^(?:[a-z][\w+.-]*:\/\/)?\/?threads\/([^/?#]+)\/([^/?#]+)\?jumpItemId=([^&#]+)$/i.exec(path);
  if (!match?.[1] || !match[2] || !match[3]) return path;
  try {
    const environmentId = decodeURIComponent(match[1]);
    const threadId = decodeURIComponent(match[2]);
    const itemId = decodeURIComponent(match[3]);
    requestThreadMessageJump(
      scopedThreadKey(EnvironmentId.make(environmentId), ThreadId.make(threadId)),
      MessageId.make(itemId),
    );
    return `/threads/${match[1]}/${match[2]}`;
  } catch {
    return path;
  }
}
