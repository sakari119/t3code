import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import {
  connectionRouteId,
  connectionRouteKind,
  connectionRouteLabelText,
  connectionRoutes,
} from "@t3tools/client-runtime/connection";
import {
  buildFleetGraph,
  type FleetEnvironmentInput,
} from "@t3tools/client-runtime/environments-map";
import { linkableMachines, offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import { Discovery, managedRelaySessionAtom } from "@t3tools/client-runtime/relay";
import { AuthAccessReadScope, AuthAccessWriteScope } from "@t3tools/contracts/auth";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react-native";
import { useCallback, useContext } from "react";
import { AppState } from "react-native";

import { useNowMinuteMs } from "../../lib/clock";
import { projectEnvironmentPresentation } from "../../state/environments";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { environmentPresentations } from "../../state/presentation";
import { formatEnvironmentQueryError } from "../../state/query";
import { relayEnvironmentDiscovery } from "../../state/relay";
import { environmentSession, sessionHasScope } from "../../state/session";

const mapDataAtom = Atom.make((get) => {
  const environments = Array.from(get(environmentPresentations.presentationsAtom), ([id, value]) =>
    projectEnvironmentPresentation(id, value),
  );
  const connect = get(managedRelaySessionAtom)
    ? get(relayEnvironmentDiscovery.stateValueAtom).environments
    : Discovery.EMPTY_RELAY_ENVIRONMENT_DISCOVERY_STATE.environments;
  const machines = linkableMachines({
    environments,
    threadEnvironmentId: null,
    links: [],
    connect,
  });
  const byId = new Map(machines.map((machine) => [machine.environmentId, machine]));
  const saved = environments.map((environment) => {
    const { environmentId, connection, serverConfig } = environment;
    const connected = connection.phase === "connected";
    const session = get(environmentSession.sessionStateAtom(environmentId));
    const offersLinks = offersLinkedEnvironments(serverConfig);
    const query =
      connected && offersLinks && sessionHasScope(session, AuthAccessReadScope)
        ? peerLinkEnvironment.list({ environmentId, input: {} })
        : null;
    const active = connected
      ? Option.getOrNull(get(environmentSession.preparedConnectionValueAtom(environmentId)))
      : null;
    return {
      environment,
      query,
      list: query === null ? null : get(query),
      active,
      offersLinks,
      machine: byId.get(environmentId),
      canWriteAccess: sessionHasScope(session, AuthAccessWriteScope),
    };
  });
  const offered = machines
    .filter((machine) => machine.connectOnly)
    .map((machine) => ({
      environmentId: machine.environmentId,
      label: machine.label,
      machine: machine.machine,
      availability: connect.get(machine.environmentId)?.availability ?? "checking",
    }));
  return { saved, offered };
});

export function useEnvironmentsMap() {
  const gt = useGT();
  const messages = useMessages();
  const now = useNowMinuteMs();
  const registry = useContext(RegistryContext);
  const { saved, offered } = useAtomValue(mapDataAtom);
  // A link query probes the remote machines. Refresh on return, never on the minute tick.
  useFocusEffect(
    useCallback(() => {
      const refresh = () => {
        for (const { query } of registry.get(mapDataAtom).saved) {
          if (query && !registry.get(query).waiting) registry.refresh(query);
        }
      };
      refresh();
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") refresh();
      });
      return () => subscription.remove();
    }, [registry]),
  );
  return buildFleetGraph({
    clientLabel: gt`This device`,
    now: DateTime.makeUnsafe(now),
    connectMachines: offered,
    environments: saved.map(
      ({
        environment,
        machine,
        active,
        offersLinks,
        canWriteAccess,
        list,
      }): FleetEnvironmentInput => ({
        environmentId: environment.environmentId,
        label: environment.label,
        machine: machine?.machine ?? null,
        phase: environment.connection.phase,
        enabled: environment.entry.enabled,
        routes: connectionRoutes(environment.entry).map((route) => ({
          id: connectionRouteId(route.target),
          kind: connectionRouteKind(route),
          label: connectionRouteLabelText(route, messages),
        })),
        activeRouteId: active ? connectionRouteId(active.target) : null,
        refusedRouteIds: environment.refusedRouteIds,
        offersLinks,
        canWriteAccess,
        hasLinkAddress: (machine?.urls.length ?? 0) > 0,
        outgoing:
          list === null
            ? {
                state:
                  environment.connection.phase === "connected" && !offersLinks ? "off" : "unknown",
              }
            : list._tag === "Success"
              ? { state: "loaded", links: list.value.links }
              : list._tag === "Failure"
                ? { state: "error", message: formatEnvironmentQueryError(list.cause, messages) }
                : { state: "loading" },
      }),
    ),
  });
}
