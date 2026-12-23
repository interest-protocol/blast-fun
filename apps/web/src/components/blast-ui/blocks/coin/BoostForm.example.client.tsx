"use client";

import type { ComponentProps } from "react";
import { BoostForm } from "./BoostForm.tsx";
import { SUI_PRICE } from "./CoinPrice.example.tsx";

const COIN = { key: "0x5d3f7a::x69::X69", symbol: "X69", iconUrl: null };

export function BoostFormExample(props: Partial<Pick<ComponentProps<typeof BoostForm>, "until" | "bought" | "digest" | "signedIn" | "step" | "press" | "block" | "note" | "error" | "onDone">>) {
  return <BoostForm coin={COIN} price={SUI_PRICE} hours={24} places="#2 to #5" until={null} bought={null} digest={null} signedIn step="" press="pay" block={null} note="" error="" onPay={() => undefined} onDone={() => undefined} {...props} />;
}
