import { useEffect, useLayoutEffect, useRef, useState } from "react";

function stride(node: HTMLElement) {
  const [first, second] = node.children;
  return first && second ? second.getBoundingClientRect().left - first.getBoundingClientRect().left : 0;
}

function advance(node: HTMLElement | null, recycle: (count: number) => void) {
  if (!node || document.hidden || node.matches(":hover, :focus-within, [data-dragging]")) return;
  const remaining = node.scrollWidth - node.clientWidth - node.scrollLeft;
  const step = stride(node);
  if (step <= 0 || node.scrollWidth <= node.clientWidth) return;
  if (remaining > 1) {
    node.scrollBy({ left: step, behavior: "smooth" });
    return;
  }
  // Move only the cards already off the left edge behind the visible ones.
  recycle(Math.round(node.scrollLeft / step));
}

export function useRankLoop(reduced: boolean) {
  const strip = useRef<HTMLElement>(null);
  const [start, setStart] = useState(0);
  useEffect(() => {
    if (reduced) return;
    const recycle = (count: number) => setStart(previous => previous + count);
    const timer = window.setInterval(() => advance(strip.current, recycle), 4_000);
    return () => window.clearInterval(timer);
  }, [reduced]);

  // The same cards now start the row. Preserve their screen positions before
  // paint, then let the browser take its usual single step past the seam.
  useLayoutEffect(() => {
    const node = strip.current;
    if (!start || !node) return;
    node.scrollTo({ left: 0, behavior: "instant" });
    node.scrollBy({ left: stride(node), behavior: "smooth" });
  }, [start]);
  return { strip, start };
}
