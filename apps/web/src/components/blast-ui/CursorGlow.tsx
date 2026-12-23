"use client";

import { useEffect, useRef } from "react";

import { blastUiRoot, useHasMouse, useReducedMotion } from "../ui-libraries/browser-prefs.ts";
import styles from "./CursorGlow.module.css";
import { tintCursors } from "./cursor-tint.ts";

/** The mouse in the theme's colour: its pictures, and a soft light that trails it (Jose, 2026-12-23). */
export function CursorGlow() {
  const hasMouse = useHasMouse();
  const still = useReducedMotion();
  useEffect(() => {
    const root = blastUiRoot();
    if (!root || !hasMouse) return;
    tintCursors(root);
    const theme = new MutationObserver(() => tintCursors(root));
    theme.observe(root, { attributeFilter: ["data-applied-palette"] });
    return () => theme.disconnect();
  }, [hasMouse]);
  return hasMouse && !still ? <Glow /> : null;
}

function Glow() {
  const glow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const light = glow.current!;
    const watching = new AbortController();
    const { signal } = watching;
    function follow({ pointerType, clientX, clientY }: PointerEvent) {
      if (pointerType !== "mouse") return;
      // It lights up where the mouse is, and trails it from there.
      if (!light.hasAttribute("data-on")) {
        light.style.transitionProperty = "opacity";
        light.setAttribute("data-on", "");
      } else if (light.style.transitionProperty) {
        light.style.transitionProperty = "";
      }
      light.style.transform = `translate(${clientX}px, ${clientY}px)`;
    }
    function goOut() {
      light.removeAttribute("data-on");
    }
    window.addEventListener("pointermove", follow, { passive: true, signal });
    document.documentElement.addEventListener("pointerleave", goOut, { signal });
    // Another tab or window can take over while the mouse stays where it is.
    window.addEventListener("blur", goOut, { signal });
    document.addEventListener("visibilitychange", goOut, { signal });
    return () => watching.abort();
  }, []);
  return <div aria-hidden="true" className={styles.glow} data-cursor-glow="" ref={glow} />;
}
