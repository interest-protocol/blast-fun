import type { KitExample } from "../../kit/catalog/example.ts";
import { NOVA_COIN, PIP_COIN } from "../../example-coins.ts";
import { VaultRewards } from "./VaultRewards.tsx";

const sale = {
  symbol: "NOVA", sale_decimals: 9, quote_symbol: "PIP", quote_decimals: 6,
  sale_token: NOVA_COIN,
  quote_type: PIP_COIN,
};
const vault = { creator: 0n, holders: 10000n, ownerMeme: 500n, ownerQuote: 15969n, rewardsMeme: 134056336922934n, rewardsQuote: 3530000n };

const examples: KitExample[] = [
  { id: "coin-holder-rewards", title: "Holder rewards", frame: "both", render: () => <VaultRewards sale={sale} vault={vault} /> },
  { id: "coin-holder-rewards-quote", title: "Holder rewards in one token", frame: "both", render: () => <VaultRewards sale={sale} vault={{ ...vault, ownerMeme: 0n, ownerQuote: 0n, rewardsMeme: 0n }} /> },
  { id: "coin-shared-rewards", title: "Creator and holders", frame: "both", render: () => <VaultRewards sale={sale} vault={{ ...vault, creator: 5000n, holders: 5000n }} /> },
  { id: "coin-creator-rewards", title: "Creator only", frame: "both", render: () => <VaultRewards sale={sale} vault={{ ...vault, holders: 0n, rewardsMeme: 0n, rewardsQuote: 0n, creator: 10000n }} /> },
];
export default examples;
