/**
 * Home's notifications. Both boards draw the bell as a link to the Notifications page (no popover
 * or list on Home), so there is nothing new to mount:
 * - desktop: DesktopRail's `notificationsHref={NOTIFICATIONS_PATH}` (the board's rail bell has no dot);
 * - phone: PhoneHeader's `notificationsHref={NOTIFICATIONS_PATH}` and `unread`, from
 *   `useUnreadNotifications().count > 0` (the app's shared unread read: refreshed on focus and
 *   visibility, never polled). The Notifications page marks rows seen and links each row, as before.
 * e2e: apps/web/e2e/home/notifications.spec.ts.
 */
export { useUnreadNotifications } from "../../notifications/use-unread-notifications.tsx";
