"use client";

import { behindModal, modalFocusChange } from "#web/components/ui-libraries/modal-focus.ts";
import { useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentPropsWithRef } from "react";
import { useMotionMode } from "../ui-libraries/motion-mode.ts";
import { useReducedMotion } from "../ui-libraries/browser-prefs.ts";
import { loopUrl } from "./coin-media-url.ts";

const playingDetails = new Set<HTMLImageElement>();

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
    if (!node || !allowed || typeof IntersectionObserver === "undefined") return;
    // Home also has Trending cards without a launch lane.
    if (!detail && !node.closest("[data-desktop-home], [data-phone-home], [data-list-row][data-list-lane]")) return;
    if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
    let visible = false;
    const sync = () => {
      const play = visible && !document.hidden && !behindModal(node) &&
        (!detail || playingDetails.has(node) || playingDetails.size < 2);
      if (detail && play) playingDetails.add(node);
      else playingDetails.delete(node);
      setActive(play);
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      sync();
    });
    observer.observe(node);
    document.addEventListener("visibilitychange", sync);
    document.addEventListener(modalFocusChange, sync);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
      document.removeEventListener(modalFocusChange, sync);
      playingDetails.delete(node);
    };
  }, [detail, allowed, src]);
  const play = active && allowed;
  // eslint-disable-next-line @next/next/no-img-element
  return <img {...props} alt="" ref={node => {
    image.current = node;
    if (node?.complete && node.naturalWidth) node.dataset.ready = "";
  }} src={play ? loop : src} onError={play ? () => setBroken(true) : props.onError} />;
}
