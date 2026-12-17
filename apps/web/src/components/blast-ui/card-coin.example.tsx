"use client";
import { CardCoin, useCardLogo } from "./card-coin.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const TYPE = "0x6e1f9a6b2c1d4e5f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f::nova::NOVA";

function Logo({ coinType, iconUrl }: Readonly<{ coinType: string; iconUrl: string | null }>) {
  const logo = useCardLogo(coinType, iconUrl);
  return <svg width="96" height="96" viewBox="0 0 96 96" role="img" aria-label="Card coin logo"><CardCoin logo={logo} type={coinType} symbol="NOVA" x={8} y={8} /></svg>;
}

const examples: KitExample[] = [
  { id: "card-coin-initial", title: "Coin with no logo", frame: "both", render: () => <Logo coinType={TYPE} iconUrl={null} /> },
  { id: "card-coin-sui", title: "Brand coin", frame: "both", render: () => <Logo coinType="0x2::sui::SUI" iconUrl={null} /> },
];
export default examples;
