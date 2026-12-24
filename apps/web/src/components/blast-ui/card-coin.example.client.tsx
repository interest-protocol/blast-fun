"use client";
import { CardCoin, useCardLogo } from "./card-coin.tsx";

export function Logo({ coinType, iconUrl }: Readonly<{ coinType: string; iconUrl: string | null }>) {
  const logo = useCardLogo(coinType, iconUrl);
  return <svg width="96" height="96" viewBox="0 0 96 96" role="img" aria-label="Card coin logo"><CardCoin logo={logo} type={coinType} symbol="NOVA" x={8} y={8} /></svg>;
}
