"use client";

import Link, { useLinkStatus } from "next/link";
import { useRouter } from "next/navigation";
import { isHomePath } from "./nav.ts";
import { useCoinIntent, useRouteFeedback, type CoinPreview } from "./RouteFeedback.tsx";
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

/** Keep Next's normal link navigation while reporting the click outside the route. */
export function RouteLink({
  href,
  destinationSymbol,
  destinationCoin,
  onClick,
  onNavigate,
  ...props
}: ComponentProps<typeof Link> & { destinationSymbol?: string; destinationCoin?: CoinPreview }) {
  const begin = useRouteFeedback();
  const pointerLink = useRef<HTMLAnchorElement | null>(null);

  return (
    <Link
      {...props}
      href={href}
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
        begin?.(href, destinationSymbol, destinationCoin);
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
  ...props
}: Omit<ComponentProps<typeof Link>, "href" | "onNavigate"> & {
  href: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const begin = useRouteFeedback();
  return (
    <Link
      {...props}
      href={href}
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
  const coin = props.destinationCoin && typeof props.href === "string" && props.href.startsWith("/coin/");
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
