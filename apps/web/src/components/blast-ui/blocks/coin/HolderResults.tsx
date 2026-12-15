import { useEndReached } from "#web/lib/use-end-reached.ts";
import { KitButton } from "../../kit/KitButton.tsx";
import { SpinnerRow } from "../../kit/Spinner.tsx";
import styles from "./bonding-coin.module.css";
import type { HomeHoldersPage } from "@blast/core/web/contracts/coin-market.ts";
import { HoldersSkeleton } from "./HoldersSkeleton.tsx";
import type { MarketCapSupply } from "./holders-tape.ts";
import { HoldersTape } from "./HoldersTape.tsx";

export function HolderResults({ data, supply, suiNames, isPending, isError, observe, next, more, retry, rankLimit, loadingMore, moreFailed }: Readonly<{
  data: (Pick<HomeHoldersPage, "holders" | "as_of"> & { decimals?: number }) | undefined;
  suiNames?: ReadonlyMap<string, string>;
  isPending: boolean;
  isError: boolean;
  observe?: (node: HTMLElement | null) => void;
  next?: number | null;
  more?: () => void;
  retry?: () => void;
  rankLimit?: number;
  loadingMore?: boolean;
  moreFailed?: boolean;
  supply?: MarketCapSupply | null;
}>) {
  const end = useEndReached(more ?? null, next ?? 0, 160, "[data-activity-panel]");
  const recovery = retry && <KitButton variant="text" onClick={retry}>Retry</KitButton>;
  if (isPending) return <HoldersSkeleton />;
  // Only a first-read failure replaces the table. Preserve a previous snapshot across retries.
  if (!data) return <p role="status">Holders could not load. {recovery}</p>;
  return <>
    <HoldersTape decimals={data.decimals} observe={observe} holders={data.holders} suiNames={suiNames} supply={supply} nowMs={data.as_of.timestamp_ms} stale={isError}
    emptyNote="No holders reported." />
    {rankLimit && !isError && <p className={styles.tapeEmpty}>Showing the top {rankLimit} holders</p>}
    {more && <div ref={end} className={styles.holdersEnd} aria-hidden="true" />}
    {(loadingMore || isError) && <div className={styles.historyEnd}>
      {loadingMore ? <SpinnerRow label="Loading more holders" /> : <p role="status">{moreFailed ? "More holders couldn’t load." : "Holders delayed. Showing the last update."} {recovery}</p>}
    </div>}
  </>;
}
