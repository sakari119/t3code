import {
  FLEET_CLIENT_NODE_ID,
  fleetNeighborhood,
  fleetTwoWayLinks,
  isLinkEdge,
  isRouteEdge,
  layoutFleetGraph,
  linkNeedsAttention,
  worseLinkHealth,
  type FleetArrow,
  type FleetGraph,
  type FleetNode,
  type FleetRect,
  type FleetRouteState,
} from "@t3tools/client-runtime/environments-map";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import type { MobileThemeVariables } from "../../lib/mobileTheme";
import { peerLinkStatus } from "../connection/LinkedEnvironmentsSection";
import { CloudEnvironmentRow } from "../connection/CloudEnvironmentRows";
import { LinkSeveralEnvironmentsAction } from "../connection/LinkSeveralEnvironments";
import { connectionTone } from "../connection/connectionTone";
import { useConnectionController } from "../connection/useConnectionController";
import { LINK_ACCESS_CHOICES } from "../threads/LinkRequestCard";
import { useEnvironmentsMap } from "./useEnvironmentsMap";

type Machine = Exclude<FleetNode, { kind: "client" }>;
type GT = ReturnType<typeof useGT>;

function routeStatus(state: FleetRouteState, gt: GT) {
  switch (state) {
    case "in-use":
      return gt`In use`;
    case "standby":
      return gt`Standby`;
    case "trying":
      return gt`Connecting`;
    case "down":
      return gt`Not connected`;
    case "idle":
      return gt`Not in use`;
    case "refused":
      return gt`Sign-in refused`;
    case "offered":
      return gt`Not added`;
  }
}

function machineStatus(node: Machine, gt: GT, messages: ReturnType<typeof useMessages>) {
  if (node.kind === "environment")
    return node.enabled ? connectionTone(node.phase, false, messages).label : gt`Off`;
  if (node.kind === "target") return gt`Linked`;
  switch (node.availability) {
    case "online":
      return gt`Available`;
    case "offline":
      return gt`Offline`;
    case "checking":
      return gt`Checking…`;
    case "error":
      return gt`Connection failed`;
  }
}

function arrow({ x, y, dir }: FleetArrow) {
  return `M${x - 6 * dir} ${y - 4} L${x} ${y} L${x - 6 * dir} ${y + 4}Z`;
}

function MapCanvas({
  graph,
  theme,
  selected,
  select,
}: {
  readonly graph: FleetGraph;
  readonly theme: MobileThemeVariables;
  readonly selected: Machine;
  readonly select: (id: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [width, setWidth] = useState(0);
  const layout = layoutFleetGraph(graph, [], width);
  const pairs = fleetTwoWayLinks(graph);
  const lit = fleetNeighborhood(graph, [], { kind: "node", id: selected.id });
  const client = layout.nodes.get(FLEET_CLIENT_NODE_ID)!;
  // The phone icon takes the place of the desktop client card. Keep the route ports fixed.
  const offset = client.width - 44;
  const contentWidth = layout.width - offset;
  const position = (rect: FleetRect) => ({
    left: rect.x - offset,
    top: rect.y,
    width: rect.width,
    height: rect.height,
  });
  const primary = theme["--color-primary-text"];
  const muted = theme["--color-icon-muted"];
  const danger = theme["--color-danger-foreground"];
  const color = (state: FleetRouteState) =>
    state === "in-use"
      ? primary
      : state === "refused"
        ? danger
        : state === "trying"
          ? theme["--color-warning-foreground"]
          : muted;
  return (
    <ScrollView
      horizontal
      nestedScrollEnabled
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      contentContainerStyle={{
        flexGrow: 1,
        minWidth: contentWidth + 16,
        justifyContent: "center",
        paddingHorizontal: 8,
        paddingTop: 14,
        paddingBottom: 12,
      }}
    >
      <View style={{ width: contentWidth, height: layout.height }}>
        <Svg
          pointerEvents="none"
          width={contentWidth}
          height={layout.height}
          viewBox={`${offset} 0 ${contentWidth} ${layout.height}`}
          style={{ position: "absolute" }}
        >
          {graph.edges.map((edge) => {
            const opacity = lit.edges.has(edge.id) ? 1 : 0.45;
            if (edge.kind === "route") {
              const route = layout.routes.get(edge.id);
              if (!route) return null;
              return (
                <Path
                  key={edge.id}
                  d={route.d}
                  fill="none"
                  stroke={color(edge.state)}
                  opacity={opacity}
                  strokeWidth={edge.state === "in-use" ? 2 : 1}
                  strokeDasharray={
                    edge.state === "in-use" || edge.state === "standby" ? undefined : "3 4"
                  }
                />
              );
            }
            const line = layout.links.get(edge.id);
            if (!line) return null;
            const pair = pairs.get(edge.id);
            const health = pair
              ? worseLinkHealth(pair.forward.health, pair.back.health)
              : edge.health;
            const stroke = linkNeedsAttention(health)
              ? theme["--color-warning-foreground"]
              : theme["--color-icon"];
            return (
              <Path
                key={edge.id}
                d={line.d + arrow(line.arrow) + (line.twoWay ? arrow(line.twoWay.backArrow) : "")}
                fill="none"
                stroke={stroke}
                opacity={opacity}
                strokeWidth={1.6}
                strokeLinejoin="round"
              />
            );
          })}
        </Svg>
        {layout.columns.map((column) =>
          column.id === "client" ? null : (
            <Text
              key={column.id}
              className="absolute text-xs font-t3-bold text-foreground-muted"
              style={{ left: column.x - offset, width: 148 }}
              numberOfLines={1}
            >
              {column.id === "targets" ? gt`Linked` : gt`Environments`}
            </Text>
          ),
        )}
        {graph.edges.filter(isRouteEdge).map((edge) => {
          const geometry = layout.routes.get(edge.id);
          if (!geometry) return null;
          const label = edge.routeLabel ?? "T3 Connect";
          return (
            <Pressable
              key={edge.id}
              accessibilityRole="button"
              accessibilityLabel={`${label}, ${routeStatus(edge.state, gt)}`}
              onPress={() => select(edge.to)}
              className="absolute items-center justify-center rounded-full border bg-grouped-card"
              style={{
                ...position(geometry.pill),
                borderColor: color(edge.state),
                borderWidth: edge.state === "in-use" ? 1.5 : 0.75,
              }}
            >
              <Text
                numberOfLines={1}
                className="px-1 text-[11px] font-t3-medium"
                style={{ color: color(edge.state) }}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
        {graph.nodes.map((node) => {
          const rect = layout.nodes.get(node.id);
          if (!rect) return null;
          if (node.kind === "client")
            return (
              <View
                key={node.id}
                className="absolute items-center justify-center rounded-2xl bg-subtle"
                style={{ ...position(rect), left: 0, width: 44 }}
              >
                <SymbolView
                  name="iphone"
                  accessibilityLabel={node.label}
                  size={23}
                  tintColorClassName="accent-icon"
                />
              </View>
            );
          const picked = node.id === selected.id;
          const status = machineStatus(node, gt, m);
          return (
            <Pressable
              key={node.id}
              accessibilityRole="button"
              accessibilityLabel={`${node.label}, ${status}`}
              accessibilityState={{ selected: picked }}
              onPress={() => select(node.id)}
              className={cn(
                "absolute flex-row items-center gap-2 rounded-xl border bg-subtle px-2 active:opacity-70",
                picked ? "border-primary" : "border-border",
              )}
              style={position(rect)}
            >
              <EnvironmentMachineSymbol
                kind={node.kind === "target" ? "server" : (node.machine ?? "desktop")}
                size={18}
                tintColorClassName={picked ? "accent-primary-text" : "accent-icon"}
              />
              <View className="flex-1">
                <Text
                  numberOfLines={rect.height > 60 ? 2 : 1}
                  className="text-sm font-t3-bold text-foreground"
                >
                  {node.label}
                </Text>
                <Text
                  numberOfLines={1}
                  className={cn(
                    "text-xs",
                    node.kind === "environment" && node.enabled
                      ? connectionTone(node.phase, false, m).textClassName
                      : "text-foreground-muted",
                  )}
                >
                  {status}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

export function EnvironmentsMap({
  onOpen,
  theme,
  onAdd,
}: {
  readonly theme: MobileThemeVariables;
  readonly onOpen: (id: EnvironmentId) => void;
  readonly onAdd: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const graph = useEnvironmentsMap();
  const controller = useConnectionController();
  const [picked, setPicked] = useState<string | null>(null);
  const [expandedError, setExpandedError] = useState<string | null>(null);
  const machines = graph.nodes.filter((node) => node.kind !== "client");
  const selected =
    machines.find((node) => node.id === picked) ??
    machines.find((node) => node.kind === "environment" && node.phase === "connected") ??
    machines[0];
  const offer =
    selected?.kind === "connect"
      ? controller.availableRelayEnvironments.find(
          (entry) => entry.environment.environmentId === selected.environmentId,
        )
      : undefined;
  return (
    <View className="gap-3">
      <View className="overflow-hidden rounded-[24px] bg-grouped-card">
        {selected ? (
          <>
            <MapCanvas theme={theme} graph={graph} selected={selected} select={setPicked} />
            <View className="gap-2 border-t border-separator p-4">
              <View className="flex-row items-center justify-between gap-3">
                <Text className="flex-1 text-base font-t3-bold text-foreground">
                  {selected.label}
                </Text>
                <Text className="max-w-[48%] text-sm text-foreground-muted">
                  {machineStatus(selected, gt, m)}
                </Text>
              </View>
              {graph.edges
                .filter(isRouteEdge)
                .filter((edge) => edge.to === selected.id)
                .map((edge) => (
                  <View key={edge.id} className="flex-row items-center justify-between gap-3">
                    <Text className="flex-1 text-sm text-foreground" numberOfLines={2}>
                      {edge.routeLabel ?? "T3 Connect"}
                    </Text>
                    <Text
                      className={cn(
                        "text-sm",
                        edge.state === "in-use"
                          ? "font-t3-bold text-primary-text"
                          : edge.state === "refused"
                            ? "text-danger-foreground"
                            : "text-foreground-muted",
                      )}
                    >
                      {routeStatus(edge.state, gt)}
                    </Text>
                  </View>
                ))}
              {graph.edges
                .filter(isLinkEdge)
                .filter((edge) => edge.from === selected.id || edge.to === selected.id)
                .map((edge) => {
                  const outgoing = edge.from === selected.id;
                  const peer = machines.find(
                    (node) => node.id === (outgoing ? edge.to : edge.from),
                  );
                  if (!peer) return null;
                  const access = LINK_ACCESS_CHOICES.find(
                    (choice) => choice.access === edge.link.access,
                  );
                  return (
                    <Pressable
                      key={edge.id}
                      accessibilityRole="button"
                      onPress={() => setPicked(peer.id)}
                      className="min-h-11 justify-center gap-0.5 active:opacity-70"
                    >
                      <Text className="text-sm font-t3-medium text-primary-text">
                        {outgoing ? "→ " : "← "}
                        {peer.label}
                      </Text>
                      <Text
                        className={cn(
                          "text-xs",
                          linkNeedsAttention(edge.health)
                            ? "text-warning-foreground"
                            : "text-foreground-muted",
                        )}
                      >
                        {access ? m(access.label) : edge.link.access}
                        {" · "}
                        {peerLinkStatus(edge.health, gt)}
                      </Text>
                    </Pressable>
                  );
                })}
              {selected.kind === "environment" ? (
                <>
                  {selected.outgoingError ? (
                    <Text className="text-sm text-danger-foreground">{selected.outgoingError}</Text>
                  ) : null}
                  <Button
                    label={gt`Environment settings`}
                    icon="gearshape"
                    onPress={() => onOpen(selected.environmentId)}
                    fullWidth
                  />
                  {selected.linking === "ready" ? (
                    <LinkSeveralEnvironmentsAction
                      environmentId={selected.environmentId}
                      environmentLabel={selected.label}
                    />
                  ) : null}
                </>
              ) : null}
              {selected.kind === "target" ? (
                <Button label={gt`Add environment`} icon="plus" onPress={onAdd} />
              ) : null}
            </View>
            {offer ? (
              <CloudEnvironmentRow
                environment={offer}
                errorExpanded={expandedError === selected.id}
                onConnect={() => void controller.connectRelayEnvironment(offer.environment)}
                onToggleError={() =>
                  setExpandedError(expandedError === selected.id ? null : selected.id)
                }
              />
            ) : null}
          </>
        ) : (
          <View className="items-center gap-3 p-5">
            <Text className="text-sm text-foreground-muted">
              {controller.relayDiscovery.isRefreshing
                ? gt`Checking…`
                : gt`No environments connected yet.`}
            </Text>
            <Button label={gt`Add environment`} icon="plus" onPress={onAdd} />
          </View>
        )}
      </View>
      {controller.relayDiscovery.error && !controller.relayDiscovery.isRefreshing ? (
        <View className="gap-3 rounded-[24px] bg-grouped-card p-4">
          <Text className="text-sm text-danger-foreground">{controller.relayDiscovery.error}</Text>
          <Button
            label={gt`Try again`}
            onPress={() => void controller.refreshRelayEnvironments()}
          />
        </View>
      ) : null}
    </View>
  );
}
