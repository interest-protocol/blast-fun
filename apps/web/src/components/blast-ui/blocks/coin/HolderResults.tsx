import clsx from "clsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { atomsGrouped, HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { holderAddress } from "./holder-address.ts";
import { CopyAddress } from "../../CopyAddress.tsx";
import { useShellPrefs } from "../../use-shell-prefs.ts";
import { CopyValue } from "../../kit/CopyValue.tsx";
import { compactBalance, COUNTING_HOLDERS, holderShare, mayBeOwn } from "./holders-tape.ts";
import { EmptyState } from "../../EmptyState.tsx";
import { CheckIcon, PeopleIcon } from "../../Icons.tsx";
import { Seg } from "../../kit/Seg.tsx";
import { HistoryMore } from "./HistoryMore.tsx";
import { RetryButton } from "../../kit/RetryButton.tsx";
import { SpinnerRow } from "../../kit/Spinner.tsx";
import styles from "./bonding-coin.module.css";
import type { HomeHoldersPage } from "@blast/core/web/contracts/coin-market.ts";
import { HoldersSkeleton } from "./HoldersSkeleton.tsx";
import type { HolderTag, HolderTagSeen, HolderThesis, MarketCapSupply, OwnKeys } from "./holders-tape.ts";
import { HoldersTape } from "./HoldersTape.tsx";
import { MissingFigure, WaitingFigure } from "./WaitingFigure.tsx";
import type { SmartMoneyRule } from "@blast/core/modules/social/contracts/smart-money.ts";

/** `balance: null` is a balance not known: `waiting` while its first read is out, else that read failed or is too old to show. */
type WalletHolding = Readonly<{ address: string; symbol: string; waiting?: boolean } & ({ balance: null } | { balance: bigint; decimals: number; share: number | null })>;

type NamedHolding = Readonly<{ name: "Dev" | "Launcher"; wallet: WalletHolding; own?: OwnKeys }>;

function HoldingAmount({ name, wallet, own }: NamedHolding) {
  const { amountsHidden } = useShellPrefs();
  if (wallet.balance === null) return <div>
    {wallet.waiting ? <WaitingFigure key={wallet.address} sample={`000.0K ${wallet.symbol}`} label="Reading balance" /> : <MissingFigure />}
  </div>;
  if (amountsHidden && mayBeOwn(own, wallet.address)) return <div>{HIDDEN_AMOUNT}<span>{wallet.symbol}</span></div>;
  const amount = atomsGrouped(wallet.balance, wallet.decimals);
  return <div><CopyValue label={`${name.toLowerCase()} balance`} value={amount}>{compactBalance(amount)}</CopyValue>
    <span>{wallet.symbol}</span>
    {wallet.share !== null && wallet.balance > BigInt(0) && <strong>{holderShare({ share_bps: wallet.share })}</strong>}
  </div>;
}

function HoldingLine({ name, wallet, own }: NamedHolding) {
  return <div className={styles.devHolding}>
    <div><strong>{name} holding</strong>
      <CopyAddress inline name={holderAddress(wallet.address)} value={wallet.address} copyLabel={`Copy ${name.toLowerCase()} wallet address`} />
    </div>
    <HoldingAmount name={name} wallet={wallet} own={own} />
  </div>;
}

/** A wallet's own line says nothing beside "No holders yet", unless its newer balance shows that it does hold some. */
const holds = (wallet: WalletHolding | undefined) => !!wallet?.balance;

/** Wallets one by one, or put together by account. */
function HolderModes({ mode }: Readonly<{ mode: NonNullable<HolderResultsProps["mode"]> }>) {
  return <div className={styles.holderModes}>
    <Seg aria-label="Group holders by" size="md" className={clsx(styles.modePicker, toolbar.control)}
      items={[
        { value: "wallets", label: mode.count ? `Wallets · ${mode.count}` : "Wallets", icon: <CheckIcon /> },
        { value: "accounts", label: mode.accountCount ? `Accounts · ${mode.accountCount}` : "Accounts", icon: <CheckIcon /> },
      ]}
      value={mode.accounts ? "accounts" : "wallets"} onValueChange={value => mode.setAccounts(value === "accounts")} />
    {mode.accounts && <span>Wallets linked to one account are combined.</span>}
  </div>;
}

/** The read answered, and nobody holds the coin. */
const nobodyHolds = ({ isPending, counting, data }: Pick<HolderResultsProps, "isPending" | "counting" | "data">) => !isPending && !counting && data?.holders.length === 0;

export function HolderResults({ mode, dev, launcher, launched = false, ...props }: HolderResultsProps) {
  const none = nobodyHolds(props);
  return <>
    {dev && (!none || holds(dev)) && <HoldingLine name="Dev" wallet={dev} own={props.own} />}
    {launcher && (!none || holds(launcher)) && <HoldingLine name="Launcher" wallet={launcher} own={props.own} />}
    {mode && (!none || mode.accounts) && <HolderModes mode={mode} />}
    {none && !holds(dev) && !holds(launcher) && <EmptyState icon={<PeopleIcon />} title={launched ? "No holders yet" : "No holders found"} />}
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

function Ranking({ symbol, own, tags, smartRule, theses, spans, changed, data, supply, suiNames, isPending, isError, observe, refreshing, more, retry, rankLimit, loadingMore, moreFailed, counting }: HolderResultsProps) {
  const recovery = retry && <RetryButton line retry={retry} />;
  if (isPending) return <HoldersSkeleton />;
  const ending = (isError || changed) && <div className={styles.historyEnd}>
    {loadingMore ? <SpinnerRow label="Loading more holders" /> : <p role="status">{holderWarning(moreFailed, changed)} {recovery}</p>}
  </div>;
  if (counting) return <><HoldersSkeleton /><p className={styles.tapeEmpty}>{COUNTING_HOLDERS}.</p>{ending}</>;
  // Only a first-read failure replaces the table. Preserve a previous snapshot across retries.
  if (!data) return <EmptyState role="alert" title="Holders couldn’t load" action={retry && <RetryButton retry={retry} />} />;
  return <>
    <HoldersTape symbol={symbol} own={own} tags={tags} smartRule={smartRule} decimals={data.decimals} observe={observe} holders={data.holders} suiNames={suiNames} supply={supply} theses={theses} stale={isError} />
    <RankingNote rankLimit={rankLimit} spans={spans} isError={isError} changed={changed} />
    {!isError && !changed &&
      <HistoryMore load={more} disabled={refreshing} loading={loadingMore} label="Loading more holders" />}
    {ending}
  </>;
}

type HolderResultsProps = Readonly<{
  /** Launched on Blast, so an empty answer means that nobody holds it. For another coin we may only not know. */
  launched?: boolean;
  /** The wallet that owns the creator fees now. */
  dev?: WalletHolding;
  /** The wallet that launched the coin, when that is another one. */
  launcher?: WalletHolding;
  spans?: boolean;
  changed?: boolean;
  mode?: { accounts: boolean; setAccounts: (accounts: boolean) => void; count?: string; accountCount?: string };
  data: (Pick<HomeHoldersPage, "holders" | "as_of"> & { decimals?: number }) | undefined;
  suiNames?: ReadonlyMap<string, string>;
  /** The viewer's own rows (`ownKeys`), whose money hides with their balances. */
  own?: OwnKeys;
  isPending: boolean;
  /** The coin has holders, and their first count is still running. */
  counting?: boolean;
  isError: boolean;
  observe?: (node: HTMLElement | null) => void;
  refreshing?: boolean;
  more?: () => void;
  retry?: () => unknown;
  rankLimit?: number;
  loadingMore?: boolean;
  moreFailed?: boolean;
  supply?: MarketCapSupply | null;
  symbol?: string;
  tags?: ReadonlyMap<string, ReadonlyMap<HolderTag, HolderTagSeen>>;
  smartRule?: SmartMoneyRule;
  theses?: ReadonlyMap<string, HolderThesis>;
}>;
