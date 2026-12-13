import type { ComponentProps } from "react";
import { useWorkspaceInterface } from "../../hooks/useWorkspaceInterface";
import { cn } from "../../lib/utils";
import { ProjectFavicon } from "../ProjectFavicon";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";

export function SidebarProjectIcon(props: ComponentProps<typeof ProjectFavicon>) {
  const color = useWorkspaceInterface("coloredChatIcons");
  return <ProjectFavicon {...props} className={cn(props.className, !color && "grayscale")} />;
}

export function SidebarProviderIcon(props: ComponentProps<typeof ProviderInstanceIcon>) {
  const color = useWorkspaceInterface("coloredChatIcons");
  return <ProviderInstanceIcon {...props} className={cn(props.className, !color && "grayscale")} />;
}
