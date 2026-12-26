"use client";

import type { KeyboardEvent, MouseEvent } from "react";

/** Where the desktop header's Sign in goes, and the click that opens the sign-in sheet over the page instead. */
export type HeaderSignIn = Readonly<{ href: string; onClick: (event: MouseEvent<HTMLAnchorElement>) => void }>;

function pressWithSpace(event: KeyboardEvent<HTMLAnchorElement>) {
  if (event.key !== " ") return;
  event.preventDefault();
  if (!event.repeat) event.currentTarget.click();
}

/**
 * The desktop header's Sign in is drawn seconds before the page's scripts start on a slow connection. A link, so a
 * press in that time goes to the sign-in page instead of nowhere. It looks like a button, so Space presses it too.
 * `pending`: the viewer is signing in, so it keeps its place and does nothing.
 */
export function headerSignInProps(signIn: HeaderSignIn | undefined, pending: boolean) {
  return {
    "aria-disabled": pending || undefined,
    "data-header-sign-in": "",
    href: signIn?.href ?? "/sign-in",
    onClick: pending ? (event: MouseEvent<HTMLAnchorElement>) => event.preventDefault() : signIn?.onClick,
    onKeyDown: pressWithSpace,
    prefetch: false,
  } as const;
}
