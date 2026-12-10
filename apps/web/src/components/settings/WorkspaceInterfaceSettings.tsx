import { useGT, useMessages } from "gt-react";
import { useClientSettings, updateClientSettings } from "../../hooks/useSettings";
import { Switch } from "../ui/switch";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { WORKSPACE_INTERFACE_OPTIONS } from "./workspaceInterfaceOptions";

export function WorkspaceInterfaceSettings() {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const values = useClientSettings((settings) => settings.workspaceInterface);
  return (
    <SettingsSection id="workspace-interface" title={gt`Workspace interface`}>
      {WORKSPACE_INTERFACE_OPTIONS.map((option) => (
        <SettingsRow
          key={option.id}
          {...setting(`workspace-interface-${option.id}`)}
          control={
            <Switch
              checked={values[option.id] ?? option.defaultValue}
              aria-label={m(option.label)}
              onCheckedChange={(checked) =>
                updateClientSettings({ workspaceInterface: { ...values, [option.id]: checked } })
              }
            />
          }
        />
      ))}
    </SettingsSection>
  );
}
