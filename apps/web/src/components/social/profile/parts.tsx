"use client";

import clsx from "clsx";

import { AccountAvatar } from "#web/components/social/AccountAvatar.tsx";

/** A round account avatar at one of the design's sizes, decorative. The seed keeps a generated avatar stable. */
export function Avatar({ seed, url, size }: Readonly<{ seed: string; url: string | null; size: 18 | 34 | 40 | 89 }>) {
  return (
    <span aria-hidden="true" className={clsx("av", `s${size}`)}>
      <AccountAvatar accountId={seed} avatarUrl={url} size={size} />
    </span>
  );
}
