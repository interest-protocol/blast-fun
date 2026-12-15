import { useEndReached } from "#web/lib/use-end-reached.ts";
import { KitButton } from "../../kit/KitButton.tsx";
import styles from "./bonding-coin.module.css";
import type { HomeHoldersPage } from "@blast/core/web/contracts/coin-market.ts";
import { HoldersSkeleton } from "./HoldersSkeleton.tsx";
import type { MarketCapSupply } from "./holders-tape.ts";
import { HoldersTape } from "./HoldersTape.tsx";

export function HolderResults({ data, supply, suiNames, isPending, isError, observe, next, more, retry, loadingMore }: Readonly<{
  data: (Pick<HomeHoldersPage, "holders" | "as_of"> & { decimals?: number }) | undefined;
  suiNames?: ReadonlyMap<string, string>;
  isPending: boolean;
  isError: boolean;
  observe?: (node: HTMLElement | null) => void;
  next?: number | null;
  more?: () => void;
  retry?: () => void;
  loadingMore?: boolean;
  supply?: MarketCapSupply | null;
}>) {
  const end = useEndReached(more ?? null, next ?? 0, 160, "[data-activity-panel]");
  const recovery = retry && <KitButton variant="text" onClick={retry}>Retry</KitButton>;
  if (isPending) return <HoldersSkeleton />;
  // Only a first-read failure replaces the table. Preserve a previous snapshot across retries.
  if (!data) return <p role="status">Holders could not load. {recovery}</p>;
  return <>
    {isError && <p role="status">Holders delayed. Showing the last update. {recovery}</p>}
    <HoldersTape decimals={data.decimals} observe={observe} holders={data.holders} suiNames={suiNames} supply={supply} nowMs={data.as_of.timestamp_ms} stale={isError}
    emptyNote="No holders reported." />
    {more && <div className={styles.pageMarker} ref={end} aria-hidden="true" />}
    {(more || loadingMore) && <div className={styles.holderMore}>
      <KitButton variant="text" size="lg" onClick={more} loading={!!loadingMore} loadingLabel="Loading holders">Show more</KitButton>
    </div>}
  </>;
}
