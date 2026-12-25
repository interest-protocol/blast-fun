"use client";

import clsx from "clsx";

import { coinInitial } from "../../../coin-artwork-identity.ts";
import { coinLogoUrl, settledImage, useCoinImages } from "../../../coin-images.ts";
import { tileFace } from "../../../kit/Tile.tsx";
import styles from "./PostArt.module.css";

/**
 * The desktop Posts tab's coin art (`hp-art`): the coin's logo filling the rounded square, or the
 * coin's generated picture (`tileFace` of its type) when it has none or the logo fails. `sm` is the 36 px
 * art in the coin well and the 32 px art in the rail; the plain one is a team's 40 px avatar.
 * Always decorative: the card or row beside it names the coin.
 */
export function PostArt({ symbol, toneKey, logo, small }: Readonly<{ symbol: string; toneKey: string; logo: string | null; small?: boolean }>) {
  const images = useCoinImages();
  const url = coinLogoUrl(logo, null, images.failed);
  const face = tileFace(toneKey);
  return (
    <span aria-hidden="true" className={clsx("hp-art", small && "sm", face.className, url ? styles.logo : styles.letter)} data-face={face["data-face"]}>
      {url ? (
        // Public metadata can use any HTTPS host; the square reserves the size.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" data-coin-img="" decoding="async" loading="lazy" key={url} referrerPolicy="no-referrer" src={url} onError={() => images.fail(url)} onLoad={({ currentTarget }) => { currentTarget.dataset.ready = ""; }} ref={(image) => settledImage(image, url, images.fail)} />
      ) : coinInitial(symbol)}
    </span>
  );
}
