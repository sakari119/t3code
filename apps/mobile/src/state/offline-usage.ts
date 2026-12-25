import { usageSummaryInput } from "@t3tools/client-runtime/state/usage";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageSummaryInput } from "@t3tools/contracts/usage";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { connectionAtomRuntime } from "../connection/runtime";
import { offlineAttribution, offlineSummary, usagePersistence } from "../persistence/usage-cache";
import { serverEnvironment } from "./server";

function savedWindow<A>(
  read: (environmentId: EnvironmentId, input: UsageSummaryInput) => Effect.Effect<A>,
) {
  const family = Atom.family((key: string) => {
    const [id, input] = JSON.parse(key) as [EnvironmentId, UsageSummaryInput];
    return connectionAtomRuntime.atom((get) =>
      read(id, usageSummaryInput(input, get(serverEnvironment.usageModelFilterAtom(id)))),
    );
  });
  return (id: EnvironmentId, input: UsageSummaryInput) => family(JSON.stringify([id, input]));
}

export const savedSummary = savedWindow(offlineSummary);
export const savedAttribution = savedWindow(offlineAttribution);
export const savedHost = Atom.family((id: EnvironmentId) =>
  connectionAtomRuntime.atom(usagePersistence.host.load(id).pipe(Effect.map(Option.getOrNull))),
);
