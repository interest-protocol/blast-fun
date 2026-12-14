import type { HomeHoldersPage } from "@blast/core/web/contracts/coin-market.ts";
import { HoldersSkeleton } from "./HoldersSkeleton.tsx";
import type { MarketCapSupply } from "./holders-tape.ts";
import { HoldersTape } from "./HoldersTape.tsx";

export function HolderResults({ data, supply, suiNames, isPending, isError }: Readonly<{
  data: Pick<HomeHoldersPage, "holders" | "as_of"> | undefined;
  suiNames?: ReadonlyMap<string, string>;
  isPending: boolean;
  isError: boolean;
  supply?: MarketCapSupply | null;
}>) {
  if (isPending) return <HoldersSkeleton />;
  // Only a first-read failure replaces the table. Preserve a previous snapshot across retries.
  if (!data) return <HoldersTape holders={[]} nowMs={0} emptyNote="Holders could not load. They will appear on the next read." />;
  return <>
    {isError && <p role="status">Holders delayed. Showing the last update.</p>}
    <HoldersTape holders={data.holders} suiNames={suiNames} supply={supply} nowMs={data.as_of.timestamp_ms} stale={isError}
    emptyNote="No holders reported." />
  </>;
}
