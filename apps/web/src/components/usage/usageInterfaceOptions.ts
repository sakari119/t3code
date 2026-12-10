import { msg } from "gt-react";

export const USAGE_INTERFACE_OPTIONS = [
  { id: "projectDistribution", label: msg("Expandable project usage") },
  { id: "projectTooltips", label: msg("Project usage tooltips") },
  { id: "chatTooltips", label: msg("Chat usage tooltips") },
  { id: "quotaRings", label: msg("Composer provider quota rings") },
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
