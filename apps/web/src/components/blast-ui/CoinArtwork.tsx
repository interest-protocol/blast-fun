"use client";

import { coinArtworkIdentity } from "./coin-artwork-identity";
import { coinBrand } from "./coin-brand";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { IdentityGradient } from "./IdentityGradient";
import { coinLogoUrl, useCoinImages } from "./coin-images";

/** One image policy and deterministic fallback across every coin surface. */
export function CoinArtwork({ coinType, fallbackId, network = "mainnet", src, size = 34 }: Readonly<{
  coinType?: string; fallbackId: string; network?: string; src: string | null; size?: number;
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
  const canonical = network === "mainnet" ? coreCoin(coinType ?? fallbackId) : undefined;
  const url = coinLogoUrl(src, canonical?.logoUrl, images.failed);
  if (url) return (
    // Public metadata can use any HTTPS host; image dimensions are reserved by the mark.
    // The image stays transparent until it has decoded (`data-coin-img` in blast-ui.css): a failure the
    // browser reports late, or not at all, leaves an empty mark instead of the broken-image glyph.
    // eslint-disable-next-line @next/next/no-img-element
    <img alt="" data-coin-img="" decoding="async" height={size} key={url} width={size} src={url} referrerPolicy="no-referrer"
      onError={() => images.fail(url)} onLoad={event => { event.currentTarget.dataset.ready = ""; }} ref={image => { if (image?.complete) imageSettled(image, url, images.fail); }} />
  );
  if (identity === coinArtworkIdentity(CREATE_TEST_SUI_QUOTE_TYPE, "", "mainnet"))
    return <span data-coin-monogram="">T</span>;
  return <svg aria-hidden="true" data-generated="" height={size} width={size} viewBox="0 0 1 1"><IdentityGradient identity={identity} /></svg>;
}

/** An image that finished before React attached its handlers: shown when it decoded to pixels, else a failure. */
function imageSettled(image: HTMLImageElement, url: string, fail: (url: string) => void): void {
  if (image.naturalWidth > 0) image.dataset.ready = "";
  else fail(url);
}
