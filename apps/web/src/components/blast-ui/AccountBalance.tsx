"use client";

import { balanceAmount, balanceNote, compactBalanceAmount, todayText, walletRows } from "./account-balance-model.ts";

import { Popover } from "@base-ui/react/popover";

import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";

import styles from "./AppShell.module.css";
import { Button, ButtonLink, DisclosureButton, type ControlSize } from "./Button";
import { CoinMark } from "./CoinMark";
import { ArrowDownIcon, ArrowUpIcon, BridgeIcon, ChevronIcon } from "./Icons";
import { LoadingIndicator } from "./LoadingIndicator";
import { SkeletonText } from "./Skeleton";
import { PORTFOLIO_PATH } from "./nav";
import type { PortfolioSummaryState } from "./portfolio";

/** Money moves the wallet offers; Bridge only when the bridge is on. */
export type WalletActions = Readonly<{ onDeposit: () => void; onWithdraw: () => void; onBridge?: () => void }>;

/** The wallet: total, SUI and USDC from the shell's one portfolio read, and the money moves. The top bar's chip by default; phones' page wallet passes `sm`. */
export function AccountBalance({ hidden, portfolio, onRetry, actions, size = "chip", headerSlot = false, switchingWallet = false }: Readonly<{ hidden: boolean; portfolio: PortfolioSummaryState; onRetry?: () => void; actions?: WalletActions; headerSlot?: boolean; switchingWallet?: boolean; size?: Extract<ControlSize, "chip" | "sm"> }>) {
  const container = usePortalContainer();
  const summary = portfolio.status === "ready" ? portfolio.summary : null;
  const amount = balanceAmount(portfolio, hidden);
  const compactAmount = compactBalanceAmount(summary, hidden, amount);
  const note = balanceNote(portfolio, hidden);
  const partialNote = note?.retry === false ? note.text : null;
  const showLoading = !hidden && portfolio.status === "loading";
  const retry = note?.retry ? onRetry : undefined;
  return (
    <Popover.Root>
      <Popover.Trigger
        render={<DisclosureButton focusableDisabled={switchingWallet} size={size}><BalanceChip amount={amount} compactAmount={compactAmount} loading={showLoading} partial={partialNote !== null && amount !== "Portfolio"} />{switchingWallet ? <LoadingIndicator className={styles.balanceSwitching} label="Switching wallets" /> : null}</DisclosureButton>}
        title={partialNote === null ? undefined : "Some coins have no USD price"}
        aria-label={balanceTriggerLabel(amount, hidden, partialNote)}
        disabled={switchingWallet}
        data-header-wallet={headerSlot ? "" : undefined}
        aria-busy={switchingWallet || portfolio.status === "loading" || undefined}
        className={styles.accountBalance}
      />
      <Popover.Portal container={container}>
        <Popover.Positioner align="end" className={styles.balancePositioner} collisionPadding={16} sideOffset={8} positionMethod="fixed">
          <Popover.Popup className={`k-glass-thick ${styles.balancePopup}`}>
            <Popover.Title className={styles.balanceTitle}>{note?.title ?? "Wallet"}</Popover.Title>
            {note ? <Popover.Description className={styles.balanceDescription}>{note.text}</Popover.Description> : null}
            {/* A failed read says so once (WS-4, TS-2): no total or rows that would each repeat "Unavailable". */}
            {note?.retry ? null : <BalanceValues portfolio={portfolio} hidden={hidden} amount={amount} loading={showLoading} />}
            {retry ? <Button className={styles.balanceAction} onClick={retry}>Try again</Button> : null}
            {actions && !switchingWallet ? <WalletMoves actions={actions} /> : null}
            <Popover.Close disabled={switchingWallet} render={<ButtonLink className={styles.walletPortfolio} href={PORTFOLIO_PATH} prefetch={false} variant="ghost" />} nativeButton={false}>
              View portfolio <ChevronIcon />
            </Popover.Close>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function balanceTriggerLabel(amount: string, hidden: boolean, partialNote: string | null): string {
  const label = amount === "Portfolio" ? "Open wallet" : `Portfolio value, ${hidden ? "hidden" : amount}. Open wallet`;
  return partialNote === null ? label : `${label}. ${partialNote}`;
}

function BalanceValues({ portfolio, hidden, amount, loading }: Readonly<{ portfolio: PortfolioSummaryState; hidden: boolean; amount: string; loading: boolean }>) {
  const summary = portfolio.status === "ready" ? portfolio.summary : null;
  const today = todayText(summary?.today ?? null, hidden);
  return (
    <>
      {amount === "Portfolio" ? null : <p className={styles.balanceTotal}>{loading ? <span aria-label="Loading balance" role="status"><SkeletonText>$0,000.00</SkeletonText></span> : amount}</p>}
      {today ? <p className={styles.walletToday} data-tone={today.tone}>{today.text} today</p> : null}
      <ul className={styles.walletCoins} aria-label="Coins">
        {walletRows(summary?.wallet, hidden).map((row) => (
          <li key={row.key}>
            <CoinMark coin={{ key: row.key, iconUrl: null }} size={32} />
            <span className={styles.walletSymbol}>{row.symbol}</span>
            <span className={styles.walletAmount}><b className="num">{loading ? <SkeletonText>0,000</SkeletonText> : row.amount}</b>{row.usd ? <span className="num">{row.usd}</span> : null}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function WalletMoves({ actions }: Readonly<{ actions: WalletActions }>) {
  const moves = [
    { label: "Deposit", icon: <ArrowDownIcon />, run: actions.onDeposit },
    { label: "Withdraw", icon: <ArrowUpIcon />, run: actions.onWithdraw },
    ...(actions.onBridge ? [{ label: "Bridge", icon: <BridgeIcon />, run: actions.onBridge }] : []),
  ];
  return (
    <div className={styles.walletMoves} data-count={moves.length}>
      {moves.map(({ label, icon, run }) => <Popover.Close key={label} className={styles.walletMove} onClick={run}>{icon}<span>{label}</span></Popover.Close>)}
    </div>
  );
}

function BalanceChip({ amount, compactAmount, loading, partial }: Readonly<{ amount: string; compactAmount: string; loading: boolean; partial: boolean }>) {
  return (
    <b className="num" data-nav-bal="">
      {loading ? <span aria-hidden="true" className={styles.balancePlaceholder} /> : <>
        <span className={styles.balanceExact}>{amount}</span>
        <span className={styles.balanceCompact}>{compactAmount}</span>
        {partial ? <span> · Partial</span> : null}
      </>}
    </b>
  );
}
