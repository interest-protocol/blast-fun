import type { HomeHoldersPage } from "@blast/core/web/contracts/coin-market.ts";
import { HoldersSkeleton } from "./HoldersSkeleton.tsx";
import { HoldersTape } from "./HoldersTape.tsx";

export function HolderResults({ data, isPending, isError }: Readonly<{
  data: Pick<HomeHoldersPage, "holders" | "as_of"> | undefined;
  isPending: boolean;
  isError: boolean;
}>) {
  if (isPending) return <HoldersSkeleton />;
  // Only a first-read failure replaces the table. Preserve a previous snapshot across retries.
  if (!data) return <HoldersTape holders={[]} nowMs={0} emptyNote="Holders could not load. They will appear on the next read." />;
  return <>
    {isError && <p role="status">Holders delayed. Showing the last update.</p>}
    <HoldersTape holders={data.holders} nowMs={data.as_of.timestamp_ms} stale={isError}
    emptyNote="No holders reported." />
  </>;
}
