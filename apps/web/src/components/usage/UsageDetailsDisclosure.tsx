import { useState } from "react";
import { T } from "gt-react";
import type { UsageAttributionView } from "@t3tools/shared/usageAttribution";
import { buildUsageDetails, type UsageDetailsSelection } from "@t3tools/shared/usageDetails";
import { UsageDetailsBars } from "./UsageDetailsBars";

export function UsageDetailsDisclosure({
  view,
  selection,
}: {
  readonly view: UsageAttributionView;
  readonly selection: UsageDetailsSelection;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="mb-3 rounded-md border border-border p-3"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer text-xs text-muted-foreground">
        <T>Token and cost breakdown</T>
      </summary>
      {open ? (
        <div className="mt-3">
          <UsageDetailsBars details={buildUsageDetails(view, selection)} />
        </div>
      ) : null}
    </details>
  );
}
