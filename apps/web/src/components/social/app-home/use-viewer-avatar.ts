"use client";

import { useContext } from "react";

import { SocialAccountContext } from "#web/components/social/use-social-account.ts";

/**
 * The reader's own profile picture, for Home's account controls.
 *
 * `useSocialViewer` carries who the reader is but not what they look like, so Home drew a person
 * glyph for everyone. The picture is on the shared `me` read that `SocialSession` already provides
 * above this page, so this costs no request of its own; it is null until that read lands, and the
 * glyph stands in until then and for a reader who has set no picture.
 */
export function useViewerAvatar(): string | null {
  return useContext(SocialAccountContext)?.account?.avatar_url ?? null;
}
