import type { KitExample } from "../../kit/catalog/example.ts";
import { VaultRewards } from "./VaultRewards.tsx";

const sale = {
  symbol: "NOGAS", sale_decimals: 9, quote_symbol: "USDSUI", quote_decimals: 6,
  sale_token: "0xeb9dce118d582bb2ed3e5cb7da316ed0afc6365a5eeb0e20184fb32d3f533944::nogas::NOGAS",
  quote_type: "0x44f838219cf67b058f3b37907b655f226153c18e33dfcd0da559a844fea9b1c1::usdsui::USDSUI",
};
const vault = { creator: 0n, holders: 10000n, ownerMeme: 500n, ownerQuote: 15969n, rewardsMeme: 134056336922934n, rewardsQuote: 3530000n };

const examples: KitExample[] = [
  { id: "coin-holder-rewards", title: "Holder rewards", frame: "both", render: () => <VaultRewards sale={sale} vault={vault} /> },
  { id: "coin-holder-rewards-quote", title: "Holder rewards in one token", frame: "both", render: () => <VaultRewards sale={sale} vault={{ ...vault, ownerMeme: 0n, ownerQuote: 0n, rewardsMeme: 0n }} /> },
  { id: "coin-shared-rewards", title: "Creator and holders", frame: "both", render: () => <VaultRewards sale={sale} vault={{ ...vault, creator: 5000n, holders: 5000n }} /> },
  { id: "coin-creator-rewards", title: "Creator only", frame: "both", render: () => <VaultRewards sale={sale} vault={{ ...vault, holders: 0n, rewardsMeme: 0n, rewardsQuote: 0n, creator: 10000n }} /> },
];
export default examples;
