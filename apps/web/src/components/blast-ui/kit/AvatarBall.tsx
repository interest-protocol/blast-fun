"use client";

import { isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { WalletIcon } from "../Icons.tsx";
import { useAvatarImage } from "../use-avatar-image.ts";
import styles from "./AvatarBall.module.css";

/** The five tints of people and wallets, each one easy to tell from the others. A coin's are the tile's. */
export type PersonTone = "buyer-pink" | "buyer-green" | "buyer-cyan" | "buyer-violet" | "buyer-gold";

const PERSON_TONES: readonly PersonTone[] = ["buyer-pink", "buyer-green", "buyer-cyan", "buyer-violet", "buyer-gold"];

/** The one tint of a person, from their callsign, or of a wallet nobody is named for, from its whole address. "@Kai" and "kai" are one person. */
export function personTone(key: string): PersonTone {
  let hash = 7;
  for (const char of key.replace(/^@/, "").toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return PERSON_TONES[(Math.imul(hash, 2654435761) >>> 0) % PERSON_TONES.length]!;
}

/** An address, whole or shortened. */
const ADDRESS_TEXT = /^(0x[0-9a-f]+)(?:…([0-9a-f]+))?$/;

/**
 * The key of a wallet nobody is named for: the name is its address, whole or shortened, and `toneKey`
 * says nobody else. One wallet has one tint everywhere, from its whole address in lower case.
 */
function bareWallet(name: string, toneKey = name): string | null {
  const key = toneKey.toLowerCase();
  const [, head, tail] = ADDRESS_TEXT.exec(name.toLowerCase()) ?? [];
  if (!head) return null;
  if (isSuiAddress(key)) return key === head || (tail && key.startsWith(head) && key.endsWith(tail)) ? key : null;
  return tail && toneKey === name ? key : null;
}

/** `p` 20 (a face in a stack, cut from its surface), `xs` 24, `sm` 32, `default` 40, `xl` 64 px. */
export type AvatarSize = "p" | "xs" | "sm" | "default" | "xl";

export type AvatarBallProps = Readonly<{
  /** The person's name or handle; its first character after "@" is the letter when there is no picture. An address shows the wallet sign. */
  name: string;
  /** Their picture: an `https` URL (an X photo tries its original, then its 400 px size) or an inline raster. */
  src?: string | null;
  /** Only where the key is not at hand (the ticker), and it is still `personTone` of it; `neutral` while nobody is known yet. */
  tone?: PersonTone | "neutral";
  /** Whose tint it is: the callsign, or a wallet's whole address. Pass it whenever `name` is a display name, so one person has one colour everywhere. */
  toneKey?: string;
  size?: AvatarSize;
  /** No one yet (an empty seat): the plain grey ball, no tint. */
  empty?: boolean;
  /**
   * Where it sits, for the board's tweaks there: `ticker` is the desktop live-buy pill (24 px, no
   * shadow), `search` a search result (32 px).
   */
  place?: "ticker" | "search";
  /** Hides the ball from assistive tech when the text beside it already says who. */
  decorative?: boolean;
}>;

const PLACE = { ticker: "tk-av", search: "sr-av" } as const;

/**
 * The board's person ball (`k-av`): their picture filling the circle, or else their initial on a
 * tint, with a soft top light. A picture that fails falls back to the initial. A wallet nobody is
 * named for shows the wallet sign: pass its address as the name, or as `toneKey` beside a short one.
 */
export function AvatarBall({ name, src, tone, toneKey, size = "default", empty, place, decorative }: AvatarBallProps) {
  // Each failure moves to the next candidate; once all failed the initial stays.
  const { image, onFailed: failed } = useAvatarImage(src);
  const wallet = bareWallet(name, toneKey);
  // The ticker knows a wallet by its short name alone, and hands over the tint of its whole address.
  const tint = wallet && (isSuiAddress(wallet) || !tone) ? personTone(wallet) : tone ?? personTone(toneKey ?? name);
  const classes = ["k-av", size === "default" ? "" : size, place ? PLACE[place] : "", empty ? "empty" : "", styles.ball].filter(Boolean).join(" ");
  return (
    <span aria-hidden={decorative || undefined} className={classes} data-tone={empty ? undefined : tint}>
      {image ? (
        // A remote picture of any host; next/image would need every host configured.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" decoding="async" key={image} onError={failed} referrerPolicy="no-referrer" src={image}
          ref={(element) => { if (element?.complete && element.naturalWidth === 0) failed(); }} />
      ) : wallet ? <WalletIcon /> : (
        // The board wraps each interpolated text in a span; keeping it keeps the letter's box identical.
        <span>{[...name.replace(/^@/, "")][0] ?? ""}</span>
      )}
    </span>
  );
}

/** Faces kept in a stack; the words beside it count the rest. */
const STACKED = 3;

/** The people behind a row, before the line that names them: overlapping 20px faces. */
export function AvatarStack({ people }: Readonly<{ people: readonly Readonly<{ name: string; src?: string | null; toneKey?: string }>[] }>) {
  if (!people.length) return null;
  return <span aria-hidden="true" className={styles.stack}>
    {people.slice(0, STACKED).map(({ name, src, toneKey }) => <AvatarBall key={toneKey ?? name} name={name} size="p" src={src} toneKey={toneKey} />)}
  </span>;
}
