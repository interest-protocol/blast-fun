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

/**
 * The fill as people read it: tenths first, then down.
 *
 * 100 means the curve is complete, and only a complete curve may say so. Everything short of it
 * reads at most 99, because rounding is what makes a number lie here: 99.99% rounds to 100 and
 * would tell a trader the raise is over while it is still taking money. A curve that really has
 * filled says 100 and is believed, which is the whole point of refusing it to the others. The
 * coin may still be waiting to migrate — the lane it sits in says that, this number does not.
 */
export function bondingPercent(progress: number): number {
  if (progress >= 100) return 100;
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

/**
 * The hairline of background between the tile's edge and the inner edge of the ring's
 * stroke. The ring has to read as the tile's own outline, so this stays under a pixel:
 * any more and a dark band opens up between the artwork and the ring.
 */
const RING_GAP = 0.75;

/**
 * The rounded-square ring path, traced from the tile it wraps so the two can never drift
 * apart. `tile` and `radius` are the tile's side and corner as kit.css sets them, `box` is
 * the SVG's side there, and `stroke` its width; the path is the stroke's centre line, which
 * sits `RING_GAP + stroke / 2` outside the tile and carries the tile's corner plus the same
 * offset. Drawing starts at top centre and runs clockwise, so a dash fills from 12 o'clock.
 */
export function ringPath(box: number, tile: number, radius: number, stroke: number): string {
  const out = RING_GAP + stroke / 2;
  const side = tile + out * 2;
  const i = (box - side) / 2;
  const r = radius + out;
  const n = (v: number) => String(Math.round(v * 1000) / 1000);
  const [a, b, c] = [i + side / 2, i + side, i + r];
  return `M${n(a)} ${n(i)}H${n(b - r)}A${n(r)} ${n(r)} 0 0 1 ${n(b)} ${n(c)}V${n(b - r)}A${n(r)} ${n(r)} 0 0 1 ${n(b - r)} ${n(b)}H${n(c)}A${n(r)} ${n(r)} 0 0 1 ${n(i)} ${n(b - r)}V${n(c)}A${n(r)} ${n(r)} 0 0 1 ${n(c)} ${n(i)}Z`;
}

/**
 * Each form's geometry, mirroring kit.css: `.lr-ring` holds a 32 px `.k-tile.sm` (radius
 * `--rd-s`) in a 40 px box at stroke 2; `.lr-r40` and `.lr2-ic` hold a 40 px `.k-tile`
 * (radius `--rd-m`) in a 48 px box at stroke 1.5. `ring-geometry.test.ts` holds these to
 * the stylesheet.
 */
const RING: Readonly<Record<TileRingForm, { wrap: string; box: number; d: string }>> = {
  line: { wrap: "lr-ring", box: 40, d: ringPath(40, 32, 6, 2) },
  rich: { wrap: "lr-r40", box: 48, d: ringPath(48, 40, 8, 1.5) },
  desktop: { wrap: "lr2-ic", box: 48, d: ringPath(48, 40, 8, 1.5) },
};

export type TileRingProps = Omit<TileProps, "size" | "cut" | "decorative"> & Readonly<{
  form: TileRingForm;
  /**
   * The bonding curve's fill, 0 to 100; `"graduated"` and `null` both draw no ring, the
   * first for a coin that finished its curve and the second for one that never had one.
   */
  progress: number | "graduated" | null;
}>;

/**
 * A coin tile inside its bonding ring (`lr-ring`, `lr-r40`, `lr2-ic`), the ring tracing the
 * tile's corners as the curve fills. The tier sets the board's effects: a pink pulse from 70%
 * and gold from 90% (the gold reads `#lr-gold` from `KitDefs`). The ring's colour comes from
 * `ringColor`, so the server renders it without inline style.
 *
 * A graduated coin gets no ring at all (Jose, 2026-12-04): the ring reads as progress toward
 * graduation, so on a coin that has already graduated it is always full and says nothing, and
 * the lane it sits in already does. At exactly 0% only the track draws; the fill would be a
 * zero-length dash, which round caps turn into a dot at 12 o'clock that reads as a glitch.
 */
export function TileRing({ form, progress, ...tile }: TileRingProps) {
  const ring = RING[form];
  const line = form === "line";
  const view = `0 0 ${ring.box} ${ring.box}`;
  const fill = typeof progress === "number" ? Math.round(Math.min(Math.max(progress, 0), 100) * 10) / 10 : null;
  const label = line || fill === null ? {} : { role: "img", "aria-label": `Bonding ${bondingPercent(fill)}%` };
  return (
    <span aria-hidden={line || undefined} className={ring.wrap}>
      <Tile {...tile} decorative={!line} face={tile.face ?? form === "desktop"} size={line ? "sm" : "default"} />
      {fill !== null ? (
        <svg {...label} {...ringColor(fill)} className={`lr-rsvg ${ringColor(fill).className}`} data-t={ringTier(fill)} height={ring.box} viewBox={view} width={ring.box}>
          <path className="tr" d={ring.d} pathLength={100} />
          {fill > 0 ? <path className="fl" d={ring.d} pathLength={100} strokeDasharray={`${fill} 100`} /> : null}
        </svg>
      ) : null}
    </span>
  );
}
