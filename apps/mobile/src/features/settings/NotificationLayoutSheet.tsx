import { useAtomValue } from "@effect/atom-react";
import type { SidebarRowLine } from "@t3tools/client-runtime/thread-row-layout";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Modal, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  defaultNotificationLayout,
  notificationText,
  type NotificationField,
  type NotificationLayout,
} from "../agent-awareness/notificationLayout";
import { SettingsSection } from "./components/SettingsSection";
import { LayoutLanes } from "./ThreadRowLayoutLanes";

type Chip = { id: NotificationField; key: NotificationField; form: null };
type Lanes = Record<SidebarRowLine, Chip[]>;

function mapLines<A, B>(
  layout: Readonly<Record<SidebarRowLine, readonly A[]>>,
  map: (item: A) => B,
) {
  return {
    top: layout.top.map(map),
    middle: layout.middle.map(map),
    bottom: layout.bottom.map(map),
    hidden: layout.hidden.map(map),
  };
}

function lanes(layout: NotificationLayout): Lanes {
  return mapLines(layout, (id) => ({ id, key: id, form: null }));
}

function find(layout: Lanes, key: string) {
  for (const line of Object.values(layout)) {
    const index = line.findIndex((token) => token.key === key);
    const token = line[index];
    if (token) return { token, index };
  }
  return null;
}

function move(layout: Lanes, key: string, line: SidebarRowLine, index: number) {
  const found = find(layout, key);
  if (!found || (key === "title" && line === "hidden")) return layout;
  const next = mapLines(layout, (token) => token);
  for (const items of Object.values(next)) {
    const position = items.indexOf(found.token);
    if (position >= 0) items.splice(position, 1);
  }
  next[line].splice(Math.max(0, index), 0, found.token);
  return next;
}

export function NotificationLayoutSheet({ onClose }: { onClose: () => void }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const [dragging, setDragging] = useState(false);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const ready = AsyncResult.isSuccess(preferences);
  const layout = (ready && preferences.value.notificationLayout) || defaultNotificationLayout;
  const labels = {
    title: gt`Thread title`,
    project: gt`Project`,
    status: gt`Status`,
    preview: gt`Latest reply`,
    model: gt`Model`,
    branch: gt`Branch`,
  };
  const preview = notificationText(layout, {
    project: "T3 Custom",
    title: gt({ context: "sample thread title" })`Add dynamic workflows to mobile`,
    status: gt({ context: "thread status" })`Working`,
    preview: gt`I will check the changes.`,
    model: "Codex",
    branch: "main",
  });
  return (
    <Modal
      animationType="slide"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View className="flex-1 bg-sheet-solid" style={{ paddingTop: insets.top }}>
          <SheetHeader presentation="inline" title={gt`Notification layout`} onClose={onClose} />
          <SheetScrollView
            className="flex-1"
            persistentScrollbar
            showsVerticalScrollIndicator
            scrollEnabled={!dragging}
            contentContainerClassName="gap-4 px-5 pt-3 pb-8"
          >
            <SettingsSection title={gt`Preview`}>
              <View className="gap-1 px-4 py-3">
                <Text className="font-t3-medium text-foreground" numberOfLines={1}>
                  {preview.title}
                </Text>
                {preview.body ? (
                  <Text className="text-sm text-foreground-muted">{preview.body}</Text>
                ) : null}
              </View>
            </SettingsSection>
            <SettingsSection
              title={gt`Layout`}
              footer={gt`Touch and hold an item to move it. Drag it to Hidden to hide it. The thread title stays visible.`}
            >
              <LayoutLanes<Chip, Lanes>
                layout={lanes(layout)}
                disabled={!ready}
                edit={(change) =>
                  void save({
                    transform: (current) => ({
                      notificationLayout: mapLines(
                        change(lanes(current.notificationLayout ?? defaultNotificationLayout)),
                        (token) => token.id,
                      ),
                    }),
                  })
                }
                find={find}
                move={move}
                itemLabel={(token) => labels[token.id]}
                renderChip={(token) => (
                  <View className="h-[30px] justify-center rounded-full bg-subtle px-3">
                    <Text className="text-sm text-foreground">{labels[token.id]}</Text>
                  </View>
                )}
                onDragActiveChange={setDragging}
              />
            </SettingsSection>
            <Button
              label={gt`Reset to default`}
              tone="text"
              fullWidth
              disabled={!ready || dragging}
              onPress={() => void save({ notificationLayout: defaultNotificationLayout })}
            />
          </SheetScrollView>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}
