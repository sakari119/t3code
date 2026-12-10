import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { ThreadHoverCard } from "../ThreadHoverCard";
import { UsageTooltipSummary } from "./UsageTooltipSummary";

export function ProjectUsageTooltip({ group }: { readonly group: SidebarProjectSnapshot }) {
  return (
    <ThreadHoverCard title={group.displayName}>
      <UsageTooltipSummary selection={{ kind: "project", projects: group.memberProjectRefs }} />
    </ThreadHoverCard>
  );
}
