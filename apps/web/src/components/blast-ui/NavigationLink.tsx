"use client";

import Link, { useLinkStatus } from "next/link";
import { useRouter } from "next/navigation";
import { openedOnSharedCopy } from "#web/lib/shared-copy.ts";
import { isHomePath, standsInForCoin } from "./nav.ts";
import { originIsBehind } from "./list-restoration.ts";
import { opensMarket, type OpeningCoin } from "./opening-coin.ts";
import { useCoinIntent, useRouteFeedback } from "./RouteFeedback.tsx";
import { useRef, useState, useTransition, type ComponentProps, type ReactNode } from "react";

/** With a label, marks the text it wraps; without one, marks its link for the shared pressed style in `globals.css`. */
export function NavPending({ label, children }: Readonly<{ label?: string; children?: ReactNode }> = {}) {
  const { pending } = useLinkStatus();
  if (label) return (
    <>
      <span data-pending={pending ? "" : undefined}>{children}</span>
      <span className="sr-only" aria-atomic="true" aria-live="polite">{pending ? label : ""}</span>
    </>
  );
  return pending ? <i data-pending="link" hidden /> : null;
}

type LinkProps = ComponentProps<typeof Link>;

/** The link's own choice, except that a tab opened on a shared copy of Home never prefetches Home (`openedOnSharedCopy`). */
function prefetchOf(href: LinkProps["href"], prefetch: LinkProps["prefetch"]): LinkProps["prefetch"] {
  const toHome = typeof href === "string" && isHomePath(href.split(/[?#]/, 1)[0]!);
  return toHome && openedOnSharedCopy() ? false : prefetch;
}

/**
 * A coin's frame is on screen from the press, but Next adds the history entry only when the page answers. Back in between
 * would leave the page under the frame, and Blast itself on the visit's first page. So the press adds an entry for the
 * page under the frame, and the coin's page replaces that entry. It carries Next's own state, so Back in between returns
 * through Next, which then drops the coin on its way.
 */
function keepPageBehind(href: string): void {
  const { history, location } = window;
  if (new URL(href, location.href).href === location.href) return;
  const state = { ...history.state, blastOpening: { over: location.href, at: Date.now() } };
  // A second press before the first page answers already has its entry.
  if (standsInForCoin()) history.replaceState(state, "");
  else history.pushState(state, "");
  originIsBehind();
}

/** Keep Next's normal link navigation while reporting the click outside the route. */
export function RouteLink({
  href,
  destinationCoin,
  onClick,
  onNavigate,
  prefetch,
  replace,
  ...props
}: LinkProps & { destinationCoin?: OpeningCoin }) {
  const begin = useRouteFeedback();
  const framed = !replace && typeof href === "string" && opensMarket(href, destinationCoin);
  const pointerLink = useRef<HTMLAnchorElement | null>(null);

  return (
    <Link
      {...props}
      href={href}
      prefetch={prefetchOf(href, prefetch)}
      replace={replace || framed}
      onClick={(event) => {
        pointerLink.current = event.detail > 0 ? event.currentTarget : null;
        onClick?.(event);
      }}
      onNavigate={(event) => {
        let cancelled = false;
        onNavigate?.({ preventDefault: () => { cancelled = true; event.preventDefault(); } });
        if (cancelled || typeof href !== "string") return;
        // Chromium forces a style pass over Home when React removes a focused row.
        // Release only the clicked link after Next accepts an ordinary pointer navigation.
        const link = pointerLink.current;
        if (link && link === document.activeElement && href.startsWith("/coin/") &&
          isHomePath(window.location.pathname) && link.closest("[data-list-row]")) link.blur();
        if (framed) keepPageBehind(href);
        begin?.(href, destinationCoin);
      }}
    />
  );
}

/** Cached pages can still need rendering time; acknowledge their transition too. */
export function PrimaryLink({
  children,
  href,
  scroll,
  replace,
  prefetch,
  ...props
}: Omit<LinkProps, "href" | "onNavigate"> & {
  href: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const begin = useRouteFeedback();
  return (
    <Link
      {...props}
      href={href}
      prefetch={prefetchOf(href, prefetch)}
      scroll={scroll}
      onNavigate={(event) => {
        event.preventDefault();
        begin?.(href);
        startTransition(() =>
          replace
            ? router.replace(href, { scroll })
            : router.push(href, { scroll }),
        );
      }}
    >
      {children}
      {pending ? <i data-pending="" hidden /> : null}
    </Link>
  );
}

/** Detail lists prefetch only the link targeted by pointer, keyboard or touch. */
export function IntentLink({
  children,
  onPointerEnter,
  onMouseEnter,
  onPointerUp,
  onFocus,
  ...props
}: Omit<ComponentProps<typeof RouteLink>, "prefetch">) {
  // Touch generates mouse/focus events too. Starting a route prefetch there races the
  // actual tap. Warm only shared chart code on real hover or keyboard focus.
  const warmCoinChart = useCoinIntent();
  const coin = typeof props.href === "string" && opensMarket(props.href, props.destinationCoin);
  // A live ticker can replace the coin without remounting this link.
  const [activeHref, setActiveHref] = useState<typeof props.href | null>(null);
  return (
    <RouteLink
      {...props}
      prefetch={!coin && activeHref === props.href ? null : false}
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        if (coin && !event.defaultPrevented && event.pointerType === "mouse") warmCoinChart?.();
      }}
      onMouseEnter={(event) => {
        onMouseEnter?.(event);
        if (!coin) setActiveHref(props.href);
      }}
      onPointerUp={(event) => {
        onPointerUp?.(event);
        // Touch scrolling delivers pointercancel. Never prefetch every row crossed by a swipe.
        if (!coin && !event.defaultPrevented && event.pointerType === "touch" && event.isPrimary) setActiveHref(props.href);
      }}
      onFocus={(event) => {
        onFocus?.(event);
        if (!coin) setActiveHref(props.href);
        else if (!event.defaultPrevented && event.currentTarget.matches(":focus-visible")) warmCoinChart?.();
      }}
    >
      {children}
      <NavPending />
    </RouteLink>
  );
}
