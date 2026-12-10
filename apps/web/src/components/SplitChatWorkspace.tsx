import { useRef } from "react";
import { useGT } from "gt-react";
import { XIcon, Columns2Icon } from "lucide-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ThreadRouteTarget } from "../threadRoutes";
import { useSplitChatStore } from "../splitChatStore";
import { useQuietThreadShell } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { ComposerHandleContext } from "../composerHandleContext";
import { threadContextDropTargetProps, useThreadContextDrop } from "./chat/threadContextDrag";
import { ThreadRouteView } from "./ThreadRouteView";
import { Button } from "./ui/button";
import { useNavigate } from "@tanstack/react-router";
import { buildThreadRouteParams } from "../threadRoutes";
import { cn } from "../lib/utils";

export function SplitChatWorkspace({
  target,
  background,
}: {
  target: ThreadRouteTarget;
  background: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const companion = useSplitChatStore((store) => store.companion);
  const close = useSplitChatStore((store) => store.close);
  const shell = useQuietThreadShell(companion);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const key = target.kind === "server" ? scopedThreadKey(target.threadRef) : target.draftId;
  const split =
    !background &&
    companion !== null &&
    (target.kind !== "server" || scopedThreadKey(companion) !== key);
  const dropRef = useRef<HTMLDivElement>(null);
  useThreadContextDrop(
    dropRef,
    target.kind === "server" ? target.threadRef.environmentId : primaryEnvironmentId,
    key,
    (refs) => {
      const ref = refs[0];
      if (ref && (target.kind !== "server" || scopedThreadKey(ref) !== key))
        useSplitChatStore.getState().open(ref);
    },
  );
  return (
    <div
      ref={dropRef}
      {...threadContextDropTargetProps()}
      data-split-workspace
      className="group/split relative flex h-dvh min-h-0 min-w-0 flex-1 overflow-hidden"
      inert={background}
    >
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 [&>main]:w-full",
          split && "transform-[translateZ(0)] [--workspace-controls-right:12px]",
        )}
      >
        <ThreadRouteView target={target} background={background} />
      </div>
      {split ? (
        <section
          data-side-chat-pane={companion.threadId}
          className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-border"
          aria-label={gt`Second chat`}
        >
          <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
            <Columns2Icon className="size-4 shrink-0 text-muted-foreground" />
            <button
              type="button"
              className="min-w-0 flex-1 cursor-pointer truncate text-left text-sm"
              aria-label={gt`Make ${{ title: shell?.title ?? gt`Chat` }} the main chat`}
              onClick={() => {
                if (target.kind === "server") useSplitChatStore.getState().open(target.threadRef);
                else close();
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: buildThreadRouteParams(companion),
                });
              }}
            >
              {shell?.title ?? gt`Chat`}
            </button>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Close split chat`}
              onClick={close}
            >
              <XIcon />
            </Button>
          </div>
          <div className="flex min-h-0 flex-1 [&>main]:h-full [&>main]:w-full">
            <ComposerHandleContext value={null}>
              <ThreadRouteView
                target={{ kind: "server", threadRef: companion }}
                background={background}
                secondary
              />
            </ComposerHandleContext>
          </div>
        </section>
      ) : null}
      <div className="pointer-events-none absolute inset-y-0 right-0 z-50 hidden w-1/2 items-center justify-center border-2 border-primary bg-background/90 text-sm group-data-[thread-context-over]/split:flex">
        {gt`Drop to open beside this chat`}
      </div>
    </div>
  );
}
