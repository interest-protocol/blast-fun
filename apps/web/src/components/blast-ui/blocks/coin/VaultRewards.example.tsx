import type { KitExample } from "../../kit/catalog/example.ts";
import { VaultRewards } from "./VaultRewards.tsx";

const sale = { symbol: "NOGAS", sale_decimals: 9, quote_symbol: "USDSUI", quote_decimals: 6 };
const vault = { creator: 0n, holders: 10000n, ownerMeme: 500n, ownerQuote: 15969n, rewardsMeme: 114056336922934n, rewardsQuote: 1344798n };

const examples: KitExample[] = [
  { id: "coin-holder-rewards", title: "Holder rewards", frame: "both", render: () => <VaultRewards sale={sale} vault={vault} /> },
  { id: "coin-shared-rewards", title: "Creator and holders", frame: "both", render: () => <VaultRewards sale={sale} vault={{ ...vault, creator: 5000n, holders: 5000n }} /> },
];
export default examples;
