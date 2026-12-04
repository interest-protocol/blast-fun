"use client";

import type { ReactNode } from "react";

import { useAvatarImage } from "../../use-avatar-image.ts";

/**
 * The reader's own picture inside one of Home's round account controls — the header's Account
 * button, the rail's "Your profile" and the phone tab bar's profile tab.
 *
 * All three drew a person glyph and nothing else: not a fallback, the only thing they could draw,
 * because none of them took a picture at all. A reader with a photo on their profile still saw the
 * same grey figure everywhere on Home.
 *
 * The glyph stays for a reader who has no picture, and comes back when the picture will not load,
 * so these controls never show a broken square. The ball around it is the control's own, which is
 * why this draws only what goes inside.
 */
export function AccountFace({ src, children }: Readonly<{ src: string | null | undefined; children: ReactNode }>) {
  const { image, onFailed } = useAvatarImage(src);
  if (!image) return children;
  return (
    // A reader's picture is on any host their identity provider uses; the ball sizes it.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt=""
      className="acc-face"
      decoding="async"
      key={image}
      onError={onFailed}
      ref={(element) => { if (element?.complete && element.naturalWidth === 0) onFailed(); }}
      referrerPolicy="no-referrer"
      src={image}
    />
  );
}
