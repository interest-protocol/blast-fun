"use client";

import { behindModal } from "#web/components/ui-libraries/modal-focus.ts";
import { useEffect, useRef, type RefObject } from "react";
import { instantFeedback } from "../../feedback-motion.ts";
import { MOTION } from "../../motion-tokens.ts";

export function tradeFeedback(node: HTMLElement, confirmed: boolean) {
  if (document.hidden || behindModal(node) || instantFeedback() || !node.animate) return;
  const content = node.querySelector<HTMLElement>(":scope > span:first-child");
  return content?.animate(confirmed
    ? [{ opacity: .6, transform: "scale(.92)" }, { opacity: 1, transform: "scale(1.09)" }, { transform: "none" }]
    : [{ opacity: .5 }, { opacity: 1 }], { duration: confirmed ? MOTION.smooth : MOTION.fast, easing: MOTION.enter });
}

export function useConfirmedBuy(wrap: RefObject<HTMLElement | null>, bought: number) {
  const seen = useRef(bought);
  useEffect(() => {
    const changed = bought > seen.current;
    seen.current = bought;
    const bolt = wrap.current?.querySelector<HTMLElement>(".k-qbuy, .lg-qb");
    if (!changed || !bolt) return;
    const feedback = tradeFeedback(bolt, true);
    return () => feedback?.cancel();
  }, [bought, wrap]);
}
