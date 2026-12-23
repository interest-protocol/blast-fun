import type { Metadata } from "next";

import { NotificationsScreen } from "#web/components/social/notifications/NotificationsScreen.tsx";

// The browser reads this page's data itself, so a return within 5 minutes needs nothing from the server.
export const unstable_dynamicStaleTime = 300;

export const metadata: Metadata = { title: "Notifications", robots: { index: false, follow: false } };

/**
 * `/notifications` (canonical UI §13): the signed-in account's own
 * notifications, read in the browser with the viewer's credentials (personal
 * data, never server-rendered or cached). The social layout already answers
 * not-found while the social feed is off. The page has no right column: a
 * notification list is the whole page (Jose, 2026-12-11).
 */
export default function NotificationsPage() {
  return <NotificationsScreen />;
}
