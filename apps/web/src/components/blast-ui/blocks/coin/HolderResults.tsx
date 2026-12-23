import clsx from "clsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { atomsGrouped, HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { holderAddress } from "./holder-address.ts";
import { CopyAddress } from "../../CopyAddress.tsx";
import { useShellPrefs } from "../../use-shell-prefs.ts";
import { CopyValue } from "../../kit/CopyValue.tsx";
import { compactBalance, holderShare } from "./holders-tape.ts";
import { CheckIcon } from "../../Icons.tsx";
import { Seg } from "../../kit/Seg.tsx";
import { HistoryMore } from "./HistoryMore.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { SpinnerRow } from "../../kit/Spinner.tsx";
import styles from "./bonding-coin.module.css";
import type { HomeHoldersPage } from "@blast/core/web/contracts/coin-market.ts";
import { HoldersSkeleton } from "./HoldersSkeleton.tsx";
import type { HolderTag, HolderTagSeen, HolderThesis, MarketCapSupply } from "./holders-tape.ts";
import { HoldersTape } from "./HoldersTape.tsx";
import { WaitingFigure } from "./WaitingFigure.tsx";
import type { SmartMoneyRule } from "@blast/core/modules/social/contracts/smart-money.ts";

/** `balance: null` is a balance not known: not read yet, or its last read failed or is too old to show. */
type DevHolding = Readonly<{ address: string; symbol: string } & ({ balance: null } | { balance: bigint; decimals: number; share: number | null })>;

function DevAmount({ dev }: Readonly<{ dev: DevHolding }>) {
  const { amountsHidden } = useShellPrefs();
  if (dev.balance === null) return <div><WaitingFigure sample={`000.0K ${dev.symbol}`} /></div>;
  const amount = atomsGrouped(dev.balance, dev.decimals);
  return <div>{amountsHidden ? HIDDEN_AMOUNT : <CopyValue label="dev balance" value={amount}>
    {compactBalance(amount)}
  </CopyValue>}
    <span>{dev.symbol}</span>
    {dev.share !== null && dev.balance > BigInt(0) && <strong>{holderShare({ share_bps: dev.share })}</strong>}
  </div>;
}

function DevBalance({ dev }: Readonly<{ dev: DevHolding }>) {
  return <div className={styles.devHolding}>
    <div><strong>Dev holding</strong>
      <CopyAddress inline name={holderAddress(dev.address)} value={dev.address} copyLabel="Copy dev wallet address" />
    </div>
    <DevAmount dev={dev} />
  </div>;
}

export function HolderResults({ mode, dev, ...props }: HolderResultsProps) {
  return <>
    {dev && <DevBalance dev={dev} />}
    {mode && <div className={styles.holderModes}>
      <Seg aria-label="Group holders by" size="md" className={clsx(styles.modePicker, toolbar.control)}
        items={[
          { value: "wallets", label: mode.count ? `Wallets · ${mode.count}` : "Wallets", icon: <CheckIcon /> },
          { value: "accounts", label: mode.accountCount ? `Accounts · ${mode.accountCount}` : "Accounts", icon: <CheckIcon /> },
        ]}
        value={mode.accounts ? "accounts" : "wallets"} onValueChange={value => mode.setAccounts(value === "accounts")} />
      {mode.accounts && <span>Wallets linked to one account are combined.</span>}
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

function Ranking({ symbol, tags, smartRule, theses, spans, changed, data, supply, suiNames, isPending, isError, observe, refreshing, more, retry, rankLimit, loadingMore, moreFailed }: HolderResultsProps) {
  const recovery = retry && <KitButton variant="text" onClick={retry}>Retry</KitButton>;
  if (isPending) return <HoldersSkeleton />;
  // Only a first-read failure replaces the table. Preserve a previous snapshot across retries.
  if (!data) return <p role="status">Holders could not load. {recovery}</p>;
  return <>
    <HoldersTape symbol={symbol} tags={tags} smartRule={smartRule} decimals={data.decimals} observe={observe} holders={data.holders} suiNames={suiNames} supply={supply} theses={theses} stale={isError}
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
  dev?: DevHolding;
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
  symbol?: string;
  tags?: ReadonlyMap<string, ReadonlyMap<HolderTag, HolderTagSeen>>;
  smartRule?: SmartMoneyRule;
  theses?: ReadonlyMap<string, HolderThesis>;
}>;
