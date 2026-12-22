"use client";

import type { ComponentProps } from "react";
import { BoostForm } from "./BoostForm.tsx";

const COIN = { key: "0x5d3f7a::x69::X69", symbol: "X69", iconUrl: null };

export function BoostFormExample(props: Partial<Pick<ComponentProps<typeof BoostForm>, "place" | "until" | "bought" | "signedIn" | "step" | "error" | "onDone">>) {
  return <BoostForm coin={COIN} price="25 SUI" hours={24} place={2} until={null} bought={null} signedIn step="" error="" onPay={() => undefined} onDone={() => undefined} {...props} />;
}
