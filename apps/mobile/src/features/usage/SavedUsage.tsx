import { useGT, useLocale } from "gt-react-native";
import { AppText as Text } from "../../components/ui/AppText";

export function SavedUsage({
  at,
  label,
}: {
  readonly at: number | string;
  readonly label?: string;
}) {
  const gt = useGT();
  const locale = useLocale();
  const date = new Date(at);
  return (
    <Text className="text-xs text-foreground-muted">
      {label ? label + " · " : null}
      {gt`Offline`}
      {Number.isFinite(date.getTime())
        ? " · " +
          date.toLocaleString(locale, {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })
        : null}
    </Text>
  );
}
