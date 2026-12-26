import { pointer } from "d3-selection";
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { discs, part } from "./bubble-layout.ts";
import { canPullWallet } from "./wallet-map-zoom.ts";
import { T3 } from "../../motion-tokens.ts";

type Disc = { x?: number; y?: number; r: number };
type Pull = { index: number; dx: number; dy: number };
/** A pull belongs to the bubbles it began on: after a refresh its index can be another wallet's. */
type Held = Pull & { nodes: readonly Disc[] };
type Grip = Held & { id: number; x: number; y: number; clientX: number; clientY: number; moved: boolean };

/** Deflect neighbours on a copy. The pack, balances and next live layout stay untouched. */
export function pullBubbles<T extends Disc>(nodes: readonly T[], width: number, pull: Pull | null, height = width) {
  if (!pull || !nodes[pull.index]) return nodes;
  const { index, dx, dy } = pull;
  const inside = (value: number, r: number, size: number) => Math.max(r, Math.min(size - r, value));
  const moving = discs(nodes.map(({ x = 0, y = 0, r }, i) =>
    ({ r, x: inside(x + (i === index ? dx : 0), r, width), y: inside(y + (i === index ? dy : 0), r, height) })));
  for (let step = 0; step < 3; step++) {
    part(moving);
    moving.vx[index] = moving.vy[index] = 0;
  }
  return nodes.map((node, i) => ({ ...node,
    x: inside(moving.x[i]! + moving.vx[i]!, node.r, width), y: inside(moving.y[i]! + moving.vy[i]!, node.r, height) }));
}

/** The bubble under the pointer: an element with `data-wallet` and its place in the list as `data-index`. */
const walletOf = (target: EventTarget) => target instanceof Element ? target.closest<SVGElement>("[data-wallet]") : null;

/** D3 zoom owns the background and pinch. `grip` goes on the group that holds every bubble, so a map of two
 * hundred has one set of handlers. A pull is measured in that group's SVG space, so screen pixels track the
 * pointer even after zooming or resizing. */
export function useBubbleDrag<T extends Disc>(nodes: readonly T[], width: number, height = width) {
  const grip = useRef<Grip | null>(null);
  const frame = useRef(0);
  const suppressClick = useRef(false);
  const [latest, setPull] = useState<Held | null>(null);
  const pull = latest?.nodes === nodes ? latest : null;
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // A second touch hands both pointers to D3, including a pinch begun on a bubble.
  function onPointerDownCapture(event: PointerEvent<SVGSVGElement>) {
    if (event.isPrimary || !grip.current) return;
    grip.current = null;
    suppressClick.current = true;
    cancelAnimationFrame(frame.current);
    setPull(null);
  }

  function start(event: PointerEvent<SVGGElement>) {
    const wallet = walletOf(event.target);
    if (!wallet || !event.isPrimary || event.button !== 0) return;
    suppressClick.current = false;
    if (!canPullWallet(wallet)) return;
    const index = Number(wallet.dataset.index);
    const [x, y] = pointer(event, event.currentTarget);
    wallet.setPointerCapture(event.pointerId);
    const offset = pull?.index === index ? pull : null;
    grip.current = {
      nodes, id: event.pointerId, index, x: x - (offset?.dx ?? 0), y: y - (offset?.dy ?? 0),
      dx: 0, dy: 0, clientX: event.clientX, clientY: event.clientY, moved: false,
    };
  }

  function move(event: PointerEvent<SVGGElement>) {
    const held = grip.current;
    if (!held || held.id !== event.pointerId) return;
    const [x, y] = pointer(event, event.currentTarget);
    held.dx = x - held.x;
    held.dy = y - held.y;
    if (!held.moved && Math.hypot(event.clientX - held.clientX, event.clientY - held.clientY) < 5) return;
    held.moved = true;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => setPull({ nodes: held.nodes, index: held.index, dx: held.dx, dy: held.dy }));
  }

  function end(event: PointerEvent<SVGGElement>) {
    const held = grip.current;
    if (!held || held.id !== event.pointerId) return;
    grip.current = null;
    if (!held.moved) return;
    suppressClick.current = true;
    cancelAnimationFrame(frame.current);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setPull(null);
    const startTime = performance.now();
    const settle = (now: number) => {
      const remaining = Math.max(0, 1 - Math.max(0, now - startTime) / T3) ** 3;
      if (!remaining) return setPull(null);
      setPull({ nodes: held.nodes, index: held.index, dx: held.dx * remaining, dy: held.dy * remaining });
      frame.current = requestAnimationFrame(settle);
    };
    frame.current = requestAnimationFrame(settle);
  }

  function click(event: MouseEvent<SVGGElement>) {
    if (suppressClick.current && walletOf(event.target)) event.stopPropagation();
  }

  return {
    onPointerDownCapture,
    bubbles: pullBubbles(nodes, width, pull, height),
    pulling: pull !== null,
    grip: { onPointerDown: start, onPointerMove: move, onLostPointerCapture: end, onClickCapture: click },
  };
}
