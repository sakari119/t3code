import { msg } from "gt-react";

export const USAGE_INTERFACE_OPTIONS = [
  { id: "searchTokenGrid", label: msg("Token activity behind search") },
  { id: "homeWidgets", label: msg("New thread widgets") },
  { id: "pixelGraphs", label: msg("Pixel-style limit graphs") },
  { id: "projectDistribution", label: msg("Expandable project usage") },
  { id: "projectTooltips", label: msg("Project usage tooltips") },
  { id: "chatTooltips", label: msg("Chat usage tooltips") },
  { id: "sidebarQuotaRings", label: msg("Sidebar provider quota rings") },
  { id: "quotaForecasts", label: msg("Quota forecast graphs") },
  { id: "costBreakdown", label: msg("Cost breakdown") },
  { id: "tokenBreakdown", label: msg("Token breakdown") },
  { id: "providerBreakdown", label: msg("Provider breakdown") },
  { id: "agentBreakdown", label: msg("Agent tier breakdown") },
  { id: "reasoningBreakdown", label: msg("Reasoning breakdown") },
  { id: "modelBreakdown", label: msg("Model breakdown") },
  { id: "explorerButton", label: msg("File explorer button") },
] as const;

export type UsageInterfaceOption = (typeof USAGE_INTERFACE_OPTIONS)[number]["id"];

export function usageInterfaceDefault(option: UsageInterfaceOption) {
  return option !== "pixelGraphs";
}
