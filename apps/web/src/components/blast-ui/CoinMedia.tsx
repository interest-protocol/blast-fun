"use client";

import { behindModal, modalFocusChange } from "#web/components/ui-libraries/modal-focus.ts";
import { useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentPropsWithRef } from "react";
import { useMotionMode } from "../ui-libraries/motion-mode.ts";
import { useReducedMotion } from "../ui-libraries/browser-prefs.ts";
import { loopUrl } from "./coin-media-url.ts";
import { MOTION } from "./motion-tokens.ts";

const playing = new Set<HTMLImageElement>();

type Props = ComponentPropsWithRef<"img"> & { src: string; detail?: boolean };

export function CoinMedia({ src, detail, ...props }: Props) {
  const loop = loopUrl(src);
  // Most images have no animation. Keep their existing load, fallback and decode paths.
  // eslint-disable-next-line @next/next/no-img-element
  return loop ? <Playable key={src} {...props} src={src} loop={loop} detail={detail} /> : <img {...props} src={src} alt="" />;
}

function Playable({ src, loop, detail, ref, ...props }: Props & { loop: string }) {
  const image = useRef<HTMLImageElement>(null);
  const mode = useMotionMode();
  const reduced = useReducedMotion();
  const [active, setActive] = useState(false);
  const [broken, setBroken] = useState(false);
  const allowed = mode === "Full" && !reduced && !broken;
  useImperativeHandle(ref, () => image.current!, []);
  if (active && !allowed) setActive(false);
  useLayoutEffect(() => {
    const node = image.current;
    const target = detail ? node : node?.closest<HTMLElement>("[data-list-row][data-list-lane]");
    if (!node || !target || !allowed || typeof IntersectionObserver === "undefined") return;
    if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
    const controller = new AbortController();
    let visible = false;
    let hover = false;
    let focus = false;
    let burst: Animation | undefined;
    let arrival: Animation | undefined;
    function sync() {
      if (controller.signal.aborted) return;
      const play = visible && !document.hidden && !behindModal(node!) && (detail || hover || focus || burst || arrival) &&
        (playing.has(node!) || playing.size < 2);
      if (play) playing.add(node!);
      else playing.delete(node!);
      setActive(Boolean(play));
    }
    const stop = () => {
      burst?.cancel();
      burst = undefined;
      arrival = undefined;
      hover = focus = false;
      sync();
    };
    // A row may mount before the observer reports visibility. Share the actual
    // highlight lifetime across effect reattachment, without restarting playback.
    const spawned = () => {
      const fade = target.querySelector('.blast-energy[data-cue="spawn"]')?.getAnimations()[0];
      if (!fade) return;
      arrival = fade;
      const settled = () => { if (arrival === fade) { arrival = undefined; sync(); } };
      void fade.finished.then(settled, settled);
      sync();
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      if (visible) { spawned(); sync(); }
      else stop();
    });
    observer.observe(node);
    const start = () => {
      if (document.hidden || !node.animate) return;
      burst?.cancel();
      // Touch never consumes the tap or waits for navigation.
      burst = node.animate([], MOTION.highlight);
      burst.onfinish = () => { burst = undefined; sync(); };
      sync();
    };
    const enter = (event: PointerEvent) => {
      if (event.pointerType === "mouse") { hover = true; sync(); }
    };
    const touch = (event: PointerEvent) => { if (event.pointerType === "touch") start(); };
    const leave = () => { hover = false; sync(); };
    const focused = (event: FocusEvent) => { focus = event.target instanceof Element && event.target.matches(":focus-visible"); sync(); };
    const blurred = () => { focus = false; sync(); };
    const visibility = () => { if (document.hidden || behindModal(node)) stop(); else sync(); };
    const options = { signal: controller.signal };
    document.addEventListener("visibilitychange", visibility, options);
    document.addEventListener(modalFocusChange, visibility, options);
    target.addEventListener("pointerenter", enter, options);
    target.addEventListener("pointerleave", leave, options);
    target.addEventListener("pointerdown", touch, options);
    target.addEventListener("pointercancel", stop, options);
    target.addEventListener("focusin", focused, options);
    target.addEventListener("focusout", blurred, options);
    target.addEventListener("blast-spawn", spawned, options);
    return () => {
      arrival = undefined;
      controller.abort();
      observer.disconnect();
      burst?.cancel();
      playing.delete(node);
    };
  }, [detail, allowed, src]);
  const play = active && allowed;
  // eslint-disable-next-line @next/next/no-img-element
  return <img {...props} alt="" ref={node => {
    image.current = node;
    if (node?.complete && node.naturalWidth) node.dataset.ready = "";
  }} src={play ? loop : src} onError={play ? () => setBroken(true) : props.onError} />;
}
