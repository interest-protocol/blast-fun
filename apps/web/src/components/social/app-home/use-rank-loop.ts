import { useLayoutEffect, useRef } from "react";

// One shared clock for autoplay and direct manipulation. Each real link
// finishes its lap just outside the left edge and returns beyond the right.
const CARD_MS = 6_000;

function lap(cards: Element[], step: number, time: number) {
  return cards.map((card, index) => {
    const ahead = cards.length - index - 1;
    const animation = card.animate([
      { transform: `translateX(${ahead * step}px)` },
      { transform: `translateX(${-(index + 1) * step}px)` },
    ], { duration: cards.length * CARD_MS, delay: -ahead * CARD_MS, iterations: Infinity, easing: "linear" });
    animation.currentTime = time;
    return animation;
  });
}

function track(node: HTMLElement, reduced: boolean, initial: number) {
  let animations: Animation[] = [];
  let step = 0;
  let time = initial;
  const position = () => Number(animations[0]?.currentTime ?? time);
  function stop() {
    time = position();
    for (const animation of animations) animation.cancel();
    animations = [];
    delete node.dataset.loop;
  }
  function playback() {
    const paused = reduced || document.hidden || node.matches(":hover, :focus-within, [data-dragging]");
    for (const animation of animations) {
      if (paused) animation.pause();
      else animation.play();
    }
  }
  function measure() {
    stop();
    const cards = Array.from(node.children);
    const [first, second] = cards;
    if (!first || !second || !node.clientWidth || node.scrollWidth <= node.clientWidth) return;
    step = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
    if (step <= 0) return;
    node.dataset.loop = "";
    animations = lap(cards, step, time);
    playback();
  }
  function move(px: number) {
    if (!animations.length) return;
    const period = animations.length * CARD_MS;
    const next = position() + px * CARD_MS / step;
    const wrapped = ((next % period) + period) % period;
    for (const animation of animations) animation.currentTime = wrapped;
  }
  function reveal(event: FocusEvent) {
    playback();
    if (!(event.target instanceof Element)) return;
    const card = event.target.closest("[data-rank]");
    if (!card) return;
    const bounds = node.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    if (box.left < bounds.left) move(box.left - bounds.left);
    else if (box.right > bounds.right) move(box.right - bounds.right);
  }

  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(node);
  const controller = new AbortController();
  const { signal } = controller;
  node.addEventListener("pointerenter", playback, { signal });
  node.addEventListener("pointerleave", playback, { signal });
  node.addEventListener("focusin", reveal, { signal });
  node.addEventListener("focusout", () => queueMicrotask(playback), { signal });
  document.addEventListener("visibilitychange", playback, { signal });
  bindScroll(node, move, playback, signal);
  return () => {
    controller.abort();
    delete node.dataset.dragging;
    observer.disconnect();
    stop();
    return time;
  };
}

function bindScroll(node: HTMLElement, move: (px: number) => void, playback: () => void, signal: AbortSignal) {
  let pointer: { id: number; x: number; y: number } | null = null;
  node.addEventListener("wheel", event => {
    if (!node.hasAttribute("data-loop") || event.ctrlKey) return;
    const dx = event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX;
    if (!dx || Math.abs(dx) < Math.abs(event.deltaY)) return;
    event.preventDefault();
    move(dx * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? node.clientWidth : 1));
  }, { signal, passive: false });

  node.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0 || !node.hasAttribute("data-loop")) return;
    if (event.target instanceof Element && event.target.closest("button")) return;
    if (event.pointerType === "mouse") event.preventDefault();
    // Keep fast drags even when the pointer leaves the row in one frame.
    // The link owns a tap until the movement crosses the drag threshold.
    if (event.target instanceof Element) event.target.closest("a")?.setPointerCapture(event.pointerId);
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
  }, { signal });
  node.addEventListener("pointermove", event => {
    if (!pointer || pointer.id !== event.pointerId || !(event.buttons & 1)) return;
    const dx = pointer.x - event.clientX;
    if (!node.hasPointerCapture(pointer.id)) {
      if (Math.hypot(dx, pointer.y - event.clientY) < 5) return;
      node.setPointerCapture(pointer.id);
      node.dataset.dragging = "";
      playback();
    }
    move(dx);
    pointer.x = event.clientX;
  }, { signal });
  function release(event: PointerEvent) {
    if (pointer?.id !== event.pointerId) return;
    pointer = null;
    delete node.dataset.dragging;
    playback();
  }
  node.addEventListener("pointerup", release, { signal });
  node.addEventListener("pointercancel", release, { signal });
  node.addEventListener("lostpointercapture", event => {
    if (event.target === node) release(event);
  }, { signal });
}

export function useRankLoop(reduced: boolean, order: string) {
  const strip = useRef<HTMLElement>(null);
  const time = useRef(0);
  useLayoutEffect(() => {
    const node = strip.current;
    if (!node || !order) return;
    const disconnect = track(node, reduced, time.current);
    return () => { time.current = disconnect(); };
  }, [order, reduced]);
  return strip;
}
