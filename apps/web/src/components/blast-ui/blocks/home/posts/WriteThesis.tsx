"use client";

import clsx from "clsx";

import { PencilIcon } from "../../../Icons.tsx";
import { AvatarBall } from "../../../kit/AvatarBall.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import controls from "../../../kit/Toolbar.module.css";
import type { PostFrame } from "./PostParts.tsx";
import styles from "./WriteThesis.module.css";

/** The line over the feed that a thesis starts from. All of it presses the button. */
export function WriteThesis({ face, frame, grid = false, opensAt, onWrite }: Readonly<{
  /** Who writes; null for a visitor. */
  face: Readonly<{ name: string; src: string | null; toneKey: string }> | null;
  frame: PostFrame;
  /** A card of its own, over a grid's cards. */
  grid?: boolean;
  /** When the next thesis opens ("14:05"), while the writer has to wait for it. */
  opensAt: string | null;
  onWrite: () => void;
}>) {
  const phone = frame === "phone";
  return <div className={clsx(styles.line, grid && styles.card)}>
    {face ? <AvatarBall decorative name={face.name} src={face.src} toneKey={face.toneKey} /> : <span aria-hidden="true" className={styles.nobody}><PencilIcon /></span>}
    <span className={styles.ask}>{opensAt ? `Your next thesis opens at ${opensAt}` : phone ? "Share your thesis on a coin" : "What do you believe, and on which coin?"}</span>
    <KitButton aria-label="Post thesis" className={clsx(controls.action, styles.post)} disabled={opensAt !== null} icon={face ? <PencilIcon /> : undefined} onClick={onWrite}>
      {phone ? "Post" : "Post thesis"}
    </KitButton>
  </div>;
}
