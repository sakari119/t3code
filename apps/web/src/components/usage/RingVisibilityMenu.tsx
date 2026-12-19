import { type ReactNode, useState } from "react";
import { T } from "gt-react";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuSeparator } from "../ui/menu";

export function RingVisibilityMenu({
  children,
  bars,
  onReset,
}: {
  children: ReactNode;
  bars: readonly {
    id: string;
    label: string;
    visible: boolean;
    toggle: (visible: boolean) => void;
  }[];
  onReset?: (() => void) | undefined;
}) {
  const [position, setPosition] = useState<DOMRect | null>(null);
  if (!bars.length && !onReset) return children;
  return (
    <>
      <span
        className="inline-flex shrink-0"
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setPosition(new DOMRect(event.clientX, event.clientY));
        }}
      >
        {children}
      </span>
      <Menu open={position !== null} onOpenChange={(open) => !open && setPosition(null)}>
        <MenuPopup
          anchor={position ? { getBoundingClientRect: () => position } : undefined}
          align="start"
          onClick={(event) => event.stopPropagation()}
        >
          {bars.map((bar) => (
            <MenuCheckboxItem
              key={bar.id}
              variant="visibility"
              checked={bar.visible}
              closeOnClick={false}
              onCheckedChange={bar.toggle}
            >
              {bar.label}
            </MenuCheckboxItem>
          ))}
          {onReset && (
            <>
              <MenuSeparator />
              <MenuItem onClick={onReset}>
                <T>Reset to default</T>
              </MenuItem>
            </>
          )}
        </MenuPopup>
      </Menu>
    </>
  );
}
