import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { getNewProjectPathPreview } from "@t3tools/client-runtime/operations/projects";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import { threadCanStartHandoff } from "@t3tools/client-runtime/state/peerLinks";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ProjectCreateNewResult } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useRef, useState } from "react";
import { canTurnThreadIntoProject } from "../../hooks/useThreadActions";
import { m } from "../../i18n/messages";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readThreadShell } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { environmentServerConfigsAtom } from "../../state/server";
import { readCanMoveThreadWorkspace } from "../../state/threadWorkspace";
import { useAtomCommand } from "../../state/use-atom-command";
import type { SidebarThreadSummary } from "../../types";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";

export function selectedChatsProjectRoot(chats: readonly SidebarThreadSummary[]) {
  const environmentId = chats[0]?.environmentId;
  if (
    !environmentId ||
    !readCanMoveThreadWorkspace(environmentId) ||
    !appAtomRegistry.get(projectEnvironment.createNew.permissionAtom(environmentId))
  )
    return null;
  const root = appAtomRegistry
    .get(environmentServerConfigsAtom)
    .get(environmentId)?.newProjectsRoot;
  if (!root) return null;
  return chats.every((chat) => {
    const ref = scopeThreadRef(environmentId, chat.id);
    const current = readThreadShell(ref);
    return (
      chat.environmentId === environmentId &&
      current &&
      current.projectId === chat.projectId &&
      current.worktreePath === chat.worktreePath &&
      current.lineage.relationshipToParent !== "subagent" &&
      threadCanStartHandoff(current.handoff) &&
      threadRuntimeCanArchive(current.runtime) &&
      current.runtime?.status !== "waiting" &&
      current.runtime?.status !== "queued" &&
      canTurnThreadIntoProject(ref)
    );
  })
    ? root
    : null;
}

export function CreateProjectWithChatsDialog({
  chats,
  close,
  onCreated,
}: {
  readonly chats: readonly SidebarThreadSummary[];
  readonly close: () => void;
  readonly onCreated: () => void;
}) {
  const gt = useGT();
  const create = useAtomCommand(projectEnvironment.createNew, { reportFailure: false });
  const move = useAtomCommand(projectEnvironment.moveThreadWorkspace, { reportFailure: false });
  const [name, setName] = useState("");
  const [project, setProject] = useState<ProjectCreateNewResult | null>(null);
  const [remaining, setRemaining] = useState(chats);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const root = selectedChatsProjectRoot(remaining);
  const path =
    project?.workspaceRoot ??
    (root && name.trim() ? getNewProjectPathPreview(root, name.trim()) : root);
  const unavailable = gt`Thread action unavailable`;
  const submit = async () => {
    if (busy.current || !name.trim()) return;
    if (!selectedChatsProjectRoot(remaining)) {
      setError(unavailable);
      return;
    }
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      const environmentId = chats[0]!.environmentId;
      let destination = project;
      if (!destination) {
        const result = await create({ environmentId, input: { name: name.trim() } });
        if (result._tag === "Failure") {
          setError(
            errorDisplayMessage(squashAtomCommandFailure(result), m) ??
              gt`Could not create the project`,
          );
          return;
        }
        destination = result.value;
        setProject(destination);
        onCreated();
        if (destination.commitError)
          toastManager.add({
            type: "warning",
            title: gt`Created ${{ name: name.trim() }} without a first commit`,
            description: destination.commitError,
          });
      }
      for (const [index, chat] of remaining.entries()) {
        if (!selectedChatsProjectRoot([chat])) {
          setError(chat.title + ": " + unavailable);
          return;
        }
        const result = await move({
          environmentId,
          input: {
            threadId: chat.id,
            target: { type: "project", projectId: destination.projectId },
          },
        });
        if (result._tag === "Failure") {
          setError(
            chat.title +
              ": " +
              (errorDisplayMessage(squashAtomCommandFailure(result), m) ??
                gt`Could not change the workspace.`),
          );
          return;
        }
        setRemaining(remaining.slice(index + 1));
      }
      toastManager.add({
        type: "success",
        title: gt`Project created`,
        description: destination.workspaceRoot,
      });
      close();
    } finally {
      busy.current = false;
      setPending(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy.current) close();
      }}
    >
      <DialogPopup initialFocus={input} showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>
            <T>Create project with selected chats…</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Each chat continues in the new project folder. Existing files stay in their original
              folders.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form
            id="project-with-chats"
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <Input
              ref={input}
              aria-label={gt`Project name`}
              placeholder={gt`Project name`}
              value={name}
              onValueChange={setName}
              maxLength={200}
              disabled={pending || !!project}
            />
            <div className="break-all text-xs text-muted-foreground">{path}</div>
            {project && (
              <div role="status">
                <T>Project created</T> · {chats.length - remaining.length}/{chats.length}
              </div>
            )}
            <ul className="max-h-48 overflow-y-auto text-sm">
              {remaining.map((chat) => (
                <li key={chat.id} className="break-words">
                  {chat.title}
                </li>
              ))}
            </ul>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={close}>
            {project ? <T>Close</T> : <T>Cancel</T>}
          </Button>
          <Button type="submit" form="project-with-chats" disabled={pending || !name.trim()}>
            {pending ? <T>Saving…</T> : project ? <T>Try again</T> : <T>Create project</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
