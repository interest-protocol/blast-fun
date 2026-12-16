import { CheckIcon } from "../../Icons.tsx";
import { Seg } from "../../kit/Seg.tsx";
import { HistoryMore } from "./HistoryMore.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { SpinnerRow } from "../../kit/Spinner.tsx";
import styles from "./bonding-coin.module.css";
import type { HomeHoldersPage } from "@blast/core/web/contracts/coin-market.ts";
import { HoldersSkeleton } from "./HoldersSkeleton.tsx";
import type { HolderTag, HolderThesis, MarketCapSupply } from "./holders-tape.ts";
import { HoldersTape } from "./HoldersTape.tsx";

export function HolderResults({ mode, ...props }: HolderResultsProps) {
  return <>
    {mode && <div className={styles.holderModes}>
      <Seg aria-label="Group holders by" size="md" className={styles.modePicker}
        items={[
          { value: "wallets", label: mode.count ? `Wallets · ${mode.count}` : "Wallets", icon: <CheckIcon /> },
          { value: "accounts", label: mode.accountCount ? `Accounts · ${mode.accountCount}` : "Accounts", icon: <CheckIcon /> },
        ]}
        value={mode.accounts ? "accounts" : "wallets"} onValueChange={value => mode.setAccounts(value === "accounts")} />
      <span>{mode.accounts ? "Wallets linked to one account are combined." : "One row per wallet."}</span>
    </div>}
    <Ranking key={mode?.accounts ? "accounts" : "holders"} {...props} />
  </>;
}

function holderWarning(moreFailed?: boolean, changed?: boolean) {
  if (moreFailed) return "More holders couldn’t load.";
  return changed ? "Balances changed while you scrolled." : "Holders delayed. Showing the last update.";
}

function RankingNote({ rankLimit, spans, isError, changed }: Pick<HolderResultsProps, "rankLimit" | "spans" | "isError" | "changed">) {
  if (isError || changed) return null;
  if (rankLimit) return <p className={styles.tapeEmpty}>Showing the top {rankLimit} accounts</p>;
  return spans ? <p className={styles.tapeEmpty}>Balances may have changed while you scrolled.</p> : null;
}

function Ranking({ tags, theses, spans, changed, data, supply, suiNames, isPending, isError, observe, refreshing, more, retry, rankLimit, loadingMore, moreFailed }: HolderResultsProps) {
  const recovery = retry && <KitButton variant="text" onClick={retry}>Retry</KitButton>;
  if (isPending) return <HoldersSkeleton />;
  // Only a first-read failure replaces the table. Preserve a previous snapshot across retries.
  if (!data) return <p role="status">Holders could not load. {recovery}</p>;
  return <>
    <HoldersTape tags={tags} decimals={data.decimals} observe={observe} holders={data.holders} suiNames={suiNames} supply={supply} theses={theses} stale={isError}
    emptyNote="No holders reported." />
    <RankingNote rankLimit={rankLimit} spans={spans} isError={isError} changed={changed} />
    {!isError && !changed &&
      <HistoryMore load={more} disabled={refreshing} loading={loadingMore} label="Loading more holders" />}
    {(isError || changed) && <div className={styles.historyEnd}>
      {loadingMore ? <SpinnerRow label="Loading more holders" /> : <p role="status">{holderWarning(moreFailed, changed)} {recovery}</p>}
    </div>}
  </>;
}

type HolderResultsProps = Readonly<{
  spans?: boolean;
  changed?: boolean;
  mode?: { accounts: boolean; setAccounts: (accounts: boolean) => void; count?: string; accountCount?: string };
  data: (Pick<HomeHoldersPage, "holders" | "as_of"> & { decimals?: number }) | undefined;
  suiNames?: ReadonlyMap<string, string>;
  isPending: boolean;
  isError: boolean;
  observe?: (node: HTMLElement | null) => void;
  refreshing?: boolean;
  more?: () => void;
  retry?: () => void;
  rankLimit?: number;
  loadingMore?: boolean;
  moreFailed?: boolean;
  supply?: MarketCapSupply | null;
  tags?: ReadonlyMap<string, ReadonlySet<HolderTag>>;
  theses?: ReadonlyMap<string, HolderThesis>;
}>;
