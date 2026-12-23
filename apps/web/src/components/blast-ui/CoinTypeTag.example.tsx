import { CORE_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { CoinTypeTag } from "./CoinTypeTag.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const coinType = CORE_COINS.find(coin => coin.symbol === "ONE")?.coinType;
if (!coinType) throw new Error("Missing ONE address example coin");

const examples: KitExample[] = [
  {
    id: "coin-type-tag",
    title: "Copy a coin address",
    frame: "both",
    height: 140,
    render: () => <div><p><CoinTypeTag inline coinType={coinType} /></p><CoinTypeTag coinType={coinType} /></div>,
  },
];

export default examples;
