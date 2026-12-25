import { useAtomMount } from "@effect/atom-react";
import { usageSummaryInput } from "@t3tools/client-runtime/state/usage";
import { AuthDiagnosticsReadScope } from "@t3tools/contracts/auth";
import { makeWindow } from "@t3tools/shared/usageFormat";
import * as Atom from "effect/reactivity/Atom";
import { useAppActive } from "../../lib/appState";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { environmentSession, sessionHasScope } from "../../state/session";

// Share the default Usage query. Do not start a transcript scan for every time range.
const sync = Atom.make((get) => {
  for (const [environmentId, presentation] of get(environmentPresentations.presentationsAtom)) {
    if (presentation.connection.phase !== "connected" || !presentation.entry.enabled) continue;
    if (
      !sessionHasScope(
        get(environmentSession.sessionStateAtom(environmentId)),
        AuthDiagnosticsReadScope,
      )
    )
      continue;
    const input = usageSummaryInput(
      makeWindow(30),
      get(serverEnvironment.usageModelFilterAtom(environmentId)),
    );
    get(serverEnvironment.usageSummary({ environmentId, input }));
  }
});
const idle = Atom.make(undefined);

export function UsageCacheSync() {
  useAtomMount(useAppActive() ? sync : idle);
  return null;
}
