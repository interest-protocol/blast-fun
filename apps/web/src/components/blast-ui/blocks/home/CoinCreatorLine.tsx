"use client";

import { uiSlots } from "#web/components/blast-ui/control-classes.ts";
import clsx from "clsx";
import { useState } from "react";

import { avatarSource } from "../../avatar-source.ts";
import { settledImage } from "../../coin-images.ts";
import { CopyAddress } from "../../CopyAddress.tsx";
import { CoinsIcon } from "../../Icons.tsx";
import { FigurePlaceholder } from "../../kit/Figures.tsx";
import type { CoinCreator } from "./coin-stats.ts";
import styles from "./CoinCreatorLine.module.css";

/** The four creator tints the board gives the byline's ball (`gc-av`), picked by the creator's name. */
type CreatorTone = "violet" | "cyan" | "gold" | "pink";
const CREATOR_TONES: readonly CreatorTone[] = ["violet", "cyan", "gold", "pink"];

function creatorTone(name: string): CreatorTone {
  let hash = 7;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return CREATOR_TONES[(Math.imul(hash, 2654435761) >>> 0) % CREATOR_TONES.length]!;
}

/** The ball's letter: the name's first ("@shib" gives S), or "0x" for a wallet with no name. */
function creatorInitial(creator: Pick<CoinCreator, "name" | "named">): string {
  if (creator.named === false) return "0x";
  return [...creator.name.replace(/^@/, "")][0]?.toUpperCase() ?? "";
}

/** The creator's ball in the byline: their picture, or their initial on a creator tint. `title`: what pointing at it says. */
export function CreatorBall({ creator, title }: Readonly<{ creator: CoinCreator; title?: string }>) {
  const url = avatarSource(creator.avatar);
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className={clsx("gc-av", styles.ball)} data-tone={creatorTone(creator.name)} title={title}>
      {url && failed !== url ? (
        // A remote picture of any host; a failure falls back to the initial.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" className={styles.picture} decoding="async" loading="lazy" key={url} referrerPolicy="no-referrer" src={url} onError={() => setFailed(url)} ref={(image) => settledImage(image, url, setFailed)} />
      ) : (
        <span>{creatorInitial(creator)}</span>
      )}
    </span>
  );
}

/**
 * Who launched it: the ball and the @handle (or the short wallet). A wallet byline is `CopyAddress`: the glyph and the short wallet are one copy
 * button with shared hover, focus and feedback, and the exact wallet is what is copied. `inline` fits it into a card's line, which may
 * have no room for the launches beside it, so pointing at the ball says them.
 */
export function CreatorLine({ creator, className, inline }: Readonly<{ creator: CoinCreator; className?: string; inline?: boolean }>) {
  const wallet = creator.named === false ? creator.address : undefined;
  return (
    <span className={clsx(styles.line, className)}>
      <CreatorBall creator={creator} title={inline && creator.launches ? creator.say : undefined} />
      {wallet ? <CopyAddress inline={inline} className={clsx(styles.wallet, uiSlots.number)} copyLabel="Copy creator wallet" name={creator.name} value={wallet} />
        : <span aria-hidden="true" className={styles.name}>{creator.madeFor ? `for ${creator.name}` : creator.name}</span>}
      <span className="vh">{creator.say ?? `by ${creator.name}`}</span>
    </span>
  );
}

/** The creator's earlier launches with the coins: "4 launches". Pointing at them adds how many graduated, and the creator line speaks both. */
export function CreatorLaunches({ creator, className }: Readonly<{ creator: CoinCreator; className?: string }>) {
  if (!creator.launches) return null;
  return <span aria-hidden="true" className={clsx(styles.fact, className)} title={creator.launches}><CoinsIcon size={12} strokeWidth={2.2} />{creator.launches.split(" · ")[0]}</span>;
}

/** The creator line's same-size stand-in while the read that carries it is on the way. */
export function CreatorPlaceholder({ className }: Readonly<{ className?: string }>) {
  return <span aria-hidden="true" className={clsx(styles.line, className)}><span className={clsx("gc-av", styles.ball, styles.pending)} /><FigurePlaceholder /></span>;
}
