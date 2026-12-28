import { useClientSettings } from "../../hooks/useSettings";
import { usageInterfaceDefault, type UsageInterfaceOption } from "./usageInterfaceOptions";

export function useUsageInterfaceOption(option: UsageInterfaceOption): boolean {
  return useClientSettings(
    (settings) => settings.usageInterface[option] ?? usageInterfaceDefault(option),
  );
}
