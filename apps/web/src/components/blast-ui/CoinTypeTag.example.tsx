import { listedCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { CoinTypeTag } from "./CoinTypeTag.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  {
    id: "coin-type-tag",
    title: "Copy a coin address",
    frame: "both",
    height: 140,
    render: () => {
      // A coin whose name on chain is another one: its ticker stands beside the address.
      const coinType = listedCoins().find(coin => coin.onChainName)?.coinType;
      return <div><p><CoinTypeTag inline coinType={coinType} /></p><CoinTypeTag coinType={coinType} /></div>;
    },
  },
];

export default examples;
