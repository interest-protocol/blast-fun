"use client";

import { CoinMedia } from "#web/components/blast-ui/CoinMedia.tsx";

import { coinArtworkIdentity } from "./coin-artwork-identity";
import { coinBrand } from "./coin-brand";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { artworkColors } from "./artwork-colors.ts";
import { IdentityGradient } from "./IdentityGradient";
import { coinLogoUrl, useCoinImages } from "./coin-images";

/** One image policy and deterministic fallback across every coin surface. */
export function CoinArtwork({ coinType, fallbackId, initial, network = "mainnet", src, detail, lazy, size = 34 }: Readonly<{
  coinType?: string; fallbackId: string; initial?: string; network?: string; src: string | null; size?: number; detail?: boolean; lazy?: boolean;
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
  if (identity === coinArtworkIdentity(CREATE_TEST_SUI_QUOTE_TYPE, "", "mainnet"))
    return <span data-coin-monogram="">T</span>;
  return <svg aria-hidden="true" data-generated="" height={size} width={size} viewBox="0 0 1 1">
    <IdentityGradient identity={identity} />
    {initial && <CoinInitial symbol={initial} />}
  </svg>;
}

/** Shared with exported cards. One glyph keeps long tickers within their mark. */
export function CoinInitial({ symbol }: Readonly<{ symbol: string }>) {
  const letter = Array.from(symbol.trim().replace(/^\$/, "").toUpperCase())[0] ?? "?";
  return <g transform="scale(.01)">
    <rect width="100" height="100" fill={artworkColors.black} opacity=".28" />
    <text x="50" y="69" fontSize="54" fontWeight="750" textAnchor="middle" fill={artworkColors.white}>{letter}</text>
  </g>;
}

/** An image that finished before React attached its handlers: shown when it decoded to pixels, else a failure. */
function imageSettled(image: HTMLImageElement, url: string, fail: (url: string) => void): void {
  if (image.naturalWidth > 0) image.dataset.ready = "";
  else fail(url);
}
