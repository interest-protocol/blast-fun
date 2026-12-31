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

/** As long as `glow` in TradeRow.module.css. */
const BIG_GLOW_MS = 1_200;

/** A burst gets one tint at the visible head. Never replay a hidden, filtered or held swap. */
export function usePoolTradeTint(list: RefObject<HTMLOListElement | null>, cursor: string | null | undefined, side?: "buy" | "sell") {
  const seen = useRef(cursor);
  useLayoutEffect(() => {
    if (!cursor || seen.current === cursor) return;
    seen.current = cursor;
    const row = list.current?.firstElementChild;
    if (!side || !row?.animate || document.hidden || row.closest("[hidden], [inert]") || behindModal(row) || prefersReducedMotion()) return;
    const color = side === "buy" ? "var(--up-soft)" : "var(--down-soft)";
    const animation = row.animate([
      { backgroundColor: color, offset: .2, easing: EASE_OUT },
      { backgroundColor: "transparent" },
    ], { duration: T4 });
    const glow = row.querySelector("[data-big] > :first-child")?.animate([{ boxShadow: "0 0 .75rem .125rem var(--side)", offset: .3 }], { duration: BIG_GLOW_MS });
    return () => { animation.cancel(); glow?.cancel(); };
  }, [list, cursor, side]);
}
