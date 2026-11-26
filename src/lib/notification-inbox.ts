export type NotificationItem = {
  id: number;
  title: string | null;
  body: string | null;
  link: string | null;
  priority: string | null;
  created_at: string | null;
  read: number;
};

export const notificationPathArea = (link: string | null) =>
  link?.match(/^\/([a-z-]+)(?=[/?#]|$)/)?.[1] ?? '';

export function notificationLink(link: string | null) {
  return link && /^\/(?![\/\\])/.test(link) && !/[\\\x00-\x20]/.test(link) ? link : null;
}
