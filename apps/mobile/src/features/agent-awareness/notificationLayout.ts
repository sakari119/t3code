import type { SidebarRowLine } from "@t3tools/client-runtime/thread-row-layout";

const fields = ["project", "title", "status", "preview", "model", "branch"] as const;
export type NotificationField = (typeof fields)[number];
export type NotificationLayout = Readonly<Record<SidebarRowLine, readonly NotificationField[]>>;
export const defaultNotificationLayout: NotificationLayout = {
  top: ["project", "title"],
  middle: ["status", "preview"],
  bottom: [],
  hidden: ["model", "branch"],
};

export function isNotificationLayout(value: unknown): value is NotificationLayout {
  if (!value || typeof value !== "object") return false;
  const layout = value as Partial<NotificationLayout>;
  const lines = [layout.top, layout.middle, layout.bottom, layout.hidden];
  if (!lines.every(Array.isArray) || layout.hidden?.includes("title")) return false;
  const items = lines.flat();
  return items.length === fields.length && fields.every((field) => items.includes(field));
}

export function notificationText(
  layout: NotificationLayout,
  values: Record<NotificationField, string>,
) {
  const lines = [layout.top, layout.middle, layout.bottom]
    .map((line) =>
      line
        .map((field) => values[field].trim())
        .filter(Boolean)
        .join(" · "),
    )
    .filter(Boolean);
  return { title: lines[0] ?? values.title, body: lines.slice(1).join("\n") };
}
