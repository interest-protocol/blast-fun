"use client";
import { CardCoin, useCardLogo } from "./card-coin.tsx";

export const TYPE = "0x6e1f9a6b2c1d4e5f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f::nova::NOVA";

export function Logo({ coinType, iconUrl }: Readonly<{ coinType: string; iconUrl: string | null }>) {
  const logo = useCardLogo(coinType, iconUrl);
  return <svg width="96" height="96" viewBox="0 0 96 96" role="img" aria-label="Card coin logo"><CardCoin logo={logo} type={coinType} symbol="NOVA" x={8} y={8} /></svg>;
}
