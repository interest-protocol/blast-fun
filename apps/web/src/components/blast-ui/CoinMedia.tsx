"use client";

import { useLayoutEffect, useRef, useState, type ComponentPropsWithRef } from "react";
import { useMotionMode } from "../ui-libraries/motion-mode.ts";
import { useReducedMotion } from "../ui-libraries/browser-prefs.ts";
import { MOTION } from "./motion-tokens.ts";

const playing = new Set<HTMLImageElement>();

// Public asset origins observed on Blast Home and in the partner API fixture.
// A new store must be added explicitly. Unrecognised origins stay poster-only.
const launchStores = new Set([
  "h4swpwiztxadr5wd.public.blob.vercel-storage.com",
  "p7ns5xeckaua4oov.public.blob.vercel-storage.com",
]);

/** Only launch posters carry this convention. Never probe arbitrary images for a sibling. */
export function loopUrl(url: string) {
  const host = /^https:\/\/([a-z0-9.-]+)\/create-logos\/[a-f0-9]{64}\.poster\.webp$/.exec(url)?.[1];
  const fixture = /^\/dev\/ui\/frame\/coin-art\?asset=[0-9]{64}\.poster\.webp$/.test(url);
  return (host && launchStores.has(host)) || fixture ? url.replace(/\.poster\.webp$/, ".motion.webp") : null;
}

type Props = ComponentPropsWithRef<"img"> & { src: string; detail?: boolean };

export function CoinMedia({ src, detail, ...props }: Props) {
  const loop = loopUrl(src);
  // Most images have no animation. Keep their existing load, fallback and decode paths.
  // eslint-disable-next-line @next/next/no-img-element
  return loop ? <Playable key={src} {...props} src={src} loop={loop} detail={detail} /> : <img {...props} src={src} alt="" />;
}

function Playable({ src, loop, detail, ...props }: Props & { loop: string }) {
  const image = useRef<HTMLImageElement>(null);
  const mode = useMotionMode();
  const reduced = useReducedMotion();
  const [active, setActive] = useState(false);
  const allowed = mode === "Full" && !reduced;
  if (active && !allowed) setActive(false);
  useLayoutEffect(() => {
    const node = image.current;
    const target = detail ? node : node?.closest<HTMLElement>("[data-list-row][data-list-lane]");
    if (!node || !target || reduced || mode !== "Full" || typeof IntersectionObserver === "undefined") return;
    if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
    let visible = false;
    let hover = false;
    let focus = false;
    let burst: Animation | undefined;
    let arrival: Animation | undefined;
    function sync() {
      const play = visible && !document.hidden && (detail || hover || focus || burst || arrival) &&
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
    const visibility = () => { if (document.hidden) stop(); else sync(); };
    const controller = new AbortController();
    const options = { signal: controller.signal };
    document.addEventListener("visibilitychange", visibility, options);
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
  }, [detail, reduced, mode, src]);
  const [broken, setBroken] = useState(false);
  const play = active && !broken && allowed;
  // eslint-disable-next-line @next/next/no-img-element
  return <img {...props} alt="" ref={node => {
    image.current = node;
    if (node?.complete && node.naturalWidth) node.dataset.ready = "";
  }} src={play ? loop : src} onError={play ? () => setBroken(true) : props.onError} />;
}
