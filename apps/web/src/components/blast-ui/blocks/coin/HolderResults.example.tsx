import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { HolderResultsExample } from "./HolderResults.example.client.tsx";
import { holder } from "./HoldersTape.example.tsx";

const page = { holders: [holder], as_of: { checkpoint: 1, timestamp_ms: 0, lag_ms: 0 } };

const examples: KitExample[] = [
  { id: "coin-holders-wallets", title: "Individual wallets and grouped accounts", frame: "both", render: () => <HolderResultsExample dev={{ address: holder.actor.address, symbol: "AUG", balance: 1000n, decimals: 0, share: 500 }} wallets spans data={page} isPending={false} isError={false} /> },
  { id: "coin-holders-dev-launcher", title: "The launcher passed the creator fees to another wallet", frame: "both", render: () => <HolderResultsExample dev={{ address: "0x" + "d".repeat(64), symbol: "AUG", balance: 16_300_000n, decimals: 0, share: 163 }} launcher={{ address: "0x" + "b".repeat(64), symbol: "AUG", balance: 10_200_000n, decimals: 0, share: 102 }} wallets spans data={{ ...page, holders: [{ ...holder, balance: "50000000" }] }} isPending={false} isError={false} /> },
  { id: "coin-holders-dev-unread", title: "The dev's line before its balance is read", frame: "both", render: () => <HolderResultsExample dev={{ address: holder.actor.address, symbol: "AUG", balance: null, waiting: true }} data={undefined} isPending isError={false} /> },
  { id: "coin-holders-dev-unknown", title: "The dev's balance could not be read", frame: "both", render: () => <HolderResultsExample dev={{ address: holder.actor.address, symbol: "AUG", balance: null }} data={page} isPending={false} isError={false} /> },
  { id: "coin-holders-dev-sold", title: "The dev holds none", frame: "both", render: () => <HolderResultsExample dev={{ address: "0x" + "d".repeat(64), symbol: "AUG", balance: BigInt(0), decimals: 0, share: 0 }} data={page} isPending={false} isError={false} /> },
  { id: "coin-holders-dev-long", title: "A long ticker beside the dev's balance", frame: "both", render: () => <HolderResultsExample dev={{ address: holder.actor.address, symbol: "THE_LONGEST_TICKER_A_COIN_CAN_HAVE", balance: BigInt(1_000), decimals: 0, share: 500 }} data={page} isPending={false} isError={false} /> },
  { id: "coin-holders-none", title: "A coin that nobody holds yet", frame: "both", render: () => <HolderResultsExample launched dev={{ address: holder.actor.address, symbol: "AUG", balance: null }} data={{ ...page, holders: [] }} isPending={false} isError={false} /> },
  { id: "coin-holders-changed", title: "Wallet balances moved between pages", frame: "both", render: () => <HolderResultsExample wallets data={page} isPending={false} isError={false} changed canRetry /> },
  { id: "coin-holders-more-pending", title: "Loading another page", frame: "both", render: () => <HolderResultsExample data={page} isPending={false} isError={false} loadingMore /> },
  { id: "coin-holders-more-retry", title: "Retry the next page", frame: "both", render: () => <HolderResultsExample data={page} isPending={false} isError moreFailed canRetry /> },
  { id: "coin-holders-limited", title: "End of the available ranking", frame: "both", render: () => <HolderResultsExample data={page} isPending={false} isError={false} rankLimit={100} /> },
  { id: "coin-holders-recovery", title: "Waiting for the next read", frame: "both", render: () => <HolderResultsExample data={undefined} isPending={false} isError /> },
];

export default examples;
