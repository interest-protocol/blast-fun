"use client";

import { KitDefs } from "../../../kit/icons-coin.tsx";
import type { PostTrading } from "./post.ts";
import { PostBuy } from "./PostBuy.tsx";
import type { PostFrame } from "./PostParts.tsx";

const noop = () => undefined;

/** The buy at the end of a sample thesis or trade; its press goes nowhere. */
export function PostBuyExample({ busy = false, frame, name = "Augustus" }: Readonly<{ busy?: boolean; frame: PostFrame; name?: string }>) {
  const quickBuy: PostTrading["quickBuy"] = { label: `Quick buy 2 SUI of ${name}`, amount: "2", coin: "SUI", busy };
  return <><KitDefs /><PostBuy frame={frame} name={name} onBuy={noop} quickBuy={quickBuy} /></>;
}
