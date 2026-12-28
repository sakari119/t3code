import { T, useGT, useMessages } from "gt-react";
import { USAGE_INTERFACE_OPTIONS, usageInterfaceDefault } from "../usage/usageInterfaceOptions";
import { Switch } from "../ui/switch";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useClientSettings, updateClientSettings } from "../../hooks/useSettings";
import { resolveThreadDetailsVisibility } from "../chat/threadDetailsItems";
import { useSearchableSetting } from "./settingsSearch";

export function UsageInterfaceSettings() {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const settings = useClientSettings();
  const visibility = resolveThreadDetailsVisibility(settings);
  return (
    <SettingsSection id="usage-interface" title={gt`Usage interface`}>
      <p className="text-xs text-muted-foreground">
        <T>Choose which usage elements appear. Hidden elements keep their recorded data.</T>
      </p>
      {USAGE_INTERFACE_OPTIONS.map((option) => (
        <SettingsRow
          key={option.id}
          {...setting(`usage-interface-${option.id}`)}
          control={
            <Switch
              checked={settings.usageInterface[option.id] ?? usageInterfaceDefault(option.id)}
              aria-label={m(option.label)}
              onCheckedChange={(checked) =>
                updateClientSettings({
                  usageInterface: { ...settings.usageInterface, [option.id]: checked },
                })
              }
            />
          }
        />
      ))}
      <SettingsRow
        {...setting("usage-interface-thread-details")}
        control={
          <Switch
            checked={visibility.usageDetails}
            aria-label={gt`Chat token and cost breakdown`}
            onCheckedChange={(checked) =>
              updateClientSettings({
                threadDetailsItems: { ...settings.threadDetailsItems, usageDetails: checked },
              })
            }
          />
        }
      />
    </SettingsSection>
  );
}
