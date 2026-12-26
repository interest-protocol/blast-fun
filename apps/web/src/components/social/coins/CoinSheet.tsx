"use client";

import { EMPTY_TRADE_AMOUNT, type TradeAmount } from "../trade/trade-ticket.ts";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { Disclosure } from "#web/components/blast-ui/Disclosure.tsx";

import { diagnosticMessage, splitDiagnostic } from "#web/lib/errors.ts";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { Sheet, SheetClose, useSheet } from "#web/components/blast-ui/Sheet.tsx";
import { usePhoneLayout, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import clsx from "clsx";
import type { SocialTransferFee } from "@blast/core/web/contracts/coins.ts";

import { CheckIcon } from "#web/components/blast-ui/Icons.tsx";
import { CopyButton } from "#web/components/blast-ui/CopyButton.tsx";
import { PUBLIC_BASE_COINS, publicPreferredCoins, withPreferredCoins, type CoinScreen, type HoldingsLoader, type WalletCoinView } from "./coin-model";
import { BackButton } from "#web/components/blast-ui/PageBack.tsx";
import { PresaleBadge } from "#web/components/blast-ui/CoinLine.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { pinSort, useCoinPins } from "./coin-pins";
import styles from "./coins.module.css";
import { qrMatrix } from "#web/lib/qr.ts";
import { pairFor, pickedPair, tradeHeading, type SwapPair, sheetWalletFee } from "./swap-model";
import { useTradeSideRequest, type TradeSideRequest } from "./coin-trade-visibility.ts";
import { useLiveTradeCoin } from "./use-live-trade-coin.ts";
import { SwapForm, type CoinSheetTrading } from "./SwapForm";
import { PresaleForm } from "../commit/PresaleForm";
import { useWhileActive } from "../commit/use-while-active.ts";
import type { CommitDraft } from "../commit/CommitPanel";
import { TokenPicker } from "./TokenPicker";
import { useSignInDraft } from "../sign-in-draft";
import { decodeTradeAction, ecosystemCoinViews, encodeTradeAction, tradableCoinView } from "./swap-model";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { useWalletCoinBalance, type WalletCoinBalance } from "./use-wallet-coin-balance";
import { presaleOf, spendableAtoms } from "./pay-route.ts";
import { useSettledPayDefault } from "./use-settled-pay-default.ts";
import type { WalletActionDraft } from "./wallet-action-draft";

export type { CoinSheetTrading, TradeAsk, TradeOutcome } from "./SwapForm";

const ZERO_ATOMS = 0n;

function useTradeCoins(inCoin: WalletCoinView, outCoin: WalletCoinView, active: boolean) {
  const [heldPurchase, setHeldPurchase] = useState<WalletCoinView | null>(null);
  const purchasePending = heldPurchase !== null;
  const enabled = active && !purchasePending;
  const input = useLiveTradeCoin(inCoin, enabled);
  const output = useLiveTradeCoin(heldPurchase ?? outCoin, enabled);
  return {
    inCoin: input,
    outCoin: output,
    purchasePending,
    onPendingChange: (pending: boolean) => setHeldPurchase(pending ? output : null),
  };
}

/** The wallet as the sheet sees it. */
export type CoinSheetWallet =
  | Readonly<{ status: "visitor" }>
  | Readonly<{ status: "loading" }>
  | Readonly<{ status: "error"; message?: string }>
  /** A Privy account whose embedded Sui wallet is being created. */
  | Readonly<{ status: "creating" }>
  | Readonly<{ status: "ready"; address: string; fee: SocialTransferFee; coins: readonly WalletCoinView[] }>;

export type CoinSheetProps = Readonly<{
  open: boolean;
  /** A persistent page panel; uses the same form without dialog navigation. */
  inline?: boolean;
  pageTrade?: CoinScreen;
  draftKey?: string;
  walletDraft?: WalletActionDraft;
  walletDraftSurface?: string;
  /** Changes on every open, so each open starts fresh. */
  session: number;
  first: CoinScreen;
  wallet: CoinSheetWallet;
  onClose: () => void;
  onClosed?: () => void;
  onCopy: (address: string) => boolean | void | Promise<boolean | void>;
  onRetry: () => void;
  /** Reports navigation changes for deposit polling; the host owns the opening screen. */
  onScreen?: (screen: CoinScreen | null) => void;
  /** R3-33: quotes, the picker's coins and the trade itself. */
  trading: CoinSheetTrading;
  /**
   * Publicly read coins the wallet does not hold, opened from discovery or Buy.
   */
  extraCoins?: readonly WalletCoinView[];
  listHoldings?: HoldingsLoader;
  holdingsOwner?: string | null;
}>;

/**
 * The coins sheet: Deposit, or the universal swap (FEATURE-MAP-R3 §14.1), which trades any coin for any coin the
 * aggregator can route. The token picker is a screen of its own (`pickt`), with a back button, and the trade's state
 * is kept while you pick. Withdraw and Bridge are the wallet's (`app-home/wallet`).
 */
export function CoinSheet(props: CoinSheetProps) {
  const titleId = useId();
  const { open, onClose } = props;
  if (props.inline) return <CoinSheetBody key={props.session} {...props} titleId={titleId} />;
  return (
    <Sheet
      className={styles.sheet}
      initialFocus={() => document.getElementById(titleId)?.closest("[data-coin-ready]")?.querySelector<HTMLElement>("[data-coin-focus]") ?? null}
      labelledBy={titleId}
      onClosed={props.onClosed}
      onRequestClose={onClose}
      open={open}
    >
      <SheetClose onClick={onClose} />
      <CoinSheetBody key={props.session} {...props} titleId={titleId} />
    </Sheet>
  );
}

/** The coin a wallet's Buy starts on once its balances are read: SUI to spend beside no USDC, null for USDC, undefined while unread. */
function buyStartCoin(usdc: WalletCoinBalance, sui: WalletCoinBalance): WalletCoinView | null | undefined {
  if (usdc.status !== "ready") return undefined;
  if (usdc.atoms !== ZERO_ATOMS) return null;
  if (sui.status !== "ready") return undefined;
  const coin = { ...PUBLIC_BASE_COINS.find((base) => base.key === "sui")!, atoms: sui.atoms };
  return spendableAtoms(coin) > ZERO_ATOMS ? coin : null;
}

/**
 * A coin page's Buy opens on USDC. A wallet with none, and SUI to spend, starts on SUI, as Limit and DCA do. Decided
 * once, and never under an amount or a coin the trader chose. A presale's ticket (`purchase`) picks its own coin.
 */
function useBuyStart({ inline, open, trading }: Pick<CoinSheetProps, "inline" | "open" | "trading">, opening: SwapPair, chosen: boolean, purchase: boolean): string | null {
  const asks = Boolean(inline && open && trading.signedIn && !trading.sessionPending && !purchase) && opening.in === "usdc" && opening.out !== "sui";
  const usdc = useWalletCoinBalance(trading.walletAddress, USDC_COIN_TYPE, asks);
  const none = usdc.status === "ready" && usdc.atoms === ZERO_ATOMS;
  const sui = useWalletCoinBalance(trading.walletAddress, SUI_COIN_TYPE, asks && none);
  return useSettledPayDefault(buyStartCoin(usdc, sui), chosen, trading.walletAddress ?? "").coin?.key ?? null;
}

function useCoinSteps(props: Pick<CoinSheetProps, "first" | "onScreen" | "inline" | "open" | "trading" | "walletDraft" | "pageTrade"> & Readonly<{ titleId: string }>, firstIsPurchase: boolean) {
  const { swap } = useSheet();
  const [stack, setStack] = useState<readonly Readonly<{ screen: CoinScreen; returnTrade: TradeState; returnFocus: string | null }>[]>(() => {
    const trade = initialTrade(props.first);
    const swapScreen: CoinScreen = { kind: "trade", key: trade.pair.in };
    return [...(firstIsPurchase ? [{ screen: swapScreen, returnTrade: initialTrade(swapScreen), returnFocus: null }] : []), { screen: props.first, returnTrade: firstIsPurchase ? initialTrade(swapScreen) : trade, returnFocus: null }];
  });
  const screen = stack[stack.length - 1]!.screen;
  // The trade's pair, amount and detail survive a trip to the picker and back (the gate's `st`).
  const [trade, setTrade] = useState<TradeState>(() => {
    const initial = initialTrade(props.first);
    return props.walletDraft && props.first.kind === "trade"
      ? { ...initial, detail: props.walletDraft.detail === true, field: { typed: props.walletDraft.amount, mode: "typed", unit: "token" } }
      : initial;
  });
  const [opening] = useState(trade.pair);
  /** The pair this hook put in the ticket. A new wallet decides it again, unless the trader has chosen a coin or typed an amount by then. */
  const [placed, setPlaced] = useState(opening);
  const chosen = trade.pair !== placed || trade.field.typed !== "";
  const payWith = useBuyStart(props, opening, chosen, firstIsPurchase) ?? opening.in;
  if (placed.in !== payWith) {
    const pair = { ...placed, in: payWith };
    setPlaced(pair);
    if (!chosen) setTrade({ ...trade, pair });
  }
  /** Coins picked from the picker's list that the wallet does not hold: the trade names them by key. */
  const [picked, setPicked] = useState<readonly WalletCoinView[]>([]);
  const [returnFocus, setReturnFocus] = useState<string | null>(null);
  useEffect(() => {
    const target = returnFocus ?? (props.inline && screen.kind === "pickt" ? '[aria-label="Search coins"]' : null);
    if (target === null) return;
    document.getElementById(props.titleId)?.closest("[data-coin-ready]")?.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
  }, [screen, returnFocus, props.titleId, props.inline]);
  const go = (next: CoinScreen, nextTrade?: TradeState) => {
    const active = document.activeElement;
    const side = active?.getAttribute("data-coin-pick");
    const label = active?.getAttribute("aria-label");
    const focus = side ? `[data-coin-pick=${JSON.stringify(side)}]` : label ? `[aria-label=${JSON.stringify(label)}]` : active?.id ? `#${CSS.escape(active.id)}` : '[aria-label="Search coins"]';
    swap(() => {
      setReturnFocus(null);
      if (next.kind === "trade") setTrade(nextTrade ?? initialTrade(next));
      setStack((current) => [...current, { screen: next, returnTrade: trade, returnFocus: focus }]);
      props.onScreen?.(next);
    });
  };
  const back = (updatedTrade?: TradeState) => {
    const previous = stack.at(-2);
    if (!previous) return;
    swap(() => {
      setTrade(updatedTrade ?? stack.at(-1)!.returnTrade);
      setStack((current) => current.slice(0, -1));
      setReturnFocus(stack.at(-1)!.returnFocus);
      props.onScreen?.(previous.screen);
    });
  };
  const canBack = stack.length > 1;
  const pickCoin = (coin: WalletCoinView, side: "in" | "out") => {
    setPicked(current => [...current.filter(each => each.key !== coin.key), coin]);
    const next = pickedPair(trade.pair, side, coin.key);
    const nextTrade = { ...trade, pair: next.pair, field: next.clear ? EMPTY_TRADE_AMOUNT : trade.field };
    if (side === "out" && presaleOf(coin)) go({ kind: "trade", key: next.pair.in, out: coin.key }, { ...nextTrade, field: EMPTY_TRADE_AMOUNT });
    else back(nextTrade);
  };
  // Picker navigation unmounts the swap. Consume a dock press once across that whole trip.
  const applied = useRef<TradeSideRequest | null>(null);
  const restore = (side: TradeSideRequest["side"]) => {
    const initial = initialTrade(props.pageTrade ?? props.first);
    if (!props.inline || !initial.focus) return;
    const { pair, focus } = initial;
    const reverse = (pair.in === focus) !== (side === "sell");
    const asked = reverse ? { in: pair.out, out: pair.in } : pair;
    const next = asked.in === opening.in ? { ...asked, in: payWith } : asked;
    if (asked.in === opening.in) setPlaced(next);
    setTrade({ ...initial, pair: next, field: EMPTY_TRADE_AMOUNT });
    if (canBack) {
      setStack(current => current.slice(0, 1));
      setReturnFocus(null);
      props.onScreen?.(props.first);
    }
  };
  return { screen, trade, setTrade, picked, setPicked, pickCoin, go, back, canBack, returnFocus, dock: { applied, restore } };
}

function usePickerDock(dock: ReturnType<typeof useCoinSteps>["dock"], canBack: boolean, pending: boolean) {
  useTradeSideRequest(canBack && !pending ? dock.restore : null, dock.applied);
}

/**
 * A presale's form has an amount of its own. One meant for a swap (Home's quick amount) must not wait behind it: when the
 * coin launches the swap stands in the same place, and a press meant for the presale would buy that much.
 */
function emptyWaitingAmount(outCoin: WalletCoinView, trade: TradeState, setTrade: (trade: TradeState) => void): void {
  if (presaleOf(outCoin) && trade.field.typed !== "") setTrade({ ...trade, field: EMPTY_TRADE_AMOUNT });
}

function opensPurchase(props: Pick<CoinSheetProps, "first" | "wallet" | "extraCoins">): boolean {
  const out = props.first.kind === "trade" ? props.first.out : null;
  const coins = [...(props.extraCoins ?? []), ...(props.wallet.status === "ready" ? props.wallet.coins : [])];
  return coins.some(coin => coin.key === out && presaleOf(coin) !== null);
}

/** The session key owns a single handoff. A hidden ticket drops its wallet read, not its form. */
function useSessionDraft({ trading, walletDraft, holdingsOwner, inline }: CoinSheetProps) {
  const match = walletDraft && trading.walletAddress === walletDraft.address;
  const [resumed, setResumed] = useState<{ owner: CoinSheetProps["holdingsOwner"]; address: string } | "spent" | null>(null);
  if (!inline) return { draft: match ? walletDraft : undefined, resumed: Boolean(match) };
  if (resumed === null && match) setResumed({ owner: holdingsOwner, address: walletDraft.address });
  if (!resumed || resumed === "spent") return { draft: undefined, resumed: false };
  if (resumed.owner !== holdingsOwner || (trading.walletAddress != null && trading.walletAddress !== resumed.address)) {
    setResumed("spent");
    return { draft: undefined, resumed: false };
  }
  return { draft: match ? walletDraft : undefined, resumed: true };
}

function CoinSheetBody(props: CoinSheetProps & Readonly<{ titleId: string }>) {
  const { draft, resumed } = useSessionDraft(props);
  return <CoinSheetForm key={`${props.holdingsOwner ?? "visitor"}:${resumed ? "resumed" : ""}`} {...props} walletDraft={draft} />;
}

/**
 * The wallet failure as the trader reads it: what happened, with "Try again" beside it (trader-arcade TRUE-6).
 * The diagnostic code stays on the element for a support report, off the trader's screen. A read that fails while the
 * window closes, as after a buy, adds nothing to it.
 */
function WalletFailure({ wallet: read, open, onRetry }: Pick<CoinSheetProps, "wallet" | "open" | "onRetry">) {
  const wallet = useWhileActive(read, open);
  if (wallet.status !== "error") return null;
  const { text, detail } = splitDiagnostic(wallet.message ?? diagnosticMessage("Your wallet couldn’t load.", { code: "service_unavailable" }));
  return <p className={styles.status} role="alert" data-diagnostic={detail ?? undefined}>{text} <KitButton size="sm" onClick={onRetry}>Try again</KitButton></p>;
}

function coinScreenClassName(screen: CoinScreen, outCoin: WalletCoinView): string | undefined {
  const isSwap = screen.kind === "pickt" || (screen.kind === "trade" && !presaleOf(outCoin));
  return isSwap ? styles.swapDialog : undefined;
}

function CoinSheetForm(props: CoinSheetProps & Readonly<{ titleId: string }>) {
  const pins = useCoinPins();
  const hidden = useShellPrefs().amountsHidden;
  const { screen, trade, setTrade, picked, setPicked, pickCoin, go, back, canBack, returnFocus, dock } = useCoinSteps(props, opensPurchase(props));
  const extraCoins = props.extraCoins ?? [];
  const [purchaseDrafts, setPurchaseDrafts] = useState<Readonly<Record<string, CommitDraft>>>({});
  // A coin page's ticket chooses its own max slippage; the wallet sheet keeps the draft's.
  const [chosenSlippage, setChosenSlippage] = useState<number | null>(null);
  const savePurchaseDraft = useCallback((draft: CommitDraft) => {
    setPurchaseDrafts(current => ({ ...current, [trade.pair.out]: draft }));
  }, [trade.pair.out]);
  useSignInDraft(props.draftKey ?? "coins:trade", !props.trading.signedIn && screen.kind === "trade" ? {
    in: trade.pair.in, out: trade.pair.out, text: trade.field.typed, focus: trade.focus ?? "", detail: String(trade.detail),
    coins: JSON.stringify([...picked, ...extraCoins].filter((coin) => !publicPreferredCoins().some((base) => base.coinType === coin.coinType)).map((coin) => encodeTradeAction({ side: "buy", coin: { presale_id: coin.presale?.presaleId ?? null, coin_type: coin.coinType, symbol: coin.symbol, name: coin.name, decimals: coin.decimals, usd_price: coin.price?.toString() ?? null, icon_url: coin.iconUrl } }))),
  } : null, (saved) => {
    try {
      const extras: unknown = JSON.parse(saved.coins ?? "[]");
      if (!Array.isArray(extras) || extras.some((coin) => typeof coin !== "string" || decodeTradeAction(coin) === null)) return;
      const restored = extras.map((coin) => tradableCoinView(decodeTradeAction(coin)!.coin));
      const keys = new Set([...publicPreferredCoins(), ...restored].map((coin) => coin.key));
      if (!saved.in || !saved.out || !keys.has(saved.in) || !keys.has(saved.out)) return;
      setPicked(restored);
      setTrade({ pair: { in: saved.in, out: saved.out }, field: { typed: saved.text ?? "", mode: "typed", unit: "token" }, detail: saved.detail === "true", focus: saved.focus || null });
    } catch { /* Ignore a corrupt form snapshot. */ }
  }, props.open);
  const head = (title: string, unseen = false) => (
    <CoinHead canBack={canBack} id={props.titleId} onBack={() => back()} title={title} unseen={unseen} />
  );

  // Until the wallet read lands the fee is taken as sponsored, as Home's Swap does: most wallets are, so the
  // "Paid from your SUI" line never shows and then drops, moving the button, when the read says otherwise.
  const wallet = props.wallet.status === "ready" ? props.wallet : { address: null, fee: "sponsored" as const, coins: publicPreferredCoins() };
  const coins = pinSort(withPreferredCoins(wallet.coins), pins);
  const coinOf = (key: string): WalletCoinView =>
    coins.find((coin) => coin.key === key) ?? picked.find((coin) => coin.key === key) ??
    extraCoins.find((coin) => coin.key === key) ??
    { key, coinType: key, symbol: key.toUpperCase(), name: key.toUpperCase(), decimals: 9, atoms: ZERO_ATOMS, amount: 0, price: null, value: null, iconUrl: null, round: false, presale: null };

  const selected = tradeView(trade, [...coins, ...extraCoins, ...picked], coinOf);
  const { inCoin, outCoin, purchasePending, onPendingChange } = useTradeCoins(selected.inCoin, selected.outCoin, props.open && screen.kind === "trade");
  usePickerDock(dock, canBack, purchasePending);
  emptyWaitingAmount(outCoin, trade, setTrade);
  const { field } = selected;
  const depositScreen = (): ReactNode => (
    <>
      {head("Deposit")}
      <div className={styles.depBody}>
        <DepositAddress address={wallet.address} onCopy={props.onCopy} />
      </div>
      {!props.trading.signedIn ? <KitButton loading={props.trading.sessionPending === true} loadingLabel="Restoring session" onClick={props.trading.onSignIn} size="xl" variant="primary">Sign in to get your address</KitButton> : null}
    </>
  );

  const tradeScreen = (): ReactNode => {
    // OA-48: named for the action that opened it (`Buy KSTL`, `Sell KSTL`, `Trade`); the flip and the picker re-name it at once.
    const sale = presaleOf(outCoin);
    if (sale) return <>
      <CoinHead canBack={canBack} coin={outCoin} id={props.titleId} pending={purchasePending} onBack={() => back()} onChangeCoin={() => go({ kind: "pickt", side: "out" })} title={`Buy $${outCoin.symbol}`} />
      <PresaleForm active={props.open} closes={!props.inline} inSheet={!props.inline} coin={outCoin} draft={purchaseDrafts[outCoin.key]} onClose={props.onClose} onDraftChange={savePurchaseDraft} onPendingChange={onPendingChange} payCoin={inCoin} sale={sale} />
    </>;
    return (
      <>
        {/* Inline, the card around it shows the title (the Coin board's "Buy {name}"): this one stays for assistive technology and focus return, unseen. */}
        {head(tradeHeading(inCoin, outCoin, trade.focus), props.inline && !canBack)}
        <SwapForm
          active={props.open}
          persistent={props.inline}
          dock={props.inline ? dock : undefined}
          detail={trade.detail}
          field={field}
          focus={trade.focus}
          hidden={hidden}
          focusAmount={!props.inline && returnFocus === null}
          inCoin={inCoin}
          onDetail={(detail) => setTrade((current) => ({ ...current, detail }))}
          onField={(next) => setTrade((current) => ({ ...current, field: next }))}
          onFlip={(next) => setTrade((current) => ({ ...current, pair: { in: current.pair.out, out: current.pair.in }, field: next }))}
          onPick={(side) => go({ kind: "pickt", side })}
          outCoin={outCoin}
          trading={props.trading}
          walletFee={sheetWalletFee(props.wallet)}
          draftSurface={props.walletDraftSurface}
          slippageBps={chosenSlippage ?? props.walletDraft?.slippageBps ?? (props.first.kind === "trade" ? props.first.slippageBps : undefined)}
          onSlippage={props.inline ? setChosenSlippage : undefined}
          walletCoins={props.inline ? [...coins, ...picked, ...extraCoins] : undefined}
        />
      </>
    );
  };

  const tradePickerScreen = (shown: Extract<CoinScreen, { kind: "pickt" }>): ReactNode => {
    const side = shown.side;
    return (
      <>
        {head(side === "in" ? "Select payment coin" : "Select coin to receive")}
        <TokenPicker
          allowPresales={side === "out"}
          catalogCoins={ecosystemCoinViews()}
          current={side === "in" ? inCoin : outCoin}
          hidden={hidden}
          listCoins={props.trading.listCoins}
          listHoldings={props.listHoldings}
          onPick={(coin) => pickCoin(coin, side)}
          pins={pins}
          wallet={coins}
        />
      </>
    );
  };

  const content = () => {
    switch (screen.kind) {
      case "dep": return depositScreen();
      case "trade": return tradeScreen();
      case "pickt": return tradePickerScreen(screen);
    }
  };
  const fixedFlow = screen.kind === "pickt" || (screen.kind === "trade" && presaleOf(outCoin) !== null);
  return <div className={clsx(styles.screen, styles.reveal, fixedFlow && styles.flow, coinScreenClassName(screen, outCoin))} data-coin-ready="" data-coin-screen={screen.kind} data-coin-flow={fixedFlow ? "" : undefined} data-sheet-step="">{content()}<WalletFailure onRetry={props.onRetry} open={props.open} wallet={props.wallet} /></div>;
}

function CoinHead({
  id,
  title,
  canBack,
  onBack,
  coin,
  onChangeCoin,
  pending = false,
  unseen = false,
}: Readonly<{ id: string; title: string; canBack: boolean; onBack: () => void; coin?: WalletCoinView; onChangeCoin?: () => void; pending?: boolean; unseen?: boolean }>) {
  return (
    <div className={unseen ? "sr-only" : styles.head}>
      {canBack ? (
        <BackButton className={styles.back} disabled={pending} onClick={onBack} />
      ) : null}
      <div className={styles.headText}>
        <h2 className="k-title" id={id}>{title}</h2>
        {coin ? <DisclosureButton aria-label="Change receiving coin" className={styles.receivingCoin} disabled={pending} onClick={onChangeCoin} type="button"><CoinMark coin={coin} size={28} /><span>{coin.name}</span><PresaleBadge /></DisclosureButton> : null}
      </div>
    </div>
  );
}

/** The deposit address's QR code, as an SVG of dark modules. */
function QrCode({ address }: Readonly<{ address: string }>) {
  const path = useMemo(() => {
    const matrix = qrMatrix(address);
    let d = "";
    matrix.forEach((row, y) => row.forEach((dark, x) => {
      if (dark) d += `M${x} ${y}h1v1h-1z`;
    }));
    return { d, size: matrix.length };
  }, [address]);
  return (
    <svg shapeRendering="crispEdges" viewBox={`0 0 ${path.size} ${path.size}`}>
      <path d={path.d} />
    </svg>
  );
}

function DepositAddress({ address, onCopy }: Readonly<{ address: string | null; onCopy: CoinSheetProps["onCopy"] }>) {
  const phone = usePhoneLayout();
  const qr = (
    <div aria-hidden="true" className={styles.qr}>
      {address === null ? <span className={styles.qrSkeleton} /> : <QrCode address={address} />}
    </div>
  );
  return (
    <>
      <div className={styles.depAddr}>
        {phone ? null : qr}
        <div className={styles.t}>
          <span className={styles.cap}>Your deposit address</span>
          <b className="mono">{address === null ? <SkeletonText>0x00000000…00000000</SkeletonText> : address}</b>
          <CopyButton key={address} size="sm" disabled={address === null} label="Copy address" onCopy={() => address === null ? false : onCopy(address)} />
        </div>
      </div>
      <ul className={styles.know}>
        <li>
          <CheckIcon strokeWidth={2.6} />
          <span>
            Send coins on the <b>Sui network</b> only.
          </span>
        </li>
      </ul>
      {phone && address !== null ? <Disclosure title="Show QR code">{qr}</Disclosure> : null}
    </>
  );
}

/**
 * The trade screen's state, kept by the sheet so a trip to the picker keeps
 * it; `focus` is the coin a Buy or Sell opened it for (OA-48, the gate's
 * `st.focus`), kept through flips, picks and quotes.
 */
type TradeState = Readonly<{ pair: SwapPair; field: TradeAmount; detail: boolean; focus: string | null }>;

/** Wallet balances lead public metadata and picker choices when resolving the pair. */
function tradeView(trade: TradeState, coins: readonly WalletCoinView[], coinOf: (key: string) => WalletCoinView) {
  const inCoin = coins.find((coin) => coin.key === trade.pair.in) ?? coinOf("usdc");
  const outCoin = coins.find((coin) => coin.key === trade.pair.out) ?? coinOf(inCoin.key === "sui" ? "usdc" : "sui");
  return { inCoin, outCoin, field: trade.field };
}

/** The trade pair of the opening screen; navigation retains later edits. */
function initialTrade(screen: CoinScreen): TradeState {
  const pair = screen.kind === "trade" ? { in: screen.key, out: screen.out ?? pairFor(screen.key).out } : pairFor("usdc");
  const field = screen.kind === "trade" && screen.amount ? { typed: screen.amount, mode: "typed", unit: "token" } as const : EMPTY_TRADE_AMOUNT;
  return { pair, field, detail: false, focus: screen.kind === "trade" ? screen.focus ?? null : null };
}
