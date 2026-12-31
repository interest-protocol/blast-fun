"use client";
import { useEffect, useId, useState } from "react";
import { CoinFace } from "./CoinFace.tsx";
import { coinHue } from "./coin-artwork-identity.ts";
import { coinBrand } from "./coin-brand.ts";
import { coinLogoUrl, useCoinImages } from "./coin-images.ts";
import { useStartCovered } from "./covered-pictures.ts";
import { prepareCoinIcon } from "./social-card-icon.ts";

/**
 * A share card's coin logo, inlined as a PNG so the dialog preview and the saved file draw the same
 * picture. Nothing is read until the card opens.
 */
export function useCardLogo(coinType: string, iconUrl: string | null | undefined, open = true) {
  const images = useCoinImages();
  const brand = coinBrand(coinType);
  const source = open ? brand?.src ?? coinLogoUrl(iconUrl ?? null, coinType, images.failed) : undefined;
  // A picture covered while the card is open leaves it, and the file is drawn again without it.
  const covered = useStartCovered([source]) === "1";
  const [icon, setIcon] = useState<{ source: string; png?: string }>();
  useEffect(() => {
    if (!source || covered) return;
    let active = true;
    void prepareCoinIcon(source).then(png => {
      if (active) setIcon({ source, png });
    });
    return () => { active = false; };
  }, [source, covered]);
  const ready = !covered && icon?.source === source;
  return { shape: brand?.shape, png: ready ? icon?.png : undefined, pending: !!source && !covered && !ready };
}

export type CardLogo = ReturnType<typeof useCardLogo>;

/** The coin's logo on a share card, or its generated picture when it has none. */
export function CardCoin({ logo, type, symbol, x = 44, y = 130, size = 80 }: Readonly<{
  logo: CardLogo; type: string; symbol: string; x?: number; y?: number; size?: number;
}>) {
  const clip = useId();
  const inset = logo.shape === "glyph" ? Math.round(size * .15) : 0;
  return <g transform={`translate(${x} ${y})`}>
    <defs><clipPath id={clip}><rect width={size} height={size} rx={logo.shape ? size / 2 : Math.round(size * .275)} /></clipPath></defs>
    <g clipPath={`url(#${clip})`}>
      {logo.png ? <image href={logo.png} x={inset} y={inset} width={size - inset * 2} height={size - inset * 2}
        preserveAspectRatio={inset ? "xMidYMid meet" : "xMidYMid slice"} /> :
        <g transform={`scale(${size})`}>
          <CoinFace hue={coinHue(type, type)} symbol={symbol} />
        </g>}
    </g>
  </g>;
}
