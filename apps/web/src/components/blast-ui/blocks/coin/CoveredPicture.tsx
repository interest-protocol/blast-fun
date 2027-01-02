"use client";

import { pictureCovered } from "@blast/core/modules/social/coins/covered-pictures.ts";

import { togglePicture, usePictureCovered } from "../../covered-pictures.ts";
import { EyeIcon, EyeOffIcon } from "../../Icons.tsx";
import { HoverTip } from "../../kit/HoverTip.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import styles from "./CoveredPicture.module.css";

/** Lies over a coin page's picture when it starts blurred: a press shows it on every list too, a second one covers it again. */
export function CoveredPictureButton({ src }: Readonly<{ src: string | null }>) {
  const covered = usePictureCovered(src);
  if (!src || !pictureCovered(src)) return null;
  const say = covered ? "Show picture" : "Blur picture";
  return (
    <HoverTip say={say} hint={covered ? "May show nudity or gore" : undefined}>
      <IconButton aria-label={covered ? "Show picture. It may show nudity or gore" : say} className={styles.button} data-shown={covered ? undefined : ""} onClick={() => togglePicture(src)} tone="overlay">
        {covered ? <EyeIcon size={18} /> : <EyeOffIcon size={18} />}
      </IconButton>
    </HoverTip>
  );
}
