"use client";

import clsx from "clsx";
import type { ComponentProps, ReactNode } from "react";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { PositionList } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { ActivityError } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { CoinRow } from "#web/components/blast-ui/CoinRow.tsx";
import { DataList } from "#web/components/blast-ui/DataList.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { headerDollars, headerWallet } from "#web/components/blast-ui/header-figures.ts";
import { Delta } from "#web/components/blast-ui/kit/Delta.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { RetryButton } from "#web/components/blast-ui/kit/RetryButton.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import type { OpenOrders } from "#web/components/launchpad/trade/orders/use-orders.ts";

import { cashCoinOf } from "../app-home/desktop/desktop-home-model.ts";
import type { usePortfolio } from "../app-home/portfolio";
import { position, usePositionPreferences } from "../profile/use-marked-holdings.ts";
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

function Figures({ portfolio, switching, orders }: WalletProps & Readonly<{ orders: OpenOrders | undefined }>) {
  const { state, hidden, coins, suiPrice, retryHoldings } = portfolio;
  if (switching || state.status === "loading") return <span className={styles.total}><SkeletonText>$0,000</SkeletonText></span>;
  const { value, today, hasUnpricedAssets } = headerWallet(state, hidden);
  if (value === null) return <p className={styles.unread}>Your wallet could not load <RetryButton line retry={retryHoldings} /></p>;
  const parts = walletParts(state);
  const waiting = orders && orderMoney(orders, coinRates(coins ?? [], suiPrice));
  return <>
    <p className={clsx("num", styles.total)}>
      <span>{value}{hasUnpricedAssets ? "+" : null}</span>
      {today ? <Delta dir={today.dir} label={`${today.text} today`} num text={`${today.text} today`} /> : null}
    </p>
    {parts ? <dl className={styles.parts}>
      <Part hidden={hidden} label="In coins" more={hasUnpricedAssets} usd={parts.coins} />
      <Part hidden={hidden} label="Ready to spend" note="Your SUI and USDC" usd={parts.cash} />
      {parts.presales > 0 ? <Part hidden={hidden} label="In presales" usd={parts.presales} /> : null}
      {waiting ? <Part hidden={hidden} label="In orders" more={waiting.more && waiting.usd !== null} note="Left your wallet until the order fills or ends" usd={waiting.usd} /> : null}
    </dl> : null}
  </>;
}

/** What the wallet is worth, and the two ways money moves in and out. */
export function MoneyLine(props: Parameters<typeof Figures>[0]) {
  const run = useShellActions();
  return <section aria-label="Your wallet" className={styles.money}>
    <Figures {...props} />
    <div className={styles.moneyActions}>
      <KitButton onClick={() => run("openDeposit")} size="md">Deposit</KitButton>
      <KitButton onClick={() => run("openWithdraw")} size="md">Withdraw</KitButton>
    </div>
  </section>;
}

type Picking = Readonly<{ picked: string | null; onPick: (coinType: string) => void }>;

function Cash({ portfolio: { state, hidden }, picked, onPick }: Pick<WalletProps, "portfolio"> & Picking) {
  const wallet = state.status === "ready" ? state.summary.wallet : undefined;
  if (!wallet) return null;
  const rows = [cashCoinOf("sui", wallet.sui, hidden), cashCoinOf("usdc", wallet.usdc, hidden)];
  return <section aria-labelledby="trade-cash" className={styles.group}>
    <h3 id="trade-cash">Ready to spend</h3>
    <DataList inset items={rows} itemKey={({ key }) => key} label="Ready to spend" row={(coin) => <CoinRow
      coin={{ type: coin.key, symbol: coin.symbol, icon: coin.logo, name: coin.name }}
      onSelect={() => onPick(coin.key)} selected={coin.key === picked}
      sub={coin.amount} value={coin.value || "Unpriced"} />} />
  </section>;
}

function Coins({ portfolio, switching, picked, onPick }: WalletProps & Picking) {
  const { positions, coins, hidden, holdingsMessage, retryHoldings } = portfolio;
  const preferences = usePositionPreferences();
  if (!switching && positions === "unavailable") return <ActivityError title={holdingsMessage ?? "Positions could not load"} retry={retryHoldings} />;
  const pending = switching || positions === "pending" || coins === null;
  const rows = pending ? [] : coins.map((coin) => ({ ...position(coin, hidden), coinType: coinKey(coin.coin_type) ?? coin.coin_type }));
  return <PositionList {...preferences} coins={rows} empty={<EmptyState compact title="No coins yet" />} onPick={(coin) => { if (coin.coinType) onPick(coin.coinType); }}
    pending={pending} picked={picked ?? undefined} />;
}

/** The wallet's coins, dearest first, then its cash. A press takes the coin to the chart and the form; it never trades. */
export function PortfolioCard({ guest, ...props }: WalletProps & Picking & Readonly<{ guest: boolean }>) {
  return <Panel title="Portfolio"><WalletCoins guest={guest} {...props} /></Panel>;
}

export function WalletCoins({ guest, ...props }: ComponentProps<typeof PortfolioCard>) {
  return guest ? <SignInToSee what="your coins" /> : <><Coins {...props} />{props.switching ? null : <Cash {...props} />}</>;
}

export function Panel({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return <section aria-label={title} className={styles.panel}>
    <h2>{title}</h2>
    {children}
  </section>;
}

export function SignInToSee({ what }: Readonly<{ what: string }>) {
  const signIn = useOpenSignIn();
  return <EmptyState compact framed title={`Sign in to see ${what}`} action={<KitButton onClick={signIn} size="sm">Sign in</KitButton>} />;
}
