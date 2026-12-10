import { DISTRIBUTION } from "@t3tools/shared/distribution";
import type { ColorValue } from "react-native";
import Svg, { Text } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedText = withUniwind(Text);

export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = 140 / 25;
  return (
    <Svg
      accessibilityLabel={DISTRIBUTION.name}
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="0 0 140 25"
    >
      <ThemedText
        x="0"
        y="21"
        fontSize="25"
        fontWeight="650"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      >
        {DISTRIBUTION.name}
      </ThemedText>
    </Svg>
  );
}
