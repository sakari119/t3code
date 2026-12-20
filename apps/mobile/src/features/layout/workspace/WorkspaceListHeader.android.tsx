import { useGT } from "gt-react-native";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigation, useNavigationState } from "@react-navigation/native";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { runAppUpdateCheck } from "../../updates/app-updates";
import { apkProgress, isGithubApkUpdateAvailable } from "../../updates/github-apk-updates.android";
import { BackHandler, Keyboard, View, Pressable, type TextInputInstance } from "react-native";

import { AppBar } from "../../../components/ui/AppBar";
import { useWorkspaceConnectionState } from "../../../state/workspace";
import { useHardwareKeyboardCommand } from "../../keyboard/hardwareKeyboardCommands";
import { WorkspaceBrandTitle } from "./WorkspaceBrandTitle";
import { useWorkspaceTabControls, useWorkspaceTabsSelector } from "./WorkspaceTabsContext";
import { useRememberThreadSearch } from "../../home/useThreadSearchHistory";
import {
  workspaceListFilterIcon,
  type WorkspaceListHeaderProps,
} from "./WorkspaceListHeader.types";

function UpdateTitle(props: React.ComponentProps<typeof WorkspaceBrandTitle>) {
  const gt = useGT();
  const { state, percent } = useSyncExternalStore(apkProgress.subscribe, apkProgress.read);
  const downloading = state === "downloading";
  const busy = downloading || state === "checking";
  const label = gt`Check for updates`;
  return (
    <View className="min-w-0 flex-1 flex-row items-center">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={busy}
        className="size-11 items-center justify-center active:opacity-60"
        onPress={() =>
          void runAppUpdateCheck({
            applyMode: "immediate",
            onFailure: (message) => Dialog.alert(gt`Update failed`, message),
            onStateChange: (next) => {
              if (next === "current") Dialog.alert(gt`Up to date`);
            },
          })
        }
      >
        <SymbolView name="arrow.down.circle" size={22} tintColor="#3986ff" />
      </Pressable>
      <View className="min-w-0 flex-1 justify-center">
        <View className="flex-row items-center">
          <WorkspaceBrandTitle {...props} />
        </View>
        {busy ? (
          <AppText
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
            style={{ fontSize: 11, color: "#3986ff" }}
          >
            {downloading ? gt`Downloading…` : gt`Checking…`}
            {downloading ? ` ${percent}%` : null}
          </AppText>
        ) : null}
        {downloading ? (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel={gt`Downloading…`}
            accessibilityValue={{ min: 0, max: 100, now: percent }}
            className="mt-0.5 h-[3px] overflow-hidden rounded-full bg-subtle"
          >
            <View style={{ height: 3, width: `${percent}%`, backgroundColor: "#3986ff" }} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

export function WorkspaceListHeader(props: WorkspaceListHeaderProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const Brand = isGithubApkUpdateAvailable() ? UpdateTitle : WorkspaceBrandTitle;
  const workspace = useWorkspaceTabControls();
  const threadsSelected = useWorkspaceTabsSelector((state) => state.selectedTab === "threads");
  const isTabActive = workspace?.isTabActive;
  const homeFocused = useNavigationState((state) => state.routes[state.index]?.name === "Home");
  const listFocused = homeFocused && (workspace === null || threadsSelected === true);
  const connectionState = useWorkspaceConnectionState();
  const { search, sidebar } = props;
  const onSearchQueryChange = search.onChangeText;
  const searchInputRef = useRef<TextInputInstance>(null);
  const rememberSearch = useRememberThreadSearch();
  const [searchOpen, setSearchOpen] = useState(() => search.value.length > 0);
  const searching = searchOpen || search.value.length > 0;
  const openSearch = () => {
    sidebar?.onRequestVisibility();
    setSearchOpen(true);
    search.onActiveChange?.(true);
    return true;
  };
  useHardwareKeyboardCommand("focusSearch", openSearch);

  const closeSearch = () => {
    rememberSearch(search.value);
    onSearchQueryChange("");
    setSearchOpen(false);
    search.onActiveChange?.(false);
    Keyboard.dismiss();
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to BackHandler while searching to close search on Android back
  useEffect(() => {
    if (!searching || !listFocused) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      // Frozen Home screens can keep effects alive after a detail route opens.
      const state = navigation.getState();
      if (
        !state ||
        state.routes[state.index]?.name !== "Home" ||
        isTabActive?.("threads") === false
      )
        return false;
      if (Keyboard.isVisible()) Keyboard.dismiss();
      else closeSearch();
      return true;
    });
    return () => subscription.remove();
  }, [closeSearch, searching, listFocused, navigation, isTabActive]);

  return (
    <AppBar
      title="T3 Code"
      titleContent={
        <Brand
          accessibilityLabel={props.accessibilityLabel}
          onOpenEnvironments={props.onOpenEnvironments}
        />
      }
      search={{
        inputRef: searchInputRef,
        value: search.value,
        onChangeText: (value) => {
          if (searching && !searchOpen) {
            setSearchOpen(true);
            search.onActiveChange?.(true);
          }
          onSearchQueryChange(value);
        },
        placeholder: search.placeholder,
        accessibilityLabel: search.accessibilityLabel,
        active: searching,
        onOpen: openSearch,
        onClose: closeSearch,
        onSubmit: () => rememberSearch(search.value),
        onClear: () => {
          rememberSearch(search.value);
          setSearchOpen(true);
          search.onActiveChange?.(true);
        },
      }}
      menus={
        connectionState.hasConnections
          ? [
              {
                title: gt`Filter threads`,
                icon: workspaceListFilterIcon(props.filter.customized),
                items: props.filter.items,
              },
            ]
          : undefined
      }
    />
  );
}
