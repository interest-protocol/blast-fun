import {
  NOTIFICATION_UNREAD_NEWEST_PARAMETER,
  SOCIAL_NOTIFICATIONS_READ_ALL_PATH,
  SOCIAL_NOTIFICATIONS_UNREAD_PATH,
  socialNotificationUnreadResultSchema,
  socialNotificationUnreadSchema,
  type SocialNotificationUnread,
  type SocialNotificationUnreadNewest,
} from "@blast/core/web/contracts/notifications.ts";
import { NOTIFICATION_SIGNALS_PARAMETER } from "@blast/core/web/contracts/signals.ts";

import {
  callSocialApi,
  type ApiResult,
  type SocialApiOptions,
} from "#web/components/social/social-api.ts";

/** The bell counts what the Signals page shows: a coin's many trades are one signal. */
const COUNTED = `curves=1&${NOTIFICATION_SIGNALS_PARAMETER}=1`;

/**
 * The bell's calls (contract in `contracts/notifications.ts`), through the shared social call (`callSocialApi`):
 * the viewer's own credentials, never cached.
 */

export function fetchUnreadCount(
  options: SocialApiOptions,
): Promise<ApiResult<SocialNotificationUnread>> {
  return callSocialApi(
    options,
    `${SOCIAL_NOTIFICATIONS_UNREAD_PATH}?${COUNTED}`,
    { method: "GET" },
    socialNotificationUnreadSchema,
  );
}

/** The count and the newest unread ID: the small read a visible tab polls to spot new alerts. */
export function fetchUnreadNewest(
  options: SocialApiOptions,
): Promise<ApiResult<SocialNotificationUnread & Partial<SocialNotificationUnreadNewest>>> {
  return callSocialApi(
    options,
    `${SOCIAL_NOTIFICATIONS_UNREAD_PATH}?${NOTIFICATION_UNREAD_NEWEST_PARAMETER}=1&${COUNTED}`,
    { method: "GET" },
    socialNotificationUnreadResultSchema,
  );
}

export function markNotificationsSeen(
  options: SocialApiOptions,
  through: string,
): Promise<ApiResult<SocialNotificationUnread>> {
  return callSocialApi(
    options,
    `${SOCIAL_NOTIFICATIONS_READ_ALL_PATH}?${COUNTED}`,
    { method: "POST", body: { through } },
    socialNotificationUnreadSchema,
  );
}
