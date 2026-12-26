"use client";

import { useState } from "react";
import { CopyIcon, DownloadIcon, ShareIcon } from "../../Icons.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { copiesImages, copyImage, download, shareOrCopy, sharePayload, type ShareTarget } from "./card-sharing.ts";
import type { MadeCard } from "./use-card-file.ts";
import styles from "./CoinShareCard.module.css";

/** Share, Copy image and Download for the PNG as drawn, with what happened said under them. */
export function CardActions({ made, target, name }: Readonly<{ made: MadeCard | null; target: ShareTarget | null; name: string }>) {
  const [feedback, setFeedback] = useState("");
  const preparing = target !== null && !made;
  const failed = made !== null && !made.file;
  const shares = target !== null && sharePayload(made, target) !== null;
  const waits = { loading: preparing, loadingLabel: "Preparing the card image" } as const;
  return <>
    <div className={styles.actions}>
      <KitButton variant="primary" size="lg" icon={<ShareIcon />} disabled={preparing} {...waits}
        onClick={() => { if (target) void shareOrCopy(made, target).then(setFeedback); }}>{preparing || shares ? "Share" : "Copy link"}</KitButton>
      {copiesImages() ? <KitButton size="lg" icon={<CopyIcon />} disabled={!made?.file} {...waits}
        onClick={() => void copyImage(made).then(setFeedback)}>Copy image</KitButton> : null}
      <KitButton size="lg" icon={<DownloadIcon />} disabled={!made?.url} {...waits}
        onClick={() => setFeedback(download(made, name))}>Download</KitButton>
    </div>
    <div className={styles.feedback} role="status">{[failed ? "The image could not be drawn. Close and try again." : "", feedback].filter(Boolean).join(" ")}</div>
  </>;
}
