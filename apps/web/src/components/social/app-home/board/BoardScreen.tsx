"use client";

import { useEffect, useEffectEvent, useRef, useState, type ComponentProps, type ReactNode } from "react";

import { track } from "@vercel/analytics";
import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import type { BoardFilter } from "#web/components/blast-ui/blocks/home/board/board-seats.ts";
import { BoardSquares } from "#web/components/blast-ui/blocks/home/board/BoardSquares.tsx";
import { BoardBalance, BoardHints, BoardNews, BoardView, BoardWarning, type BoardHand, type BoardSide } from "#web/components/blast-ui/blocks/home/board/BoardView.tsx";
import { HomeEmpty } from "#web/components/blast-ui/blocks/home/BlastGirlDance.tsx";
import { BuyModeFaces } from "#web/components/blast-ui/blocks/home/desktop/buy-mode-faces.ts";
import type { BuyModeSide } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { PortfolioTotal } from "#web/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx";
import { quickPayCoin } from "#web/components/blast-ui/coin-brand.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { headerToken } from "#web/components/blast-ui/header-figures.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useKitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { priceWarning, type PriceStatus } from "#web/components/blast-ui/service-status.ts";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { useHasMouse } from "#web/components/ui-libraries/browser-prefs.ts";

import { PresetChip, PresetPopover, type PayBalances } from "../../PresetPopover.tsx";
import { useOpenSignIn } from "../../SignInGate.tsx";
import { useAccountSwitchPending, useHeaderAccountState } from "../../use-header-account-state.ts";
import { LANE_EMPTY_WORD, type QuickBuy } from "../app-home-model.ts";
import { HomeRetry } from "../HomeRetry.tsx";
import { QuickBuySheet } from "../PhoneFrame.tsx";
import type { Portfolio } from "../portfolio/index.ts";
import { useHomeWalletIdentity } from "../use-trading-portfolio.ts";
import { LiveSquare, type BoardTrading } from "./LiveSquare.tsx";
import { useBoardCoins, type BoardInput } from "./use-board-coins.ts";
import { FIRST_SALE, useBoardPress } from "./use-board-press.ts";
import { useWayBack } from "./use-way-back.ts";

const LABEL: Readonly<Record<BoardFilter, string>> = { all: "All coins", new: "New coins", graduating: "Bonding coins", graduated: "Graduated coins", mine: "Your positions" };
/** Prices that stopped. A trade waits until they run again. */
const STOPPED: ReadonlySet<PriceStatus | undefined> = new Set(["Reconnecting", "Syncing", "Last available"]);

/** Who stands at the board: a guest, an account that is still being read, or one with a wallet that signs. */
function useTrader() {
  const account = useHeaderAccountState();
  const switching = useAccountSwitchPending();
  const { address, walletPending } = useHomeWalletIdentity();
  const guest = account === "guest" || account === "guest-pending";
  return { guest, wallet: address ?? null, reading: !guest && (account === "loading" || switching || (!address && walletPending)) };
}

/** The hand that trades: the last one on the board, and until then the one this device has. */
function useHand() {
  const hasMouse = useHasMouse();
  const [used, setUsed] = useState<BoardHand | null>(null);
  return [used ?? (hasMouse ? "mouse" : "finger"), setUsed] as const;
}

const waits = (blocked: string): BuyModeSide => ({ steps: [], covered: 0, blocked, send: () => undefined });

function insteadOf({ guest, reading }: ReturnType<typeof useTrader>, prices: PriceStatus | undefined, signIn: () => void): BuyModeSide | null {
  if (guest) return { steps: ["Sign in"], covered: 1, send: signIn };
  if (reading) return waits("Reading your balance");
  return STOPPED.has(prices) ? waits("Prices are not live") : null;
}

/** The top line: the trade being held, else what is wrong with the prices, else what a press does. */
function BoardSays({ news, wallet, prices, ...hints }: Omit<ComponentProps<typeof BoardNews>, "children"> & ComponentProps<typeof BoardHints> & Readonly<{ prices: PriceStatus | undefined }>) {
  const warning = priceWarning(prices);
  return <BoardNews news={news} wallet={wallet}>{warning ? <BoardWarning>{warning}</BoardWarning> : <BoardHints {...hints} />}</BoardNews>;
}

/** Your total and what is left to buy with. */
function BoardMoney({ portfolio, balances, pay }: Readonly<{ portfolio: Portfolio; balances: PayBalances; pay: QuickBuy["pay"] }>) {
  if (!portfolio.desktop) return <SkeletonLine label="Reading your balance" />;
  const { symbol, decimals } = quickPayCoin(pay);
  return (
    <PortfolioTotal portfolio={portfolio.desktop} stacked>
      <BoardBalance balance={portfolio.hidden ? HIDDEN_AMOUNT : headerToken(balances?.[pay], decimals)} coin={symbol} />
    </PortfolioTotal>
  );
}

/** What a buy spends, for a hand whose switch does not say it. */
function BoardPreset({ balances }: Readonly<{ balances: PayBalances }>) {
  const trigger = useKitPopoverTrigger();
  const [open, setOpen] = useState(false);
  return <>
    <PresetChip trigger={trigger} />
    <PresetPopover balances={balances} onOpenChange={setOpen} open={open} trigger={trigger} triggerId={trigger.id} />
  </>;
}

/** Why a filter has no square. */
function BoardEmpty({ filter, signIn, retryCoins, retryPositions }: Readonly<{
  filter: BoardFilter;
  /** Where a guest signs in. */
  signIn: ReactNode;
  /** The coins, or the ones you hold, could not be read: how to ask again. */
  retryCoins: ReactNode;
  retryPositions: ReactNode;
}>) {
  if (retryCoins) return <EmptyState action={retryCoins} compact role="alert" title="The board did not load" />;
  if (filter === "all") return <HomeEmpty title="No coins yet" />;
  if (filter !== "mine") return <HomeEmpty title={LANE_EMPTY_WORD[filter]} />;
  if (signIn) return <HomeEmpty action={signIn} title="Sign in to see your positions" />;
  if (retryPositions) return <EmptyState action={retryPositions} compact role="alert" title="Your positions did not load" />;
  return <HomeEmpty title="No positions in this wallet" />;
}

export type BoardScreenProps = BoardInput & Readonly<{
  /** The board covers all of Home, or no longer does. */
  onCover: (covered: boolean) => void;
  onGone: () => void;
}>;

/**
 * The board over Home: every coin a square, as big as it is worth, bought and sold with one press. Its own file, so
 * nobody loads it before they open it.
 */
export function BoardScreen({ onCover, onGone, ...input }: BoardScreenProps) {
  const { quick, quickBuys, tap } = input;
  const way = useWayBack(onCover, onGone);
  const trader = useTrader();
  const openSignIn = useOpenSignIn();
  const signIn = () => way.leaveTo(openSignIn);
  const {
    nowMs, rows, coins, keep, portfolio, balances, pops, observe, priceStatus, announcement, waiting, unread, failed, fetching, refetch,
  } = useBoardCoins(input, trader.guest, signIn);

  const [hand, onHand] = useHand();
  const [side, setSide] = useState<BoardSide>("buy");
  const [filter, setFilter] = useState<BoardFilter>("all");
  const popup = useRef<HTMLDivElement>(null);
  const { news, register } = useBoardPress(popup, way.open, { hand, side, onHand, leave: way.leave });
  const run = useShellActions();
  const count = useEffectEvent(() => track("board_open", { hand }));
  useEffect(() => count(), []);

  const amounts = { buy: quick.amount ? `${quick.amount} ${quickPayCoin(quick.pay).symbol}` : "your preset", sell: FIRST_SALE };
  const trading: BoardTrading = {
    quick, quickBuys, tap, balances, nowMs, quickSell: portfolio.quickSell, wallet: trader.wallet, instead: insteadOf(trader, priceStatus, signIn),
  };
  const signInButton = trader.guest && <KitButton onClick={signIn} size="sm">Sign in</KitButton>;
  // A finger sets what a buy spends in a sheet, a mouse in the chip beside the filters. A guest has nothing to spend.
  const spends = trader.guest ? null : hand;
  return (
    <BoardView
      amounts={amounts} filter={filter} hand={hand} onExit={way.leave} onFilter={setFilter} onGone={way.gone} onShown={way.shown} onSide={setSide}
      money={signInButton || <BoardMoney balances={balances} pay={quick.pay} portfolio={portfolio} />}
      onPreset={spends === "finger" ? () => { run("openQuickBuy"); } : undefined}
      open={way.open} popup={popup}
      preset={spends === "mouse" ? <BoardPreset balances={balances} /> : undefined}
      says={<BoardSays amounts={amounts} hand={hand} news={news} prices={priceStatus} side={side} wallet={trader.wallet ?? ""} />}
      side={side}
    >
      <BuyModeFaces value={register}>
        <BoardSquares
          coins={filter === "mine" && waiting ? null : coins}
          empty={<BoardEmpty
            filter={filter} signIn={signInButton}
            retryCoins={failed && <HomeRetry failed fetching={fetching} name="the board" onRetry={refetch} />}
            retryPositions={unread && <KitButton onClick={portfolio.retryHoldings} size="sm">Retry</KitButton>}
          />}
          filter={filter} keep={keep} label={LABEL[filter]} nowMs={nowMs}
          square={(key, w, h) => {
            const coin = rows.get(key);
            return coin && <LiveSquare coin={coin} h={h} hidden={portfolio.hidden} observe={observe} pop={pops.get(key) ?? null} trading={trading} w={w} />;
          }}
        />
      </BuyModeFaces>
      <span className="vh" ref={announcement} role="status" />
      {spends === "finger" && <QuickBuySheet fromMenu={false} />}
    </BoardView>
  );
}
