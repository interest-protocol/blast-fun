"use client";

import clsx from "clsx";
import { useState } from "react";

import { avatarSource } from "../../avatar-source.ts";
import { settledImage } from "../../coin-images.ts";
import { CopyControl } from "../../kit/CopyControl.tsx";
import { FigurePlaceholder } from "../../kit/Figures.tsx";
import type { CoinCreator } from "./coin-stats.ts";
import { StatIcon } from "./StatIcon.tsx";
import styles from "./CoinCreatorLine.module.css";

/** The four creator tints the board gives the byline's ball (`gc-av`), picked by the creator's name. */
export type CreatorTone = "violet" | "cyan" | "gold" | "pink";
const CREATOR_TONES: readonly CreatorTone[] = ["violet", "cyan", "gold", "pink"];

export function creatorTone(name: string): CreatorTone {
  let hash = 7;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return CREATOR_TONES[(Math.imul(hash, 2654435761) >>> 0) % CREATOR_TONES.length]!;
}

/** The ball's letter: the name's first ("@shib" gives S), or "0x" for a wallet with no name. */
export function creatorInitial(creator: Pick<CoinCreator, "name" | "named">): string {
  if (creator.named === false) return "0x";
  return [...creator.name.replace(/^@/, "")][0]?.toUpperCase() ?? "";
}

/** The creator's ball in the byline: their picture, or their initial on a creator tint. */
export function CreatorBall({ creator }: Readonly<{ creator: CoinCreator }>) {
  const url = avatarSource(creator.avatar);
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className={`gc-av ${styles.ball}`} data-tone={creatorTone(creator.name)}>
      {url && failed !== url ? (
        // A remote picture of any host; a failure falls back to the initial.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" className={styles.picture} decoding="async" key={url} referrerPolicy="no-referrer" src={url} onError={() => setFailed(url)} ref={(image) => settledImage(image, url, setFailed)} />
      ) : (
        <span>{creatorInitial(creator)}</span>
      )}
    </span>
  );
}

/**
 * Who launched it: the ball, the @handle (or the short wallet with its copy control) and, with
 * `followers`, the follower count in words. The copy control is the kit's `CopyControl`, not
 * `CopyAddress`: Home's boards draw every address copy as this 22 px icon (the coin's own, beside
 * its name, on the same card), so one card keeps one copy control; the shortened wallet beside it
 * is the label, and the exact wallet is what is copied.
 */
export function CreatorLine({ creator, followers = false, className }: Readonly<{ creator: CoinCreator; followers?: boolean; className?: string }>) {
  const wallet = creator.named === false ? creator.address : undefined;
  return (
    <span className={clsx(styles.line, className)}>
      <CreatorBall creator={creator} />
      <span aria-hidden="true" className={clsx(styles.name, wallet && "num")}>{creator.name}</span>
      {wallet ? <CopyControl aria-label={`Copy creator wallet ${creator.name}`} value={wallet} /> : null}
      {followers && creator.followers ? <span aria-hidden="true" className={styles.fact}><StatIcon kind="followers" />{creator.followers}</span> : null}
      <span className="vh">{creator.say ?? `by ${creator.name}`}</span>
    </span>
  );
}

/** The creator's earlier launches in words, with the rocket: "4 launches · 1 graduated". */
export function CreatorLaunches({ creator, className }: Readonly<{ creator: CoinCreator; className?: string }>) {
  if (!creator.launches) return null;
  return <span aria-hidden="true" className={clsx(styles.fact, className)}><StatIcon kind="launches" />{creator.launches}</span>;
}

/** The creator line's same-size stand-in while the read that carries it is on the way. */
export function CreatorPlaceholder({ className }: Readonly<{ className?: string }>) {
  return <span aria-hidden="true" className={clsx(styles.line, className)}><span className={`gc-av ${styles.ball} ${styles.pending}`} /><FigurePlaceholder /></span>;
}
