import { useClientSettings } from "./useSettings";
import {
  WORKSPACE_INTERFACE_OPTIONS,
  type WorkspaceInterfaceOption,
} from "../components/settings/workspaceInterfaceOptions";

const defaults = Object.fromEntries(
  WORKSPACE_INTERFACE_OPTIONS.map((option) => [option.id, option.defaultValue]),
);

export function useWorkspaceInterface(option: WorkspaceInterfaceOption): boolean {
  return useClientSettings(
    (settings) => settings.workspaceInterface[option] ?? defaults[option] ?? false,
  );
}
