import { msg } from "gt-react";

export const chatIconColorLabel = msg("Show chat icons in color");

export const WORKSPACE_INTERFACE_OPTIONS = [
  { id: "compactChatList", label: msg("Compact local chat list"), defaultValue: true },
  { id: "coloredChatIcons", label: chatIconColorLabel, defaultValue: true },
  { id: "compactChatRows", label: msg("Compact chat rows"), defaultValue: true },
  {
    id: "includeRemoteChats",
    label: msg("Include chats from other computers"),
    defaultValue: false,
  },
  { id: "includeSettledChats", label: msg("Include settled chats"), defaultValue: false },
  { id: "includeSnoozedChats", label: msg("Include snoozed chats"), defaultValue: false },
  { id: "messageNavigation", label: msg("Message navigation rail"), defaultValue: false },
  {
    id: "nativeFileLinks",
    label: msg("Open file links in the system default app"),
    defaultValue: true,
  },
  { id: "contextRing", label: msg("Composer context window ring"), defaultValue: true },
  { id: "chatUsageShares", label: msg("Chat header token and cost shares"), defaultValue: true },
  { id: "jobElapsedTime", label: msg("Total job time in the chat list"), defaultValue: true },
] as const;

export type WorkspaceInterfaceOption = (typeof WORKSPACE_INTERFACE_OPTIONS)[number]["id"];
