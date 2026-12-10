import { useClientSettings } from "../../hooks/useSettings";
import type { UsageInterfaceOption } from "./usageInterfaceOptions";

export function useUsageInterfaceOption(option: UsageInterfaceOption): boolean {
  return useClientSettings((settings) => settings.usageInterface[option] ?? true);
}
