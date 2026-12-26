"use client";

import { CoinMedia } from "#web/components/blast-ui/CoinMedia.tsx";

import { coinArtworkIdentity, coinHue } from "./coin-artwork-identity";
import { coinBrand } from "./coin-brand";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { CoinFace } from "./CoinFace.tsx";
import { coinLogoUrl, useCoinImages } from "./coin-images";

/** One image policy and deterministic fallback across every coin surface. */
export function CoinArtwork({ coinType, fallbackId, symbol, network = "mainnet", src, pending, detail, lazy, size = 34 }: Readonly<{
  coinType?: string; fallbackId: string; /** Its first letter stands on the generated picture. */ symbol?: string; network?: string; src: string | null; /** Its logo is still being read: nothing is drawn, not the picture of a coin without one. */ pending?: boolean; size?: number; detail?: boolean; lazy?: boolean;
}>) {
  const images = useCoinImages();
  const brand = coinBrand(coinType ?? fallbackId, network);
  if (brand) {
    const inset = brand.shape === "glyph" ? 7 : 0;
    const edge = 48 - inset * 2;
    return <svg aria-hidden="true" data-coin-brand={brand.shape} height={size} viewBox="0 0 48 48" width={size}>
      <image height={edge} href={brand.src} width={edge} x={inset} y={inset} />
    </svg>;
  }
  const identity = coinArtworkIdentity(coinType, fallbackId, network);
  const url = coinLogoUrl(src, coinType ?? fallbackId, images.failed, network);
  if (url) return (
    // Public metadata can use any HTTPS host; image dimensions are reserved by the mark.
    // The image stays transparent until it has decoded (`data-coin-img` in blast-ui.css): a failure the
    // browser reports late, or not at all, leaves an empty mark instead of the broken-image glyph.
    <CoinMedia alt="" detail={detail} data-coin-img="" decoding="async" height={size} key={url} loading={lazy ? "lazy" : undefined} width={size} src={url} referrerPolicy="no-referrer"
      onError={() => images.fail(url)} onLoad={event => { event.currentTarget.dataset.ready = ""; }} ref={image => { if (image?.complete) imageSettled(image, url, images.fail); }} />
  );
  if (pending) return null;
  if (identity === coinArtworkIdentity(CREATE_TEST_SUI_QUOTE_TYPE, "", "mainnet"))
    return <span data-coin-monogram="">T</span>;
  return <svg aria-hidden="true" data-generated="" height={size} width={size} viewBox="0 0 1 1">
    <CoinFace hue={coinHue(coinType, fallbackId, network)} symbol={symbol} />
  </svg>;
}

/** An image that finished before React attached its handlers: shown when it decoded to pixels, else a failure. */
function imageSettled(image: HTMLImageElement, url: string, fail: (url: string) => void): void {
  if (image.naturalWidth > 0) image.dataset.ready = "";
  else fail(url);
}
