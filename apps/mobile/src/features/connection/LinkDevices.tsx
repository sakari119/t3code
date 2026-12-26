import { linkBatchFailureLabel, linkWithMintedCode } from "@t3tools/client-runtime/link-batch";
import {
  offersLinkedEnvironments,
  type LinkableMachine,
} from "@t3tools/client-runtime/link-request";
import { peerLinkHealth } from "@t3tools/client-runtime/state/peerLinks";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthAccessWriteScope, type AuthMcpClientAccess } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Result from "effect/Result";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { Sheet } from "../../components/ui/Sheet";
import { useEnvironmentServerConfig } from "../../state/entities";
import { peerLinkEnvironment, useLinkableMachines } from "../../state/peerLinks";
import { mintPairingCodeOn } from "../../state/peerPairingCode";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import { LINK_ACCESS_CHOICES } from "../threads/LinkRequestCard";
import { peerLinkStatus } from "./LinkedEnvironmentsSection";

export function LinkDevices() {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button label={gt`Link devices`} onPress={() => setOpen(true)} fullWidth />
      {open ? <DeviceSheet close={() => setOpen(false)} /> : null}
    </>
  );
}

function DeviceSheet({ close }: { readonly close: () => void }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const saved = useLinkableMachines(null, true).filter((machine) => !machine.connectOnly);
  const [picked, setPicked] = useState<readonly EnvironmentId[]>(() => {
    const connected = saved.filter((m) => m.connected);
    return connected.length === 2 ? connected.map((m) => m.environmentId) : [];
  });
  const [busy, setBusy] = useState(false);
  const [a, b] = picked.map((id) => saved.find((machine) => machine.environmentId === id));
  return (
    <Sheet title={gt`Link devices`} onClose={close} dismissDisabled={busy}>
      <ScrollView
        nestedScrollEnabled
        className="flex-1 bg-sheet-solid"
        contentContainerClassName="gap-4 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
      >
        <SettingsSection title={gt`Choose two connected machines`}>
          {saved.map((machine, index) => {
            const id = machine.environmentId;
            const selected = picked.includes(id);
            return (
              <ListChoiceRow
                key={id}
                multiple
                separated={index > 0}
                label={machine.label}
                selected={selected}
                disabled={busy || (!machine.connected && !selected)}
                {...(!machine.connected
                  ? { description: gt`This app is not connected to it` }
                  : {})}
                onPress={() =>
                  setPicked((prev) =>
                    prev.includes(id)
                      ? prev.filter((other) => other !== id)
                      : [...prev.slice(-1), id],
                  )
                }
              />
            );
          })}
        </SettingsSection>
        {a && b && a.connected && b.connected ? (
          <PairEditor key={JSON.stringify(picked)} a={a} b={b} busy={busy} setBusy={setBusy} />
        ) : null}
        <Button label={gt`Done`} onPress={close} disabled={busy} fullWidth />
      </ScrollView>
    </Sheet>
  );
}

function useDirection(from: LinkableMachine, to: LinkableMachine) {
  const writable = useEnvironmentScope(from.environmentId, AuthAccessWriteScope);
  const supported = offersLinkedEnvironments(useEnvironmentServerConfig(from.environmentId));
  const list = useEnvironmentQuery(
    writable && supported
      ? peerLinkEnvironment.list({ environmentId: from.environmentId, input: {} })
      : null,
  );
  const current = list.data?.links.find((link) => link.environmentId === to.environmentId);
  return {
    from,
    to,
    list,
    current,
    writable,
    supported,
    missing: !current || current.status === "expired",
    label: from.label + " → " + to.label,
  };
}

function PairEditor({
  a,
  b,
  busy,
  setBusy,
}: {
  readonly a: LinkableMachine;
  readonly b: LinkableMachine;
  readonly busy: boolean;
  readonly setBusy: (busy: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [now] = useState(Date.now);
  const forward = useDirection(a, b);
  const reverse = useDirection(b, a);
  const directions = [forward, reverse];
  const [access, setAccess] = useState<AuthMcpClientAccess>("approval-required");
  const [messages, setMessages] = useState<ReadonlyMap<EnvironmentId, string>>(new Map());
  const guard = useRef(false);
  const link = useAtomCommand(peerLinkEnvironment.link, {
    label: "link devices",
    reportFailure: false,
    reportDefect: false,
  });
  const unlink = useAtomCommand(peerLinkEnvironment.unlink, {
    label: "unlink device",
    reportFailure: false,
    reportDefect: false,
  });
  const blocked = directions.some((d) => !d.writable || !d.supported);
  const ready =
    !busy && !blocked && directions.every((d) => d.list.data && !d.list.error && !d.list.isPending);
  const missing = directions.filter((d) => d.missing);
  const apply = async (changes: typeof directions, remove = false) => {
    if (guard.current || !ready) return;
    guard.current = true;
    setBusy(true);
    try {
      for (const { from, to, missing: create } of changes) {
        const environmentId = from.environmentId;
        let message: string;
        if (remove) {
          const result = await unlink({
            environmentId,
            input: { environmentId: to.environmentId },
          });
          message =
            result._tag === "Success"
              ? result.value.endedThere === false
                ? gt`Removed here. Revoke the client on the other machine.`
                : gt`Removed`
              : gt`Could not remove the link.`;
        } else {
          const outcome = await linkWithMintedCode({
            machine: to,
            access,
            mint: mintPairingCodeOn,
            link: async (input) => {
              const result = await link({
                environmentId,
                input: { ...input, keepExisting: create },
              });
              return result._tag === "Success"
                ? Result.succeed(result.value)
                : Result.fail(squashAtomCommandFailure(result));
            },
          });
          message =
            outcome.kind === "linked"
              ? gt`Linked`
              : (outcome.detail ?? linkBatchFailureLabel(outcome.failure, m));
        }
        setMessages((prev) => new Map(prev).set(environmentId, message));
      }
    } finally {
      guard.current = false;
      setBusy(false);
    }
  };
  if (blocked)
    return (
      <Text className="text-sm text-foreground-muted">{gt`Both machines must allow links and let this phone manage access.`}</Text>
    );
  return (
    <>
      <Text className="text-sm text-foreground-muted">{gt`Each arrow shows where agents can work. Choose the access for links you add or update.`}</Text>
      <SettingsSection title={gt`Access`}>
        {LINK_ACCESS_CHOICES.map((choice, index) => (
          <ListChoiceRow
            key={choice.access}
            label={m(choice.label)}
            description={m(choice.description)}
            selected={access === choice.access}
            separated={index > 0}
            disabled={busy}
            onPress={() => setAccess(choice.access)}
          />
        ))}
      </SettingsSection>
      {directions.map((d) => {
        const { from, current, list } = d;
        const choice = LINK_ACCESS_CHOICES.find((option) => option.access === current?.access);
        const message = messages.get(from.environmentId);
        return (
          <View key={from.environmentId} className="gap-1.5 rounded-xl bg-grouped-card p-4">
            <Text className="font-t3-bold text-foreground">{d.label}</Text>
            <Text className="text-sm text-foreground-muted">
              {list.error ??
                (current && choice
                  ? m(choice.label) +
                    " · " +
                    peerLinkStatus(peerLinkHealth(current, DateTime.makeUnsafe(now)), gt)
                  : list.data
                    ? gt`Not linked`
                    : gt`Checking which machines are already linked…`)}
            </Text>
            {message ? (
              <Text accessibilityLiveRegion="polite" className="text-sm text-foreground">
                {message}
              </Text>
            ) : null}
            {list.error ? (
              <Button label={gt`Retry`} onPress={list.refresh} disabled={busy || list.isPending} />
            ) : (
              <View className="flex-row flex-wrap gap-2">
                <Button
                  label={d.missing ? gt`Link` : gt`Update link`}
                  disabled={!ready || d.to.urls.length === 0}
                  size="compact"
                  onPress={() => {
                    if (d.missing) {
                      void apply([d]);
                      return;
                    }
                    const next = LINK_ACCESS_CHOICES.find((option) => option.access === access);
                    if (next)
                      Alert.alert(d.label, m(next.label) + "\n" + m(next.description), [
                        { text: gt`Cancel`, style: "cancel" },
                        { text: gt`Update link`, onPress: () => void apply([d]) },
                      ]);
                  }}
                />
                {current ? (
                  <Button
                    label={gt`Remove`}
                    tone="danger"
                    size="compact"
                    disabled={!ready}
                    onPress={() =>
                      Alert.alert(gt`Remove link?`, d.label, [
                        { text: gt`Cancel`, style: "cancel" },
                        {
                          text: gt`Remove`,
                          style: "destructive",
                          onPress: () => void apply([d], true),
                        },
                      ])
                    }
                  />
                ) : null}
              </View>
            )}
            {d.to.urls.length === 0 ? (
              <Text className="text-sm text-danger-foreground">{gt`No address another machine can reach`}</Text>
            ) : null}
          </View>
        );
      })}
      {missing.length > 0 ? (
        <Button
          label={busy ? gt`Linking…` : gt`Link both ways`}
          disabled={!ready || missing.some((d) => d.to.urls.length === 0)}
          tone="primary"
          fullWidth
          onPress={() => void apply(missing)}
        />
      ) : null}
    </>
  );
}
