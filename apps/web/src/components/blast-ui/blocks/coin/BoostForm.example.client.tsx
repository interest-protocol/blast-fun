"use client";

import type { ComponentProps } from "react";
import { BoostForm } from "./BoostForm.tsx";

const COIN = { key: "0x5d3f7a::x69::X69", symbol: "X69", iconUrl: null };

export function BoostFormExample(props: Partial<Pick<ComponentProps<typeof BoostForm>, "until" | "bought" | "digest" | "signedIn" | "step" | "unconfirmed" | "closed" | "error" | "onDone">>) {
  return <BoostForm coin={COIN} price="25 SUI" hours={24} places="#2 to #5" until={null} bought={null} digest={null} signedIn step="" unconfirmed={false} closed="" error="" onPay={() => undefined} onDone={() => undefined} {...props} />;
}
