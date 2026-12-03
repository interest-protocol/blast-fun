"use client";

import { coinLogoUrl, useCoinImages } from "../coin-images.ts";
import styles from "./Tile.module.css";

/** The board's four letter tints, in its order: violet, cyan, warn (amber), neutral. */
export type TileTone = "violet" | "cyan" | "warn" | "neutral";
const TONES: readonly TileTone[] = ["violet", "cyan", "warn", "neutral"];

/** `xs` 24, `sm` 32, `default` 40, `lg` 48, `xl` 56 px. */
export type TileSize = "xs" | "sm" | "default" | "lg" | "xl";

/**
 * A coin's tint, the board's way for a coin it did not hand-pick: the key's 31-hash, mixed once,
 * modulo the four tints. The same key always gets the same tint.
 */
export function tileTone(key: string): TileTone {
  let hash = 7;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return TONES[(Math.imul(hash, 2654435761) >>> 0) % 4]!;
}

/**
 * The desktop board's generated art for a coin with no logo: the key's hue (its 2654435761-hash
 * from 17, one UTF-16 unit at a time, modulo 360) on the board's gradient. Spread it on any
 * element drawn as that art (a tile, a grid card's picture, a post's art).
 */
export function tileFace(key: string) {
  let hash = 17;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 2654435761) >>> 0;
  return { className: styles.face, "data-face": hash % 360 };
}

export type TileProps = Readonly<{
  /** The ticker; its first character is the letter when there is no image. */
  symbol: string;
  /** The coin's own logo, when it has one. */
  src?: string | null;
  /** The canonical logo for a known coin, tried after `src`. */
  canonical?: string;
  /** Picks the tint; defaults to the symbol. Pass the coin type so two coins with one ticker can differ. */
  toneKey?: string;
  /** A fixed tint, overriding `toneKey`. */
  tone?: TileTone;
  /** Draws the generated art (`tileFace` of `toneKey` or the symbol) under the letter instead of a tint. */
  face?: boolean;
  size?: TileSize;
  /** Cuts a ring of the surface colour around the tile, for a tile laid over another. */
  cut?: boolean;
  /** Extra board classes for the tile's context (e.g. `tk-c`). */
  className?: string;
  /** Hides the tile from assistive tech when its row already names the coin. */
  decorative?: boolean;
}>;

/**
 * The board's coin tile (`k-tile`): a rounded square holding the coin's logo, filling the
 * square, or else the ticker's first letter on one of four tints. The logo goes through the
 * site's image policy (`coinLogoUrl`), stays transparent until it decodes and falls back to the
 * letter after a failure.
 */
export function Tile({ symbol, src, canonical, toneKey, tone, face, size = "default", cut, className, decorative }: TileProps) {
  const images = useCoinImages();
  const url = coinLogoUrl(src, canonical, images.failed);
  const art = face ? tileFace(toneKey ?? symbol) : null;
  const classes = ["k-tile", size === "default" ? "" : size, cut ? "cut" : "", className ?? "", styles.tile, art?.className ?? ""].filter(Boolean).join(" ");
  return (
    <span aria-hidden={decorative || undefined} className={classes} data-face={art?.["data-face"]} data-tone={art ? undefined : (tone ?? tileTone(toneKey ?? symbol))}>
      {url ? (
        // Public metadata can use any HTTPS host; the tile reserves the size.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" data-coin-img="" decoding="async" key={url} referrerPolicy="no-referrer" src={url}
          onError={() => images.fail(url)} onLoad={(event) => { event.currentTarget.dataset.ready = ""; }}
          ref={(image) => { if (image?.complete) settled(image, url, images.fail); }} />
      ) : (
        // The board wraps each interpolated text in a span; keeping it keeps the letter's box identical.
        <span>{[...symbol][0] ?? ""}</span>
      )}
    </span>
  );
}

/** An image that finished before React attached its handlers: shown when it decoded to pixels, else a failure. */
function settled(image: HTMLImageElement, url: string, fail: (url: string) => void): void {
  if (image.naturalWidth > 0) image.dataset.ready = "";
  else fail(url);
}

/** The ring's tier, the board's cut points: 1 under 25%, 2 under 70%, 3 under 90% (pink pulse), else 4 (gold). */
export function ringTier(progress: number): "1" | "2" | "3" | "4" {
  return progress < 25 ? "1" : progress < 70 ? "2" : progress < 90 ? "3" : "4";
}

/** The fill as people read it: tenths first, then down, never 100 before graduation. */
export function bondingPercent(progress: number): number {
  return Math.min(99, Math.floor(Math.round(progress * 10) / 10));
}

/**
 * The ring colour's glue for any element that reads `--ring` (the ring, a label beside it):
 * grey at empty, saturating to punch pink at 90%.
 */
export function ringColor(progress: number) {
  return { className: styles.ring, "data-ring": Math.round(Math.min(Math.max(progress, 0) / 90, 1) * 100) };
}

/**
 * Where the ring sits: `line` is a compact list row (32 px tile, unlabelled ring, the whole
 * piece hidden from assistive tech); `rich` is the phone's rich row (40 px tile, 48 px ring
 * labelled with the fill); `desktop` is the desktop rich row (40 px tile, rounder 48 px ring,
 * the generated art under the letter unless `face={false}`).
 */
export type TileRingForm = "line" | "rich" | "desktop";

const RING: Readonly<Record<TileRingForm, { wrap: string; box: number; d: string }>> = {
  line: { wrap: "lr-ring", box: 40, d: "M20 1H26A13 13 0 0 1 39 14V26A13 13 0 0 1 26 39H14A13 13 0 0 1 1 26V14A13 13 0 0 1 14 1Z" },
  rich: { wrap: "lr-r40", box: 48, d: "M24 1H33A14 14 0 0 1 47 15V33A14 14 0 0 1 33 47H15A14 14 0 0 1 1 33V15A14 14 0 0 1 15 1Z" },
  desktop: { wrap: "lr2-ic", box: 48, d: "M24 1H32A15 15 0 0 1 47 16V32A15 15 0 0 1 32 47H16A15 15 0 0 1 1 32V16A15 15 0 0 1 16 1Z" },
};

export type TileRingProps = Omit<TileProps, "size" | "cut" | "decorative"> & Readonly<{
  form: TileRingForm;
  /**
   * The bonding curve's fill, 0 to 100; `"graduated"` draws the closed dim ring of a coin
   * that left its curve; `null` draws no ring (a coin that never had a curve).
   */
  progress: number | "graduated" | null;
}>;

/**
 * A coin tile inside its bonding ring (`lr-ring`, `lr-r40`, `lr2-ic`), the ring tracing the
 * tile's corners as the curve fills. The tier sets the board's effects: a pink pulse from 70%
 * and gold from 90% (the gold reads `#lr-gold` from `KitDefs`). The ring's colour comes from
 * `ringColor`, so the server renders it without inline style.
 */
export function TileRing({ form, progress, ...tile }: TileRingProps) {
  const ring = RING[form];
  const line = form === "line";
  const view = `0 0 ${ring.box} ${ring.box}`;
  const fill = typeof progress === "number" ? Math.round(Math.min(Math.max(progress, 0), 100) * 10) / 10 : null;
  const label = line ? {} : { role: "img", "aria-label": fill === null ? "Graduated" : `Bonding ${bondingPercent(fill)}%` };
  return (
    <span aria-hidden={line || undefined} className={ring.wrap}>
      <Tile {...tile} decorative={!line} face={tile.face ?? form === "desktop"} size={line ? "sm" : "default"} />
      {fill !== null ? (
        <svg {...label} {...ringColor(fill)} className={`lr-rsvg ${ringColor(fill).className}`} data-t={ringTier(fill)} height={ring.box} viewBox={view} width={ring.box}>
          <path className="tr" d={ring.d} pathLength={100} />
          <path className="fl" d={ring.d} pathLength={100} strokeDasharray={`${fill} 100`} />
        </svg>
      ) : progress === "graduated" ? (
        <svg {...label} className="lr-rsvg grad" height={ring.box} viewBox={view} width={ring.box}>
          <path className="fl" d={ring.d} />
        </svg>
      ) : null}
    </span>
  );
}
