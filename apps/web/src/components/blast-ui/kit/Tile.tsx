"use client";

import { CoinMedia } from "#web/components/blast-ui/CoinMedia.tsx";

import clsx from "clsx";
import { coinHue, coinInitial } from "../coin-artwork-identity.ts";
import { coinBrand } from "../coin-brand.ts";
import { coinLogoUrl, settledImage, useCoinImages } from "../coin-images.ts";
import { goldRing } from "./gold-ring.ts";
import { ringPath } from "./ring-geometry.ts";
import styles from "./Tile.module.css";

/** The board's four letter tints, in its order: violet, cyan, warn (amber), neutral. */
export type TileTone = "violet" | "cyan" | "warn" | "neutral";
const TONES: readonly TileTone[] = ["violet", "cyan", "warn", "neutral"];

/** `xs` 24, `sm` 32, `default` 40, `lg` 48, `xl` 56 px. */
export type TileSize = "xs" | "sm" | "default" | "lg" | "xl";

/**
 * The key's tint, the board's way for one it did not hand-pick: its 31-hash, mixed once, modulo
 * the four tints. The same key always gets the same tint.
 */
export function tileTone(key: string): TileTone {
  let hash = 7;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return TONES[(Math.imul(hash, 2654435761) >>> 0) % 4]!;
}

/**
 * The picture of a coin with no logo: its hue (`coinHue` of the coin type) on the board's
 * gradient, the one `CoinFace` draws in an SVG. Spread it on any element drawn as that art (a
 * tile, a grid card's picture, a post's art), with `coinInitial` on it.
 */
export function tileFace(key: string) {
  return { className: styles.face, "data-face": coinHue(key, key) };
}

/** What is under a tile's logo or letter: the coin's generated art, or a tint. */
function tilePaint(key: string, { face, tone, url }: Pick<TileProps, "face" | "tone"> & Readonly<{ url: string | null | undefined }>): Readonly<{ className?: string; "data-face"?: number; "data-tone"?: TileTone }> {
  if (face || (!url && !tone)) return tileFace(key);
  return { "data-tone": tone ?? tileTone(key) };
}

export type TileProps = Readonly<{
  /** The ticker; its first character is the letter when there is no image. */
  symbol: string;
  /** The coin's own logo, when it has one. */
  src?: string | null;
  /** The logo is still being read: the tile stays empty, without the letter of a coin that has none. */
  pending?: boolean;
  /** Picks the colour; defaults to the symbol. Pass the coin type so the coin has one picture everywhere, and so a curated coin draws our own mark. */
  toneKey?: string;
  /** A fixed tint, overriding `toneKey`. */
  tone?: TileTone;
  /** Keeps the generated art behind a logo too, instead of a tint. A coin without a logo always has it. */
  face?: boolean;
  /** Keep loaded market artwork on the surrounding surface. */
  unframed?: boolean;
  /** Defer repeated list artwork outside the browser's loading range. */
  loading?: "eager" | "lazy";
  size?: TileSize;
  /** Cuts a ring of the surface colour around the tile, for a tile laid over another. */
  cut?: boolean;
  /** Extra board classes for the tile's context (e.g. `tk-c`). */
  className?: string;
  /** Hides the tile from assistive tech when its row already names the coin. */
  decorative?: boolean;
}>;

function tileArtwork({ toneKey, src }: Pick<TileProps, "toneKey" | "src">, failed: (url: string) => boolean) {
  const brand = coinBrand(toneKey);
  if (!brand) return { url: coinLogoUrl(src, toneKey, failed), brandShape: undefined };
  const url = coinLogoUrl(brand.src, null, failed);
  return { url, brandShape: url ? brand.shape : undefined };
}

function showTileImage(image: HTMLImageElement, fail: () => void) {
  if (!image.hasAttribute("data-coin-brand")) {
    image.dataset.ready = "";
    return;
  }
  if (image.hasAttribute("data-ready")) return;
  void image.decode().then(() => {
    if (!image.isConnected) return;
    image.dataset.ready = "";
    image.parentElement?.setAttribute("data-brand-ready", "");
  }, () => {
    if (image.isConnected) fail();
  });
}

function settleTileImage(image: HTMLImageElement | null, url: string, fail: (url: string) => void) {
  if (!image?.hasAttribute("data-coin-brand")) {
    settledImage(image, url, fail);
    return;
  }
  if (image.hasAttribute("data-ready")) return;
  image.parentElement?.removeAttribute("data-brand-ready");
  if (image.complete) showTileImage(image, () => fail(url));
}

/**
 * The board's coin tile (`k-tile`): a rounded square holding the coin's logo, filling the
 * square, or else the ticker's first letter on the coin's generated art. The logo goes through the
 * site's image policy (`coinLogoUrl`), leaves the tile quiet and empty until it decodes and falls
 * back to the letter after a failure.
 */
export function Tile({ symbol, src, pending, toneKey, tone, face, unframed, loading, size = "default", cut, className, decorative }: TileProps) {
  const images = useCoinImages();
  const { url, brandShape } = tileArtwork({ toneKey, src }, images.failed);
  const { className: art = "", ...paint } = tilePaint(toneKey ?? symbol, { face, tone, url });
  const classes = ["k-tile", size === "default" ? "" : size, cut ? "cut" : "", className ?? "", styles.tile, art].filter(Boolean).join(" ");
  return (
    <span aria-hidden={decorative || undefined} className={classes} data-brand-shape={brandShape} data-unframed={unframed || undefined} {...paint}>
      {url ? (
        // Public metadata can use any HTTPS host; the tile reserves the size.
        <CoinMedia alt="" data-coin-img="" data-coin-brand={brandShape} decoding="async" loading={loading} key={`${brandShape ?? "artwork"}:${url}`} referrerPolicy="no-referrer" src={url}
          onError={() => images.fail(url)}
          onLoad={({ currentTarget: image }) => showTileImage(image, () => images.fail(url))}
          ref={(image) => settleTileImage(image, url, images.fail)} />
      ) : !pending && (
        // The board wraps each interpolated text in a span; keeping it keeps the letter's box identical.
        <span>{coinInitial(symbol)}</span>
      )}
    </span>
  );
}

/** The ring's tier, the board's cut points: 1 under 25%, 2 under 70%, 3 under 90% (pink), else 4 (gold). */
export function ringTier(progress: number): "1" | "2" | "3" | "4" {
  return progress < 25 ? "1" : progress < 70 ? "2" : progress < 90 ? "3" : "4";
}

/**
 * Round down so a curve below the Bonding threshold never reads 50%.
 *
 * 100 means the curve is complete, and only a complete curve may say so. Everything short of it
 * reads at most 99, because rounding is what makes a number lie here: 99.99% rounds to 100 and
 * would tell a trader the raise is over while it is still taking money. A curve that really has
 * filled says 100 and is believed, which is the whole point of refusing it to the others. The
 * coin may still be waiting to migrate — the lane it sits in says that, this number does not.
 */
export function bondingPercent(progress: number): number {
  if (progress >= 100) return 100;
  return Math.floor(progress);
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
  /** What the fill is, as the ring says it: "Bonding 24%", or "Raised 24%" for a presale. */
  progressWord?: "Bonding" | "Raised";
}>;

/**
 * A coin tile inside its bonding ring (`lr-ring`, `lr-r40`, `lr2-ic`), the ring tracing the
 * tile's corners as the curve fills. The tier sets the board's effects: a pink accent from 70%
 * and gold from 90% (the gold reads `#lr-gold` from `KitDefs`). The ring's colour comes from
 * `ringColor`, so the server renders it without inline style.
 *
 * A graduated coin gets no ring at all (Jose, 2026-12-04): the ring reads as progress toward
 * graduation, so on a coin that has already graduated it is always full and says nothing, and
 * the lane it sits in already does. At exactly 0% only the track draws; the fill would be a
 * zero-length dash, which round caps turn into a dot at 12 o'clock that reads as a glitch.
 */
export function TileRing({ form, progress, progressWord = "Bonding", ...tile }: TileRingProps) {
  const ring = RING[form];
  const line = form === "line";
  const view = `0 0 ${ring.box} ${ring.box}`;
  const fill = typeof progress === "number" ? Math.round(Math.min(Math.max(progress, 0), 100) * 10) / 10 : null;
  const label = line || typeof progress !== "number" ? {} : { role: "img", "aria-label": `${progressWord} ${bondingPercent(Math.max(progress, 0))}%` };
  return (
    <span aria-hidden={line || undefined} className={ring.wrap}>
      <Tile loading="lazy" {...tile} decorative={!line} face={tile.face ?? form === "desktop"} size={line ? "sm" : "default"} unframed={fill === null} />
      {fill !== null ? (
        <svg ref={ringTier(fill) === "4" ? goldRing : undefined} {...label} {...ringColor(fill)} className={clsx("lr-rsvg", ringColor(fill).className)} data-t={ringTier(fill)} height={ring.box} viewBox={view} width={ring.box}>
          <path className="tr" d={ring.d} pathLength={100} />
          {fill > 0 ? <path className="fl" d={ring.d} pathLength={100} strokeDasharray={`${fill} 100`} /> : null}
        </svg>
      ) : null}
    </span>
  );
}
