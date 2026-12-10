import { Button } from "../ui/button";
import { useState } from "react";
import { ChevronRightIcon, MessageSquareIcon } from "lucide-react";
import { T, useGT, useLocale } from "gt-react";
import type { UsageAttributionView, AttributedUsageTotals } from "@t3tools/shared/usageAttribution";
import { formatTokens, formatUsd, formatPercent } from "@t3tools/shared/usageFormat";
import { useProjects } from "../../state/entities";
import { ProjectFavicon } from "../ProjectFavicon";
import { UsageDetailsDisclosure } from "./UsageDetailsDisclosure";
import { cn } from "../../lib/utils";

export function UsageProjectTable({
  view,
  metric,
}: {
  readonly view: UsageAttributionView;
  readonly metric: "cost" | "tokens";
}) {
  const gt = useGT();
  const locale = useLocale();
  const knownProjects = useProjects();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [showAll, setShowAll] = useState<ReadonlySet<string>>(new Set());
  const value = (totals: AttributedUsageTotals) =>
    metric === "tokens" ? totals.tokens : totals.costUsd;
  const projects = [...view.projects].sort((a, b) => value(b.totals) - value(a.totals));
  const peak = Math.max(0, ...projects.map((project) => value(project.totals)));
  const cells = (totals: AttributedUsageTotals, denominator: number) => (
    <>
      <td className="py-2.5 pl-6 text-right text-foreground tabular-nums">
        {totals.costUsd === 0 && totals.unpricedTokens > 0
          ? gt`Unpriced`
          : formatUsd(totals.costUsd, locale)}
      </td>
      <td className="hidden py-2.5 pl-6 text-right tabular-nums sm:table-cell">
        {denominator > 0 &&
        (metric === "tokens" || totals.costUsd > 0 || totals.unpricedTokens === 0)
          ? formatPercent(value(totals) / denominator, undefined, locale)
          : ""}
      </td>
      <td className="py-2.5 pr-2 pl-6 text-right tabular-nums">
        {formatTokens(totals.tokens, locale)}
      </td>
    </>
  );
  return (
    <table className="w-full text-sm" aria-label={gt`Project usage distribution`}>
      <thead>
        <tr className="border-b border-border text-right text-xs text-muted-foreground">
          <th className="py-2 pr-3 pl-2 text-left font-normal">#</th>
          <th className="w-full py-2 text-left font-normal">
            <T>Project</T>
          </th>
          <th className="py-2 pl-6 font-normal">
            <T>Cost</T>
          </th>
          <th className="hidden py-2 pl-6 font-normal sm:table-cell">
            <T context="column heading, percentage share">Share</T>
          </th>
          <th className="py-2 pr-2 pl-6 font-normal">
            <T>Tokens</T>
          </th>
        </tr>
      </thead>
      {projects.map((project, index) => {
        const projectId = project.subjects[0]?.subject.projectId;
        const known = knownProjects.find(
          (entry) => entry.environmentId === project.environmentId && entry.id === projectId,
        );
        const chats = new Map<string, { title: string; totals: AttributedUsageTotals }>();
        const threadTitles = new Map(
          project.subjects.flatMap((row) =>
            row.subject.kind === "thread" ? [[row.subject.id, row.subject.title] as const] : [],
          ),
        );
        for (const row of project.subjects) {
          if (row.direct.records === 0) continue;
          const id = row.subject.kind === "thread" ? row.subject.id : row.subject.threadId;
          const existing = chats.get(id);
          chats.set(id, {
            title: threadTitles.get(id) || row.subject.title || gt`Untitled`,
            totals: {
              tokens: (existing?.totals.tokens ?? 0) + row.direct.tokens,
              costUsd: (existing?.totals.costUsd ?? 0) + row.direct.costUsd,
              unpricedTokens: (existing?.totals.unpricedTokens ?? 0) + row.direct.unpricedTokens,
              records: (existing?.totals.records ?? 0) + row.direct.records,
            },
          });
        }
        const open = expanded.has(project.key);
        const allChats = showAll.has(project.key);
        const projectTotal = value(project.totals);
        return (
          <tbody key={project.key} className="text-muted-foreground">
            <tr className="border-b border-border/50 hover:bg-muted/50">
              <td className="py-2.5 pr-3 pl-2 text-xs">{index + 1}</td>
              <td className="py-2.5 text-left">
                <button
                  type="button"
                  className="flex w-full min-w-0 items-center gap-2 text-left text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  aria-expanded={open}
                  aria-label={gt`Show chats in ${{ project: known?.title ?? project.title }}`}
                  onClick={() =>
                    setExpanded((previous) => {
                      const next = new Set(previous);
                      if (next.has(project.key)) next.delete(project.key);
                      else next.add(project.key);
                      return next;
                    })
                  }
                >
                  <ChevronRightIcon className={cn("size-3 shrink-0", open && "rotate-90")} />
                  {known ? (
                    <ProjectFavicon project={known} className="size-4 shrink-0" />
                  ) : (
                    <MessageSquareIcon className="size-4 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 truncate">{known?.title ?? project.title}</span>
                  <span className="hidden truncate text-xs text-muted-foreground md:inline">
                    {project.environmentLabel}
                  </span>
                </button>
                {peak > 0 && value(project.totals) > 0 ? (
                  <div aria-hidden className="mt-1.5 h-0.5 max-w-48">
                    <div
                      className="h-full rounded-full bg-foreground/60"
                      style={{ width: `${(value(project.totals) / peak) * 100}%` }}
                    />
                  </div>
                ) : null}
              </td>
              {cells(project.totals, value(view.total))}
            </tr>
            {open
              ? [...chats]
                  .sort(([, a], [, b]) => value(b.totals) - value(a.totals))
                  .slice(0, allChats ? chats.size : 10)
                  .map(([id, chat]) => (
                    <tr key={id} className="border-b border-border/30 bg-muted/20">
                      <td />
                      <td className="py-2.5 pl-5">
                        <span className="flex items-center gap-2">
                          <MessageSquareIcon className="size-3 shrink-0" />
                          <span>{chat.title}</span>
                        </span>
                        {projectTotal > 0 && value(chat.totals) > 0 ? (
                          <div aria-hidden className="mt-1.5 h-0.5 max-w-48">
                            <div
                              className="h-full rounded-full bg-foreground/60"
                              style={{ width: `${(value(chat.totals) / projectTotal) * 100}%` }}
                            />
                          </div>
                        ) : null}
                      </td>
                      {cells(chat.totals, value(view.total))}
                    </tr>
                  ))
              : null}
            {open && chats.size > 10 ? (
              <tr>
                <td />
                <td colSpan={4} className="py-2 pl-5">
                  <Button
                    variant="ghost-muted"
                    size="xs"
                    aria-expanded={allChats}
                    onClick={() =>
                      setShowAll((previous) => {
                        const next = new Set(previous);
                        if (next.has(project.key)) next.delete(project.key);
                        else next.add(project.key);
                        return next;
                      })
                    }
                  >
                    {allChats
                      ? gt`Show fewer chats`
                      : gt`Show ${{ count: chats.size - 10 }} more chats`}
                  </Button>
                </td>
              </tr>
            ) : null}
            {open && projectId ? (
              <tr>
                <td colSpan={5} className="pt-3">
                  <UsageDetailsDisclosure
                    view={view}
                    selection={{
                      kind: "project",
                      projects: [{ environmentId: project.environmentId, projectId }],
                    }}
                  />
                </td>
              </tr>
            ) : null}
          </tbody>
        );
      })}
      {view.unassigned.records > 0 ? (
        <tbody>
          <tr className="text-muted-foreground">
            <td />
            <td className="py-2.5">
              <T>Unassigned usage</T>
            </td>
            {cells(view.unassigned, value(view.total))}
          </tr>
        </tbody>
      ) : null}
    </table>
  );
}
