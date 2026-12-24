"use client";

import { useEffect, useRef } from "react";
import { BlastMenu, BlastMenuItem, BlastMenuTrigger } from "./BlastMenu.tsx";
import { DotsIcon, LinkIcon, PencilIcon } from "./Icons.tsx";
import { IconButton } from "./kit/IconButton.tsx";
import { kitSlots } from "./kit/board-slots.ts";
import styles from "./BlastMenu.example.module.css";

/** The shared menu on its trigger, open as the frame loads. Its rows do nothing. */
export function BlastMenuFrame() {
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (trigger.current?.getAttribute("aria-expanded") !== "true") trigger.current?.click();
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div className={styles.frame}>
      <BlastMenu
        className={styles.menu}
        label="Actions"
        placement={() => ({ side: "bottom", align: "end", sideOffset: 6, avoid: "flip", originX: "calc(100% - 18px)" })}
        surface="kit"
        trigger={<BlastMenuTrigger ref={trigger} render={<IconButton aria-label="Actions" size="lg"><DotsIcon /></IconButton>} />}
      >
        <BlastMenuItem className={kitSlots.menuItem}><LinkIcon />Copy link</BlastMenuItem>
        <BlastMenuItem className={kitSlots.menuItem}><PencilIcon />Edit</BlastMenuItem>
      </BlastMenu>
    </div>
  );
}
