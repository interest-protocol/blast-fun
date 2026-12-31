"use client";

import { useLayoutEffect, useState } from "react";

const USUAL = 24;
/** The usual room first, then less of it down to half, then a little more. */
const ROOMS = [...Array.from({ length: 13 }, (_, i) => USUAL - i), ...Array.from({ length: 12 }, (_, i) => USUAL + 1 + i)];

/** A tab's whole width, and that of its name: the rest is its number, or the room kept for one. */
export type TabWidth = Readonly<{ whole: number; name: number }>;

/**
 * The room between tabs that scroll sideways, in pixels, for which the window's edge cuts through a name and never stands
 * between two: a cut name says that there is more. `edge`: how much of the row shows, its padding left out.
 */
export function cutGap(tabs: readonly TabWidth[], edge: number): number {
  for (const gap of ROOMS) {
    let start = 0;
    // Every tab fits, so there is nothing to say.
    if (tabs.reduce((sum, { whole }) => sum + whole + gap, -gap) <= edge) return gap;
    for (const { whole, name } of tabs) {
      if (start + whole > edge) {
        const shown = (edge - start) / name;
        if (shown >= .25 && shown <= .8) return gap;
        break;
      }
      start += whole + gap;
    }
  }
  return USUAL;
}

function widthOf(tab: Element): TabWidth {
  const whole = tab.getBoundingClientRect().width;
  // The name is the first text in it; its number follows.
  const text = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT).nextNode();
  if (!text) return { whole, name: whole };
  const name = document.createRange();
  name.selectNodeContents(text);
  return { whole, name: name.getBoundingClientRect().width };
}

/** Sets `--tab-gap` on the row that holds the tabs, before it is first drawn and when its width changes. Returns the row's ref. */
export function useCutTabs(tabs: string) {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!node) return;
    const fit = () => {
      const list = node.querySelector('[role="tablist"]'), names = [...node.querySelectorAll('[role="tab"]')];
      if (!list || !node.clientWidth) return;
      node.style.setProperty("--tab-gap", cutGap(names.map(widthOf), node.clientWidth - parseFloat(getComputedStyle(list).paddingInlineStart || "0")) + "px");
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(fit);
    sizes.observe(node);
    // The names change width once, when their font arrives.
    node.querySelectorAll('[role="tab"]').forEach(name => sizes.observe(name));
    return () => sizes.disconnect();
  }, [node, tabs]);
  return setNode;
}
