"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import type { Position } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { withTotal } from "#web/components/blast-ui/blocks/profile/trade-result.ts";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { headerDollars, headerWallet } from "#web/components/blast-ui/header-figures.ts";
import { Delta } from "#web/components/blast-ui/kit/Delta.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { RetryButton } from "#web/components/blast-ui/kit/RetryButton.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { portfolioValue } from "#web/components/blast-ui/portfolio.ts";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import type { OpenOrders } from "#web/components/launchpad/trade/orders/use-orders.ts";

import { cashCoinOf } from "../app-home/desktop/desktop-home-model.ts";
import type { usePortfolio } from "../app-home/portfolio";
import { openWallet } from "../app-home/wallet";
import { position } from "../profile/use-marked-holdings.ts";
import { recordState, resultNotice } from "../profile/trading-record.tsx";
import { useWalletPnl } from "../profile/use-profile-data.ts";
import { useOpenSignIn } from "../SignInGate.tsx";
import { coinRates, orderMoney, walletParts } from "./trade-money.ts";
import styles from "./trade-page.module.css";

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

/** The SUI and USDC to trade with, each in its own coin. */
function Balances({ state, hidden }: Pick<TradePortfolio, "state" | "hidden">) {
  const wallet = state.status === "ready" ? state.summary.wallet : undefined;
  if (!wallet) return null;
  return <ul aria-label="Your balances" className={clsx("num", styles.balances)}>{[cashCoinOf("sui", wallet.sui, hidden), cashCoinOf("usdc", wallet.usdc, hidden)].map(({ key, symbol, logo, amount }) =>
    <li key={key}><CoinMark coin={{ key, coinType: key, iconUrl: logo ?? null, symbol }} size={16} />{hidden ? `${HIDDEN_AMOUNT} ${symbol}` : amount}</li>)}</ul>;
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

function Figures({ portfolio, switching, orders, ordersFailed }: WalletProps & Readonly<{ orders: OpenOrders | undefined; /** The orders could not be read: money inside them is missing. */ ordersFailed: boolean }>) {
  const { state, hidden, coins, suiPrice, retryHoldings } = portfolio;
  if (switching || state.status === "loading") return <span className={styles.total}><SkeletonText>$0,000</SkeletonText></span>;
  const { value, today, hasUnpricedAssets } = headerWallet(state, hidden);
  if (value === null) return <p className={styles.unread}>Your wallet couldn’t load <RetryButton retry={retryHoldings} /></p>;
  const parts = walletParts(state);
  const waiting = orders && orderMoney(orders, coinRates(coins ?? [], suiPrice));
  const { total, move } = everything(state, waiting?.usd ?? 0);
  const more = hasUnpricedAssets || waiting?.more || (ordersFailed && !orders);
  const moved = move && `${move} today`;
  return <>
    <p className={clsx("num", styles.total)}>
      <span>{hidden ? value : total}{more && !hidden ? "+" : null}</span>
      {moved && today ? <Delta dir={today.dir} label={moved} num text={moved} /> : null}
    </p>
    {parts ? <dl className={styles.parts}>
      <Part hidden={hidden} label="Coins" more={hasUnpricedAssets} usd={parts.coins} />
      <Part hidden={hidden} label="Cash" note="Your SUI and USDC" usd={parts.cash} />
      {parts.presales > 0 ? <Part hidden={hidden} label="Presales" usd={parts.presales} /> : null}
      {waiting ? <Part hidden={hidden} label="Inside orders" more={waiting.more && waiting.usd !== null} note="Left your wallet until the order fills or ends" usd={waiting.usd} /> : null}
    </dl> : null}
  </>;
}

/** What the wallet is worth and holds to trade with, and the two ways money moves in and out. */
export function MoneyLine(props: Parameters<typeof Figures>[0]) {
  const run = useShellActions();
  return <section aria-label="Your wallet" className={styles.money}>
    <Figures {...props} />
    <div className={styles.moneyActions}>
      {props.switching ? null : <Balances hidden={props.portfolio.hidden} state={props.portfolio.state} />}
      <KitButton onClick={() => run("openDeposit")} size="md">Deposit</KitButton>
      <KitButton onClick={() => openWallet("withdraw")} size="md">Withdraw</KitButton>
    </div>
  </section>;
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
      return [coinKey(coin.coin_type) ?? coin.coin_type, hidden ? row : withTotal(row, coin, assets.get(coin.coin_type))];
    })),
  };
}

export function SignInToSee({ what }: Readonly<{ what: string }>) {
  const signIn = useOpenSignIn();
  return <EmptyState compact title={`Sign in to see ${what}`} action={<KitButton onClick={signIn} size="sm">Sign in</KitButton>} />;
}
