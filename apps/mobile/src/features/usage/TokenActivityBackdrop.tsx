import type { UsageProviderKind } from "@t3tools/contracts/usage";
import {
  CALENDAR_WEEKS,
  tokenCalendarDays,
  tokenCalendarWindow,
} from "@t3tools/shared/tokenCalendar";
import { makeWindow } from "@t3tools/shared/usageFormat";
import { Platform, View } from "react-native";
import Svg, { Rect } from "react-native-svg";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { useAppForeground } from "../../lib/appState";
import { useNowMinuteMs } from "../../lib/clock";
import { useUsage } from "../../state/usage";
import { tokenActivityGrid } from "./tokenActivityGrid";

const hiddenProviders: ReadonlySet<UsageProviderKind> = new Set();
const step = Platform.OS === "ios" ? 5 : 7;
const height = 7 * step - 1;

export function TokenActivityBackdrop() {
  const foreground = useAppForeground();
  const now = new Date(useNowMinuteMs(foreground));
  const { colorScheme } = useControlTheme();
  // A fixed range lets the offline cache reuse yesterday's summary after midnight.
  const { merged } = useUsage(
    makeWindow(CALENDAR_WEEKS * 7, now),
    null,
    hiddenProviders,
    foreground,
  );
  const days = tokenCalendarDays(tokenCalendarWindow(now), merged.daily);
  const cells = tokenActivityGrid(days, colorScheme === "light");
  if (cells.length === 0) return null;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: "absolute",
        top: "50%",
        marginTop: -height / 2,
        right: 0,
        left: 0,
        alignItems: "flex-end",
        overflow: "hidden",
        height,
      }}
    >
      <Svg width={CALENDAR_WEEKS * step} height={height}>
        {cells.map((cell) => (
          <Rect
            key={cell.day}
            x={cell.column * step}
            y={cell.row * step}
            width={step - 1}
            height={step - 1}
            fill={cell.fill}
            fillOpacity={cell.opacity}
          />
        ))}
      </Svg>
    </View>
  );
}
