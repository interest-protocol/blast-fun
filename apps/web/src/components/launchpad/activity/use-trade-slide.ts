import { behindModal } from "#web/components/ui-libraries/modal-focus.ts";
import { prefersReducedMotion } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useLayoutEffect, useRef, type RefObject } from "react";
import { EASE_OUT, T3, T4 } from "#web/components/blast-ui/motion-tokens.ts";

/** Move existing rows down by one row as the latest trade enters. */
export function useTradeSlide(list: RefObject<HTMLOListElement | null>, entering?: string | null, slide?: boolean) {
  useLayoutEffect(() => {
    const track = list.current;
    const first = track?.children[0];
    const second = track?.children[1];
    if (!slide || !entering || !track?.animate || behindModal(track) || !(first instanceof HTMLElement)) return;
    const distance = second instanceof HTMLElement ? second.offsetTop - first.offsetTop : first.offsetHeight;
    const animation = track.animate(
      [{ transform: `translateY(${-distance}px)` }, { transform: "none" }],
      { duration: T3, easing: EASE_OUT },
    );
    return () => animation.cancel();
  }, [list, entering, slide]);
}

/** A burst gets one tint at the visible head. Never replay a hidden, filtered or held swap. */
export function usePoolTradeTint(list: RefObject<HTMLOListElement | null>, cursor: string | null | undefined, side?: "buy" | "sell") {
  const seen = useRef(cursor);
  useLayoutEffect(() => {
    if (!cursor || seen.current === cursor) return;
    seen.current = cursor;
    const row = list.current?.firstElementChild;
    if (!side || !row?.animate || document.hidden || row.closest("[hidden], [inert]") || behindModal(row) || prefersReducedMotion()) return;
    const color = side === "buy" ? "var(--up)" : "var(--down)";
    const animation = row.animate([
      { backgroundColor: "color-mix(in srgb, " + color + " 14%, transparent)", offset: .2, easing: EASE_OUT },
      { backgroundColor: "transparent" },
    ], { duration: T4 });
    return () => animation.cancel();
  }, [list, cursor, side]);
}
