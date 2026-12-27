"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import type { PnlAsset } from "@blast/core/web/contracts/pnl.ts";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import { divideExact, exactAtoms, exactDecimal, fixedExact, multiplyExact } from "@blast/core/web/exact-amount.ts";
import type { Position } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { withTotal } from "#web/components/blast-ui/blocks/profile/trade-result.ts";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { AlertCircleIcon } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { headerDollars, headerWallet } from "#web/components/blast-ui/header-figures.ts";
import { Delta } from "#web/components/blast-ui/kit/Delta.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { RetryButton } from "#web/components/blast-ui/kit/RetryButton.tsx";
import { OUTDATED, portfolioValue } from "#web/components/blast-ui/portfolio.ts";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";

import type { usePortfolio } from "../app-home/portfolio";
import { position } from "../profile/use-marked-holdings.ts";
import { cents, dollars } from "../profile/wallet-mark.ts";
import { recordState, resultNotice } from "../profile/trading-record.tsx";
import { useWalletPnl } from "../profile/use-profile-data.ts";
import { useOpenSignIn } from "../SignInGate.tsx";
import type { Alert, BoardItem } from "./board-model.ts";
import { walletParts } from "./trade-money.ts";
import styles from "./trade-page.module.css";
import type { Board } from "./use-board.ts";

export type TradePortfolio = ReturnType<typeof usePortfolio>;

type WalletProps = Readonly<{ portfolio: TradePortfolio; /** The header changes wallets: the last one's figures are not this one's. */ switching: boolean }>;

/** One part of the wallet. `more`: the figure leaves out something without a price. */
function Part({ label, usd, more = false, hidden, note }: Readonly<{ label: string; usd: number | null; more?: boolean; hidden: boolean; note?: string }>) {
  const known = headerDollars(usd);
  const figure = known === null ? "Unpriced" : known + (more ? "+" : "");
  return <div title={note}>
    <dt>{label}</dt>
    <dd className="num">{hidden ? HIDDEN_AMOUNT : figure}</dd>
  </div>;
}

/** The wallet and what waits inside its orders, and what the wallet moved today in dollars: a percent would be of less than this total. */
function everything(state: TradePortfolio["state"], inside: number) {
  const summary = state.status === "ready" ? state.summary : null;
  const wallet = summary && portfolioValue(summary);
  if (wallet === null) return { total: null, move: null };
  const pct = summary?.outdated ? undefined : summary?.today?.pct;
  const move = pct === undefined || !Number.isFinite(pct) ? null : wallet - wallet / (1 + pct / 100);
  return { total: headerDollars(wallet + inside), move: move === null ? null : (move < 0 ? "" : "+") + headerDollars(move) };
}

type MoneyProps = WalletProps & Readonly<{ board: Pick<Board, "inOrders" | "ending" | "limitsLocked" | "ordersPending" | "ordersFailed"> }>;

/** Orders on their way in or out or that could not be read, and limits the wallet has not shown yet, hold money the total does not know of. */
const isMissing = ({ inOrders, ending, limitsLocked, ordersPending, ordersFailed }: MoneyProps["board"]) => ending || limitsLocked || ordersPending || ordersFailed || !!inOrders?.more;
/** What stands in orders. A list that could not be read again is an old one: an order that ended since is back in the wallet, and would count twice. */
const insideOf = ({ inOrders, ordersFailed }: MoneyProps["board"]) => ordersFailed ? null : inOrders;

/** Where the total is, by kind. */
function Parts({ portfolio: { state, hidden }, board, unpriced }: Pick<MoneyProps, "portfolio" | "board"> & Readonly<{ unpriced: boolean }>) {
  const parts = walletParts(state);
  const inOrders = insideOf(board);
  if (!parts) return null;
  return <dl className={styles.parts}>
    <Part hidden={hidden} label="Coins" more={unpriced} usd={parts.coins} />
    {parts.presales > 0 ? <Part hidden={hidden} label="Presales" usd={parts.presales} /> : null}
    {inOrders ? <Part hidden={hidden} label="In orders" more={isMissing(board)} note="Left your wallet until the order fills or ends" usd={inOrders.usd} /> : null}
  </dl>;
}

function Figures({ portfolio, switching, board }: MoneyProps) {
  const { state, hidden, retryHoldings } = portfolio;
  if (switching || state.status === "loading") return <span className={styles.total}><SkeletonText>$0,000</SkeletonText></span>;
  const { value, today, hasUnpricedAssets, outdated } = headerWallet(state, hidden);
  if (value === null) return <p className={styles.unread}>Your wallet couldn’t load <RetryButton retry={retryHoldings} /></p>;
  const inOrders = insideOf(board);
  const { total, move } = everything(state, inOrders?.usd ?? 0);
  const more = hasUnpricedAssets || isMissing(board);
  const moved = move && `${move} today`;
  return <>
    <p className={clsx("num", styles.total)}>
      <span>{hidden ? value : total}{more && !hidden ? "+" : null}</span>
      {(outdated || inOrders?.old) && !hidden ? <span className={clsx("k-delta", styles.old)} data-dir="flat"><AlertCircleIcon />{OUTDATED}</span> : null}
      {moved && today ? <Delta dir={today.dir} label={moved} num text={moved} /> : null}
    </p>
    <Parts board={board} portfolio={portfolio} unpriced={!!hasUnpricedAssets} />
  </>;
}

/** What the trader should look at now: the two most pressing, each one press from its order. */
function Alerts({ alerts, board, onPick }: AlertProps) {
  if (!alerts.length) return null;
  return <ul aria-label="Needs you" className={styles.alerts}>{alerts.slice(0, 2).map(({ item, tone, text }) => {
    const { symbol, icon, type } = board.coinOf(item.coinType);
    return <li key={item.id}><KitButton data-alert={tone} icon={tone === "warn" ? <AlertCircleIcon /> : <CoinMark coin={{ key: type, coinType: type, iconUrl: icon, symbol }} size={16} />} onClick={() => onPick(item)} start>{symbol} {text}</KitButton></li>;
  })}</ul>;
}

type AlertProps = Readonly<{ alerts: readonly Alert[]; board: Pick<Board, "coinOf">; onPick: (item: BoardItem) => void }>;

/** What everything is worth and how today went, what needs the trader, and the two ways money moves in and out. */
export function MoneyLine({ alerts, onPick, onWallet, ...props }: MoneyProps & AlertProps & Readonly<{ onWallet: (tab: "deposit" | "withdraw") => void }>) {
  return <section aria-label="Your wallet" className={styles.money}>
    <Figures {...props} />
    <Alerts alerts={alerts} board={props.board} onPick={onPick} />
    <div className={styles.moneyActions}>
      <KitButton onClick={() => onWallet("deposit")}>Deposit</KitButton>
      <KitButton onClick={() => onWallet("withdraw")}>Withdraw</KitButton>
    </div>
  </section>;
}

/** The record values what is left at the price it was read at. The row stands at the price now, and so does its result. */
function atPriceNow(asset: PnlAsset | undefined, coin: PortfolioCoin): PnlAsset | undefined {
  const value = coin.value_usd_exact ?? coin.value_usd;
  if (!asset || asset.tracked_balance === "0" || coin.balance === "0") return asset;
  if (value == null) return { ...asset, unrealized_usd: null, total_usd: null };
  // Sold and bought again since the record was read: its cost is not this position's, so it stands as read, as on the profile.
  if (coin.basis_complete && coin.basis_usd !== asset.basis_usd) return asset;
  if (asset.realized_usd === null || asset.unrealized_usd === null || asset.basis_usd === null) return asset;
  const [worth, tracked, held] = [exactDecimal(value), exactAtoms(asset.tracked_balance, 0), exactAtoms(coin.balance, 0)];
  const part = worth && tracked && held && divideExact(multiplyExact(worth, tracked), held);
  if (!part) return asset;
  const left = cents(fixedExact(part, 2)) - cents(asset.basis_usd);
  return { ...asset, unrealized_usd: dollars(left), total_usd: dollars(cents(asset.realized_usd) + left) };
}

type BoardPositions = Readonly<{
  /** Each held coin as a row tells it: its worth, its amount, and what it made in this wallet, sold and held. */
  positions: ReadonlyMap<string, Position>;
  /** Why the gains are not there, with a way to read them again. */
  notice: ReactNode;
}>;

export function useBoardPositions({ portfolio, switching }: WalletProps): BoardPositions {
  const { address, coins, hidden } = portfolio;
  const pnl = useWalletPnl(switching || hidden ? undefined : address);
  const record = recordState(pnl, hidden);
  const notice = resultNotice(record, pnl.retry);
  if (switching || coins === null) return { positions: new Map(), notice };
  const assets = new Map(record === "ready" && pnl.status === "ready" ? pnl.value.assets.map((asset) => [asset.coin_type, asset]) : []);
  return {
    notice,
    positions: new Map(coins.map((coin) => {
      const row = position(coin, hidden);
      return [coinKey(coin.coin_type) ?? coin.coin_type, hidden ? row : withTotal(row, coin, atPriceNow(assets.get(coin.coin_type), coin))];
    })),
  };
}

export function SignInToSee({ what }: Readonly<{ what: string }>) {
  const signIn = useOpenSignIn();
  return <EmptyState compact title={`Sign in to see ${what}`} action={<KitButton onClick={signIn} size="sm">Sign in</KitButton>} />;
}
