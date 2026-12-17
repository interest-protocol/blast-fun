"use client";
import { CoinFacts } from "./CoinFacts.tsx";

export function FailedFacts({ coinType }: Readonly<{ coinType: string }>) {
  return <CoinFacts symbol="TOKEN" decimals={null} coinType={coinType} balance={{ status: "unavailable", retry: () => undefined }} />;
}
