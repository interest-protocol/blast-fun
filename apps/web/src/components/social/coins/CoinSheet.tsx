"use client";

import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { EMPTY_TRADE_AMOUNT, groupedText, typedAmount, type TradeAmount } from "../trade/trade-ticket.ts";
import { exactText, groupDigits } from "@blast/core/web/exact-amount.ts";

import { focusAfterDelay } from "#web/lib/deferred-focus.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { MainAction } from "#web/components/blast-ui/kit/MainAction.tsx";
import { useFormPress } from "./use-form-press.ts";
import { VerifiedMark } from "#web/components/blast-ui/kit/Tag.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { Disclosure } from "#web/components/blast-ui/Disclosure.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { coinPriority, preferredCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";

import { diagnosticMessage, publicErrorMessage, splitDiagnostic } from "#web/lib/errors.ts";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

import { SkeletonLine, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { Sheet, SheetClose, useSheet } from "#web/components/blast-ui/Sheet.tsx";
import { atomsValue, cents, dollarsText, HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { usePhoneLayout, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import clsx from "clsx";
import type { SocialTransferFee } from "@blast/core/web/contracts/coins.ts";
import { bpsToPct } from "@blast/core/modules/social/prices/change.ts";

import { ArrowDownIcon, ArrowUpIcon, BridgeIcon, CheckIcon, PinIcon, SwapIcon, WalletIcon } from "#web/components/blast-ui/Icons.tsx";
import { usePrice } from "../prices/price-client";
import { CopyButton } from "#web/components/blast-ui/CopyButton.tsx";
import {
  amountsUnknown,
  type CoinDetails,
  UNTYPED_AMOUNT,
  canonicalRecipient,
  coinAmt,
  coinCount,
  coinPriceLine,
  walletTotal,
  coinSub,
  coinValue,
  EMPTY_COIN_BROWSER,
  maxWithdrawAtoms,
  PUBLIC_BASE_COINS,
  publicPreferredCoins,
  rowMarks,
  withPreferredCoins,
  withdrawCheck,
  withdrawSwitchReason,
  type CoinScreen,
  type WalletCoinView,
} from "./coin-model";
import { BackButton } from "#web/components/blast-ui/PageBack.tsx";
import { PresaleBadge } from "#web/components/blast-ui/CoinLine.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { CoinIdentity } from "#web/components/social/coins/CoinIdentity.tsx";
import { PIN_MAX, pinLabel, pinSort, toggleCoinPin, useCoinPins } from "./coin-pins";
import styles from "./coins.module.css";
import { qrMatrix } from "#web/lib/qr.ts";
import { AmountFit } from "#web/components/blast-ui/AmountFit.tsx";
import { canTrade, pairFor, pickedPair, tradeHeading, type SwapPair, sheetWalletFee } from "./swap-model";
import { useTradeSideRequest, type TradeSideRequest } from "./coin-trade-visibility.ts";
import { useLiveTradeCoin } from "./use-live-trade-coin.ts";
import { SwapForm, type CoinSheetTrading } from "./SwapForm";
import { PresaleForm } from "../commit/PresaleForm";
import { useWhileActive } from "../commit/use-while-active.ts";
import { presaleOf } from "./pay-route";
import { TradeDock } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import type { CommitDraft } from "../commit/CommitPanel";
import { isSmallBalance } from "@blast/core/modules/social/portfolio/small-balance.ts";
import { CoinBrowser, type CoinBrowserState, type HoldingsLoader } from "./CoinBrowser";
import { TokenPicker } from "./TokenPicker";
import { authenticatedAction } from "../sign-in-gate";
import { useSignInDraft } from "../sign-in-draft";
import { decodeTradeAction, ecosystemCoinViews, encodeTradeAction, tradableCoinView } from "./swap-model";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { FieldBox, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { useCoinDetails } from "./coin-details.ts";
import { useWalletCoinBalance, type WalletCoinBalance } from "./use-wallet-coin-balance";
import { spendableAtoms } from "./pay-route.ts";
import { useSettledPayDefault } from "./use-settled-pay-default.ts";
import { useOtherWalletFunds, WalletFundingSwitch } from "./WalletFundingSwitch";
import type { WalletActionDraft } from "./wallet-action-draft";
import type { SentWithdrawal } from "./withdraw-attempt.ts";
import { useAccountWallets } from "../account-wallets";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { useBridge } from "../bridge/bridge-context.tsx";
import { BridgeScreen } from "../bridge/BridgeScreen.tsx";
import { SUI_ADDRESS_PLACEHOLDER, SUI_NAME_LOOKUP_LABEL, useSuiAddressLookup } from "#web/lib/sui-address-input.ts";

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
  | Readonly<{ status: "ready"; address: string; fee: SocialTransferFee; coins: readonly WalletCoinView[]; total?: number; value?: string | null }>;

/** A withdrawal the sheet asks for, already checked. */
export type WithdrawAsk = Readonly<{ coin: WalletCoinView; atoms: bigint; recipient: string }>;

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
  /**
   * True on confirmation, the attempt while nobody knows how it ended. With that attempt as `check` it never sends, only
   * asks after it. `press` ends when the form is left: nothing goes out after that.
   */
  onWithdraw: (ask: WithdrawAsk, press: AbortSignal, check?: SentWithdrawal) => Promise<boolean | SentWithdrawal>;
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
 * The coins sheet (the live design's "coins: deposit, withdraw and trade any
 * coin in the Blast wallet"): one sheet walking a small stack of screens —
 * pick a coin, the coin itself, then Deposit, Withdraw or Trade — with a back
 * button once it is deeper than its first screen.
 *
 * R3-33 makes Trade the universal swap (FEATURE-MAP-R3 §14.1): any coin for
 * any coin the aggregator can route, USDC included, with the token picker as
 * a screen of its own (`pickt`) and the trade's state kept while you pick.
 * The coin screen is rebuilt around its header and one big balance (§14.2).
 *
 * R3-10 adds the All-coins screen: every coin in the Blast wallet with its
 * pin, the pinned coins across the top, and `PIN_MAX = 5`. Pinned coins lead
 * every coin list in the sheet.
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

function availableCoinScreen(screen: CoinScreen, coins: readonly WalletCoinView[]): CoinScreen {
  if ((screen.kind === "coin" || screen.kind === "wd") && !coins.some((coin) => coin.key === screen.key)) {
    return screen.kind === "wd" ? { kind: "pick", mode: "withdraw" } : { kind: "all" };
  }
  return screen;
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
  const sheet = useSheet();
  // The old screen stays drawn while it slides out.
  const [leaving, setLeaving] = useState(false);
  if (leaving && !props.open) setLeaving(false);
  const swap = (change: () => void) => {
    setLeaving(true);
    sheet.swap(() => {
      setLeaving(false);
      change();
    });
  };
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
      ? { ...initial, detail: props.walletDraft.detail === true, field: typedAmount(props.walletDraft.amount) }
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
    const label = next.kind === "bridge" ? "Bridge" : screen.kind === "fund" ? "Withdraw" : active?.getAttribute("aria-label");
    const fallbackFocus = screen.kind === "pick" ? '[aria-label="Search your coins"]' : '[aria-label="Search coins"]';
    const focus = side ? `[data-coin-pick=${JSON.stringify(side)}]` : label ? `[aria-label=${JSON.stringify(label)}]` : active?.id ? `#${CSS.escape(active.id)}` : fallbackFocus;
    swap(() => {
      setReturnFocus(next.kind === "pick" ? '[aria-label="Search your coins"]' : null);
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
  return { screen, leaving, trade, setTrade, picked, setPicked, pickCoin, go, back, canBack, returnFocus, dock: { applied, restore } };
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

/**
 * The coin that pays is nowhere to be found, so USDC stands in for it: the amount goes, or 100 of that coin would be
 * paid as 100 USDC (Astra, 2026-12-31).
 */
function dropStrandedAmount({ inCoin, outCoin }: Readonly<{ inCoin: WalletCoinView; outCoin: WalletCoinView }>, trade: TradeState, setTrade: (trade: TradeState) => void): void {
  if (inCoin.key === trade.pair.in) return;
  setTrade({ ...trade, pair: { in: inCoin.key, out: outCoin.key === inCoin.key ? pairFor(inCoin.key).out : trade.pair.out }, field: EMPTY_TRADE_AMOUNT });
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
  const { text, detail } = splitDiagnostic(wallet.message ?? diagnosticMessage("Your wallet could not load.", { code: "service_unavailable" }));
  return <p className={styles.status} role="alert" data-diagnostic={detail ?? undefined}>{text} <KitButton onClick={onRetry} size="xs">Try again</KitButton></p>;
}

function coinScreenClassName(screen: CoinScreen, outCoin: WalletCoinView, bridgeEnabled: boolean): string | undefined {
  if (screen.kind === "bridge" && bridgeEnabled) return styles.bridgeScreen;
  const isSwap = screen.kind === "pickt" || (screen.kind === "trade" && !presaleOf(outCoin));
  return isSwap ? styles.swapDialog : undefined;
}

/** The check after the coin's name, with the space before it: our coin list's, or the one the wallet read sent. */
function WalletCoinCheck({ coin }: Readonly<{ coin: WalletCoinView }>) {
  const { community, verified } = rowMarks(coin);
  return verified ? <> <VerifiedMark community={community} /></> : null;
}

/** A coin to withdraw. Its balance line is a skeleton while the wallet is read, and absent when there is no read to wait for. */
function CoinPickerRow({ coin, balanceKnown, balancePending, hidden, disabled, onPick }: Readonly<{
  coin: WalletCoinView; balanceKnown: boolean; balancePending: boolean; hidden: boolean; disabled: boolean; onPick: () => void;
}>) {
  const balance = balanceKnown ? (hidden ? HIDDEN_AMOUNT : coinSub(coin, coin.amount)) : balancePending ? <SkeletonText>Balance 0.00</SkeletonText> : null;
  return <ButtonBase className={clsx(styles.lrow, styles.coinRow)} disabled={disabled} onClick={onPick}>
    <CoinMark coin={coin} />
    <span className={styles.t}>
      <b>{coin.name}<WalletCoinCheck coin={coin} /></b>
      {/* A no-break space holds the line when there is no balance to show, so a recovered read does not grow the row. */}
      <span className="num">{balance ?? "\u00a0"}</span>
    </span>
    {balanceKnown && coin.value !== null ? <span className={styles.v}>
      <b className="num">{hidden ? HIDDEN_AMOUNT : coinValue(coin)}</b>
    </span> : null}
  </ButtonBase>;
}

function CoinSheetForm(props: CoinSheetProps & Readonly<{ titleId: string }>) {
  const storedPins = useCoinPins();
  const [browsers, setBrowsers] = useState<Readonly<Record<string, CoinBrowserState>>>({});
  const browser = (mode: string) => ({ state: browsers[mode] ?? EMPTY_COIN_BROWSER, onState: (state: CoinBrowserState) => setBrowsers(current => ({ ...current, [mode]: state })) });
  const hidden = useShellPrefs().amountsHidden;
  const { hasOther } = useAccountWallets();
  const { screen, leaving, trade, setTrade, picked, setPicked, pickCoin, go, back, canBack, returnFocus, dock } = useCoinSteps(props, opensPurchase(props));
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
      setTrade({ pair: { in: saved.in, out: saved.out }, field: typedAmount(saved.text ?? ""), detail: saved.detail === "true", focus: saved.focus || null });
    } catch { /* Ignore a corrupt form snapshot. */ }
  }, props.open);
  const head = (title: string, lead?: string, unseen = false) => (
    <CoinHead canBack={canBack} id={props.titleId} lead={lead} onBack={() => back()} title={title} unseen={unseen} />
  );

  // SUI's 24 h move under its price (R3-20), read only while SUI's own screen is shown.
  const suiPrice = usePrice(screen.kind === "coin" && screen.key === "sui" ? { coin: SUI_COIN_TYPE } : null);

  const balanceKnown = props.wallet.status === "ready";
  const balancePending = walletPending(props.wallet.status);
  // Until the wallet read lands the fee is taken as sponsored, as Home's Swap does: most wallets are, so the
  // "Paid from your SUI" line never shows and then drops, moving the button, when the read says otherwise.
  const wallet = props.wallet.status === "ready" ? props.wallet : { address: null, fee: "sponsored" as const, coins: publicPreferredCoins() };
  const bridge = useBridge();
  // Favourite shortcuts keep their saved order; the browser ranks holdings by USD value.
  const pins = storedPins;
  const coins = pinSort(withPreferredCoins(wallet.coins), pins);
  const coinOf = (key: string): WalletCoinView =>
    coins.find((coin) => coin.key === key) ?? picked.find((coin) => coin.key === key) ??
    extraCoins.find((coin) => coin.key === key) ??
    { key, coinType: key, symbol: key.toUpperCase(), name: key.toUpperCase(), decimals: 9, atoms: ZERO_ATOMS, amount: 0, price: null, value: null, iconUrl: null, round: false, presale: null };

  // Discovery can open a publicly read coin before it is held by this wallet.
  const shown = availableCoinScreen(screen, [...coins, ...picked, ...extraCoins]);
  const selected = tradeView(trade, [...coins, ...extraCoins, ...picked], coinOf);
  const { inCoin, outCoin, purchasePending, onPendingChange } = useTradeCoins(selected.inCoin, selected.outCoin, props.open && screen.kind === "trade");
  usePickerDock(dock, canBack, purchasePending);
  emptyWaitingAmount(outCoin, trade, setTrade);
  if (!balancePending) dropStrandedAmount(selected, trade, setTrade);
  const { field } = selected;
  const withdrawPicker = (): ReactNode => {
    const list = coins.filter((coin) => !balanceKnown || coin.atoms > ZERO_ATOMS || coinPriority(coin.coinType) < preferredCoins().length);
    return (
      <>
        {head("Withdraw")}
        <CoinBrowser coins={list} owned={balanceKnown} load={props.listHoldings} mode="withdraw" {...browser("withdraw")}>{rows => <div className={styles.coinList}>
          {rows.map((coin) => (
            <CoinPickerRow balanceKnown={balanceKnown} balancePending={balancePending} coin={coin} disabled={balanceKnown && coin.atoms === ZERO_ATOMS && !hasOther} hidden={hidden} key={coin.key} onPick={() => { setPicked(current => [...current.filter(each => each.key !== coin.key), coin]); go({ kind: "wd", key: coin.key }); }} />
          ))}
        </div>}</CoinBrowser>
        {list.length === 0 ? <EmptyState icon={<WalletIcon />} compact title="Nothing to withdraw yet">Deposit coins to this wallet first.</EmptyState> : null}
      </>
    );
  };

  const allCoinsScreen = (): ReactNode => {
    // The complete wallet value and count stay independent of its visible page.
    const total = walletTotal(props.wallet.status === "ready" ? props.wallet.value : undefined, coins);
    return (
      <>
        {head("Your coins", balanceKnown ? `${coinCount(props.wallet.status === "ready" ? props.wallet.total ?? coins.length : coins.length)}${hidden ? ` · ${HIDDEN_AMOUNT}` : total === null ? "" : ` · ${dollarsText(total)}`}` : "Sign in to see your coins")}
        {/* The list keeps the read's own order, as the reference does: a coin does not jump away when you pin it. */}
        <AllCoins coins={balanceKnown ? coins : []} hidden={hidden} load={props.listHoldings} browser={browser("all")} onOpen={(key, coin) => { if (coin) setPicked(current => [...current.filter(each => each.key !== key), coin]); go({ kind: "coin", key }); }} pins={pins} />
      </>
    );
  };

  const coinScreen = (shown: Extract<CoinScreen, { kind: "coin" | "wd" }>): ReactNode => {
    const coin = coinOf(shown.key);
    const line = coinPriceLine(coin, coin.key === "sui" ? bpsToPct(suiPrice?.change_24h_bps ?? null) : null);
    // Who the coin is sits in the header; what you hold is the one big figure (§14.2).
    return (
      <>
        <div className={styles.coinTop}>
          {canBack ? (
            <BackButton className={styles.back} onClick={() => back()} />
          ) : null}
          <CoinMark coin={coin} size={44} />
          <div className={styles.t}>
            <h2 id={props.titleId}>{coin.name}</h2>
            <span className="num">
              {line.kind === "text" ? line.text : (
                <>
                  {line.before}
                  <b className={styles[line.tone]}>{line.strong}</b>
                  {line.after}
                </>
              )}
            </span>
          </div>
        </div>
        <CoinBalance coin={coin} hidden={hidden} known={balanceKnown} pending={balancePending} />
        {/* One primary (Trade); moving money in or out is a quiet second line, and the sheet fits this screen. */}
        <div className={styles.acts}>
          <KitButton
            block
            // A sale coin whose sale does not trade yet has no route (R3-30's `not_tradable`).
            disabled={!canTrade(coin)}
            onClick={() => go({ kind: "trade", key: coin.key })}
            size="xl"
            variant="primary"
          >
            <SwapIcon />Trade
          </KitButton>
          <div className={styles.quietActs} data-three={bridge ? "" : undefined}>
            <KitButton size="lg" onClick={() => go({ kind: "dep" })} variant="text"><ArrowDownIcon />Deposit</KitButton>
            <KitButton size="lg" onClick={() => go({ kind: "wd", key: coin.key })} variant="text"><ArrowUpIcon />Withdraw</KitButton>
            {bridge ? <KitButton aria-label="Bridge" size="lg" onClick={() => go({ kind: "bridge" })} variant="text"><BridgeIcon />Bridge</KitButton> : null}
          </div>
        </div>
      </>
    );
  };

  const depositScreen = (fund: boolean): ReactNode => (
    <>
      {head(fund ? "Fund" : "Deposit")}
      <div className={styles.depBody}>
        <DepositAddress address={wallet.address} onCopy={props.onCopy} />
      </div>
      {!props.trading.signedIn ? <KitButton loading={props.trading.sessionPending === true} loadingLabel="Restoring session" onClick={props.trading.onSignIn} size="xl" variant="primary">Sign in to get your address</KitButton> : null}
      {fund ? <KitButton aria-label="Withdraw" onClick={() => go({ kind: "pick", mode: "withdraw" })} size="xl"><ArrowUpIcon />Withdraw</KitButton> : null}
      {fund && bridge ? <KitButton aria-label="Bridge" onClick={() => go({ kind: "bridge" })} size="xl"><BridgeIcon />Bridge</KitButton> : null}
    </>
  );

  // Bridge to Sui: coins from another chain arrive in this Blast wallet.
  // A new Blast session starts a new form (key), so nothing from the last account carries over.
  const bridgeScreen = (): ReactNode => !bridge ? depositScreen(false) : (
    <>
      {head("Bridge")}
      <BridgeScreen
        blastAddress={wallet.address}
        key={wallet.address ?? "signed-out"}
        onSignIn={props.trading.onSignIn}
        signedIn={props.trading.signedIn}
      />
    </>
  );

  const withdrawScreen = (shown: Extract<CoinScreen, { kind: "coin" | "wd" }>): ReactNode => {
    const coin = coinOf(shown.key);
    return (
      <>
        {head(`Withdraw ${coin.symbol}`)}
        <WithdrawForm
          active={props.open}
          leaving={leaving}
          address={wallet.address}
          coin={coin}
          fee={wallet.fee}
          trading={props.trading}
          balanceKnown={balanceKnown}
          balancePending={balancePending}
          onWithdraw={props.onWithdraw}
          suiAtoms={coinOf("sui").atoms}
          draft={props.first.kind === "wd" && props.first.key === shown.key ? props.walletDraft : undefined}
          draftSurface={props.walletDraftSurface}
        />
      </>
    );
  };

  const tradeScreen = (): ReactNode => {
    // OA-48: named for the action that opened it (`Buy KSTL`, `Sell KSTL`, `Trade`); the flip and the picker re-name it at once.
    const sale = presaleOf(outCoin);
    if (sale) return <>
      <CoinHead canBack={canBack} coin={outCoin} id={props.titleId} pending={purchasePending} onBack={() => back()} onChangeCoin={() => go({ kind: "pickt", side: "out" })} title={`Buy $${outCoin.symbol}`} />
      <PresaleForm active={props.open} closes={!props.inline} coin={outCoin} draft={purchaseDrafts[outCoin.key]} onClose={props.onClose} onDraftChange={savePurchaseDraft} onPendingChange={onPendingChange} payCoin={inCoin} sale={sale} />
    </>;
    return (
      <>
        {/* Inline, the card around it shows the title (the Coin board's "Buy {name}"): this one stays for assistive technology and focus return, unseen. */}
        {head(tradeHeading(inCoin, outCoin, trade.focus), undefined, props.inline && !canBack)}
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
          payUnknown={selected.payUnknown}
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
    switch (shown.kind) {
      case "pick": return withdrawPicker();
      case "all": return allCoinsScreen();
      case "coin": return coinScreen(shown);
      case "fund": return depositScreen(true);
      case "dep": return depositScreen(false);
      case "bridge": return bridgeScreen();
      case "wd": return withdrawScreen(shown);
      case "trade": return tradeScreen();
      case "pickt": return tradePickerScreen(shown);
    }
  };
  const fixedFlow = shown.kind === "pickt" || (shown.kind === "trade" && presaleOf(outCoin) !== null);
  return <div className={clsx(styles.screen, styles.reveal, fixedFlow && styles.flow, coinScreenClassName(shown, outCoin, bridge))} data-coin-ready="" data-coin-screen={shown.kind} data-coin-flow={fixedFlow ? "" : undefined} data-sheet-step="">{content()}<WalletFailure onRetry={props.onRetry} open={props.open} wallet={props.wallet} /></div>;
}

/**
 * The All-coins screen's body (R3-10, the design's `allCoinsList`): the
 * favourites as a row across the top — coin and value, nothing more, in pin
 * order — then every coin with its pin, in the wallet read's own order.
 * The list is deliberately *not* reordered by the pins: pinning re-renders
 * it in place, so the row stays where it was and focus stays on the pin that
 * was pressed. Five pinned coins is the limit, so a sixth pin is disabled and
 * says why.
 */
export function AllCoins({
  coins,
  pins,
  hidden,
  onOpen,
  load,
  browser,
}: Readonly<{ coins: readonly WalletCoinView[]; pins: readonly string[]; hidden: boolean; onOpen: (key: string, coin?: WalletCoinView) => void; load?: HoldingsLoader; browser?: Readonly<{ state: CoinBrowserState; onState: (state: CoinBrowserState) => void }> }>) {
  const [state, onState] = useState(EMPTY_COIN_BROWSER);
  const { hideSmallBalances } = useShellPrefs();
  const full = pins.length >= PIN_MAX;
  const pinnedKeys = new Set(pins);
  const favourites = pinSort(coins, pins).filter((coin) => pinnedKeys.has(coin.key) && (!hideSmallBalances || !isSmallBalance(coin.atoms, coin.metadataAvailable === false ? null : coin.decimals, coin.coinType)));
  const value = (coin: WalletCoinView) => (hidden ? HIDDEN_AMOUNT : coinValue(coin));
  return (
    <div>
      {favourites.length > 0 ? (
        <div aria-label="Pinned coins" className={styles.coinFavs} role="group">
          {favourites.map((coin) => (
            <ButtonBase
              aria-label={`${coin.name}, ${value(coin)}`}
              className={styles.coinFav}
              key={coin.key}
              onClick={() => onOpen(coin.key, coin)}
            >
              <CoinMark coin={coin} />
              <span>
                <b>{coin.symbol}</b>
                <span className="num">{value(coin)}</span>
              </span>
            </ButtonBase>
          ))}
        </div>
      ) : null}
      <p className={styles.coinSec}>All coins</p>
      <CoinBrowser coins={coins} load={load} mode="all" {...(browser ?? { state, onState })}>{rows => <div className={styles.coinList}>
        {rows.map((coin) => {
          const pinned = pinnedKeys.has(coin.key);
          const label = pinLabel(coin.name, pinned, full);
          return (
            <div className={clsx(styles.coinPinrow, pinned && styles.on)} key={coin.key}>
              <ButtonBase className={clsx(styles.lrow, styles.coinRow)} onClick={() => onOpen(coin.key, coin)}>
                <CoinMark coin={coin} />
                <span className={styles.t}>
                  <b>{coin.name}<WalletCoinCheck coin={coin} /></b>
                  <span className="num">{hidden ? HIDDEN_AMOUNT : coinSub(coin, coin.amount)}</span>
                </span>
                <span className={styles.v}>
                  <b className="num">{value(coin)}</b>
                </span>
                {/* OA-24: no chevron here; the pin is the row's trailing control, and a chevron before it read as a second action. */}
              </ButtonBase>
              <IconButton
                aria-label={label}
                aria-pressed={pinned}
                className={styles.coinPin}
                data-coin-pin=""
                disabled={!pinned && full}
                onClick={() => toggleCoinPin(coin.key)}
                size="sm"
                title={label}
                tone="muted"
              >
                <PinIcon />
              </IconButton>
            </div>
          );
        })}
      </div>}</CoinBrowser>
    </div>
  );
}

function CoinHead({
  id,
  title,
  lead,
  canBack,
  onBack,
  coin,
  onChangeCoin,
  pending = false,
  unseen = false,
}: Readonly<{ id: string; title: string; lead?: string; canBack: boolean; onBack: () => void; coin?: WalletCoinView; onChangeCoin?: () => void; pending?: boolean; unseen?: boolean }>) {
  return (
    <div className={unseen ? "sr-only" : styles.head}>
      {canBack ? (
        <BackButton className={styles.back} disabled={pending} onClick={onBack} />
      ) : null}
      <div className={styles.headText}>
        <h2 className="k-title" id={id}>{title}</h2>
        {coin ? <DisclosureButton aria-label="Change receiving coin" className={styles.receivingCoin} disabled={pending} onClick={onChangeCoin} type="button"><CoinMark coin={coin} size={28} /><span>{coin.name}</span><PresaleBadge /></DisclosureButton> : null}
        {lead ? <p className={styles.lead}>{lead}</p> : null}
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

/** The balance a withdrawal can spend: a skeleton while it is read (the swap screen's rule), nothing when the read failed (Retry balance says what to do). */
function WithdrawAvailable({ coin, known, pending }: Readonly<{ coin: WalletCoinView; known: boolean; pending: boolean }>) {
  const hidden = useShellPrefs().amountsHidden;
  if (!known) return pending ? <span>Available <SkeletonLine label="Checking balance" /></span> : null;
  return <span>Available {hidden ? HIDDEN_AMOUNT : coinAmt(coin, coin.amount)}</span>;
}

function coinAtBalance(coin: WalletCoinView, balance: WalletCoinBalance) {
  if (balance.status !== "ready") return coin;
  return { ...coin, atoms: balance.atoms, amount: atomsValue(balance.atoms, coin.decimals) ?? 0 };
}

type WithdrawListing = Readonly<{ known: boolean; pending: boolean; gas: bigint }>;

function withdrawFunding(selectedCoin: WalletCoinView, balance: WalletCoinBalance, gasBalance: WalletCoinBalance, separateGas: boolean, listing: WithdrawListing | null, enabled: boolean) {
  const retryBalance = balance.status === "unavailable" ? balance.retry : null;
  const retryGas = separateGas && gasBalance.status === "unavailable" ? gasBalance.retry : null;
  const coin = coinAtBalance(selectedCoin, balance);
  return {
    coin,
    balanceKnown: listing?.known ?? balance.status === "ready",
    // Signed out there is no read to wait for, so nothing is drawn as pending.
    balancePending: enabled && (listing ? listing.pending : balance.status === "loading"),
    gasKnown: listing !== null || !separateGas || gasBalance.status === "ready",
    gas: listing?.gas ?? (gasBalance.status === "ready" ? gasBalance.atoms : coin.atoms),
    retryBalance: retryBalance ?? retryGas,
  };
}

function useWithdrawBalances(selectedCoin: WalletCoinView, fee: SocialTransferFee, address: string | null, enabled: boolean, listing: WithdrawListing | null) {
  const separateGas = fee === "wallet" && selectedCoin.coinType !== USDC_COIN_TYPE && selectedCoin.coinType !== SUI_COIN_TYPE;
  const exact = enabled && listing === null;
  const balance = useWalletCoinBalance(address, selectedCoin.coinType, exact);
  const gasBalance = useWalletCoinBalance(address, SUI_COIN_TYPE, exact && separateGas);
  return withdrawFunding(selectedCoin, balance, gasBalance, separateGas, listing, enabled);
}

function withdrawLabel(check: ReturnType<typeof withdrawCheck>, funded: boolean, checking: boolean) {
  if (checking) return "Check withdrawal";
  return funded ? check.label : "Withdraw";
}

/**
 * `known` is false until the wallet read lands: who pays is not promised before it is known. A loading read
 * holds the line with a placeholder; with no wallet to read (a visitor, a failed read) the line is gone.
 */
function WithdrawTerms({ coinType, fee, known, pending }: Readonly<{ coinType: string; fee: SocialTransferFee; known: boolean; pending: boolean }>) {
  const value = coinType === USDC_COIN_TYPE ? "Free" : known ? (fee === "sponsored" ? "Paid by Blast" : "Paid from your SUI") : pending ? <SkeletonText>Paid by Blast</SkeletonText> : null;
  return (
    <dl className={styles.terms}>
      {value === null ? null : <div>
        <dt>Network fee</dt>
        <dd>{value}</dd>
      </div>}
      <div>
        <dt>Arrives</dt>
        <dd>In a few seconds</dd>
      </div>
    </dl>
  );
}

function WithdrawAmount({ id, coin, details, amount, refused, value, locked, balanceKnown, balancePending, amountRef, onAmount, onMax }: Readonly<{
  id: string;
  coin: WalletCoinView;
  details: CoinDetails;
  amount: string;
  refused: boolean;
  value: string;
  locked: boolean;
  balanceKnown: boolean;
  balancePending: boolean;
  amountRef: React.RefObject<HTMLInputElement | null>;
  onAmount: (value: string) => void;
  onMax: () => void;
}>) {
  const usdc = coin.key === "usdc";
  const unit = <span className={styles.amtUnit}><CoinIdentity coin={coin} compact showName={false} /></span>;
  if (details !== "known") return (
    <div aria-live="polite" className={styles.amt}>
      <div className={styles.amtTop}><span>Amount</span></div>
      <div className={styles.amtRow}><output className={styles.amtVal}>{UNTYPED_AMOUNT[details].amount}</output>{unit}</div>
      <div className={styles.amtFoot}><span>{UNTYPED_AMOUNT[details].note}</span></div>
    </div>
  );
  return (
    <div className={styles.amt}>
      <div className={styles.amtTop}>
        <label htmlFor={`${id}-amount`}>Amount</label>
        <KitButton disabled={!balanceKnown || locked} onClick={onMax} size="xs">Max</KitButton>
      </div>
      <div className={styles.amtRow}>
        {usdc ? <span className={styles.cur}>$</span> : null}
        <AmountFit value={amount}>
          <FieldBoxInput
            line
            autoComplete="off"
            data-coin-focus=""
            aria-invalid={refused || undefined}
            disabled={locked}
            id={`${id}-amount`}
            inputMode="decimal"
            {...decimalFieldProps(onAmount)}
            placeholder="0"
            ref={amountRef}
            value={amount}
          />
        </AmountFit>
        {usdc ? null : unit}
      </div>
      <div className={styles.amtFoot}>
        <span>{value}</span>
        <WithdrawAvailable coin={coin} known={balanceKnown} pending={balancePending} />
      </div>
    </div>
  );
}

function withdrawDestinationState(coin: WalletCoinView, check: ReturnType<typeof withdrawCheck>, funding: ReturnType<typeof useOtherWalletFunds>, canSwitch: boolean, hidden: boolean) {
  if (check.bad) {
    return { bad: !canSwitch, message: canSwitch ? "Switch accounts to withdraw to this address." : check.message };
  }
  const other = funding.funds;
  if (!other || hidden || amountsUnknown(coin) || check.atoms === null || check.atoms <= other.atoms) return { bad: false, message: check.message };
  const available = groupDigits(exactText({ n: other.atoms, scale: coin.decimals }));
  return { bad: false, message: `${funding.name} has ${available} ${coin.symbol}.` };
}

function useWithdrawWalletFunding({ address, coin, details, amount, to, touched, check, enabled, locked, surface, balanceKnown }: Readonly<{
  address: string | null;
  coin: WalletCoinView;
  details: CoinDetails;
  amount: string;
  to: string;
  touched: boolean;
  check: ReturnType<typeof withdrawCheck>;
  enabled: boolean;
  locked: boolean;
  surface?: string;
  balanceKnown: boolean;
}>) {
  const shortage = check.atoms !== null && check.atoms > coin.atoms;
  const ownRecipient = check.recipientValid && check.bad;
  const canCheck = enabled && !locked && !!surface && balanceKnown && check.recipientValid
    && (shortage || (ownRecipient && check.atoms !== null && check.atoms > ZERO_ATOMS));
  const funding = useOtherWalletFunds(address, coin.coinType, canCheck);
  const qualifies = (funds: NonNullable<typeof funding.funds>) => withdrawCheck({
    coin: { ...coin, atoms: funds.atoms }, amountText: amount, to, touched, fee: "sponsored", own: funds.address, suiAtoms: ZERO_ATOMS, details,
  }).ready;
  const canSwitch = funding.funds !== null && qualifies(funding.funds);
  return { funding, qualifies, canSwitch };
}

/** A withdrawal that may still land, and the wallet it left: only that one can ask after it. */
type PendingAsk = Readonly<{ address: string; ask: WithdrawAsk; attempt: SentWithdrawal }>;
const pendingOf = (pending: PendingAsk | null, address: string | null) => (pending?.address === address ? pending : null);

/** What the form asks for as it stands; null while its amount is none. */
const typedAsk = (coin: WalletCoinView, atoms: bigint | null, to: string): WithdrawAsk | null => (atoms === null ? null : { coin, atoms, recipient: canonicalRecipient(to) });

/** What a press on Withdraw agrees to: changed under the finger, it sends nothing. */
const askTerms = (ask: WithdrawAsk | null, address: string | null, fee: SocialTransferFee, checking: boolean) =>
  [address, ask?.coin.coinType, ask?.atoms, ask?.recipient, fee, checking].join(" ");

function WithdrawForm({
  active,
  leaving,
  coin: selectedCoin,
  fee,
  address,
  suiAtoms,
  trading,
  balanceKnown: listingKnown,
  balancePending: listingPending,
  onWithdraw,
  draft,
  draftSurface,
}: Readonly<{
  active: boolean;
  /** Another screen is on its way in. */
  leaving: boolean;
  coin: WalletCoinView;
  fee: SocialTransferFee;
  address: string | null;
  suiAtoms: bigint;
  trading: CoinSheetTrading;
  balanceKnown: boolean;
  /** The wallet listing is still being read (a failed read is not pending). */
  balancePending: boolean;
  onWithdraw: CoinSheetProps["onWithdraw"];
  draft?: WalletActionDraft;
  draftSurface?: string;
}>) {
  const id = useId();
  const enabled = active && trading.signedIn && !trading.sessionPending;
  const hidden = useShellPrefs().amountsHidden;
  const listing = trading.walletAddress === undefined ? { known: listingKnown, pending: listingPending, gas: suiAtoms } : null;
  const { coin: detailed, details, retry: retryDetails } = useCoinDetails(selectedCoin, active);
  const { coin, balanceKnown, balancePending, gasKnown, gas, retryBalance } = useWithdrawBalances(detailed, fee, address, enabled, listing);
  const [amount, setAmount] = useState(draft?.amount ?? "");
  const [to, setTo] = useState(draft?.recipient ?? "");
  const [pending, setPending] = useState<PendingAsk | null>(null);
  const unconfirmed = pendingOf(pending, address);
  useSignInDraft(`coins:withdraw:${coin.key}`, !trading.signedIn ? { amount, to } : null, (saved) => {
    setAmount(saved.amount ?? "");
    setTo(saved.to ?? "");
  }, active);
  const [touched, setTouched] = useState(false);
  const typeAmount = (text: string) => {
    setAmount(groupedText(text));
    setTouched(true);
  };
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const pressOf = useFormPress(active && !leaving, address);
  const [failed, setFailed] = useState<string | null>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const check = withdrawCheck({ coin, amountText: amount, to, touched, fee, own: address ?? "", suiAtoms: gas, details });
  useEffect(() => {
    return focusAfterDelay(() => amountRef.current, 60, { preventScroll: true });
  }, []);
  const funded = balanceKnown && gasKnown;
  const checking = unconfirmed !== null;
  const canSend = checking || (funded && check.ready);
  const locked = busy || checking;
  const funding = useWithdrawWalletFunding({
    address, coin, details, amount, to, touched, check, enabled, locked, surface: draftSurface, balanceKnown,
  });
  const destination = withdrawDestinationState(coin, check, funding.funding, funding.canSwitch, hidden);
  const label = withdrawLabel(check, funded, checking);
  const ask = unconfirmed?.ask ?? typedAsk(coin, check.atoms, to);
  const action = authenticatedAction(trading, label, "Sign in to withdraw", !canSend, busy);
  const send = async () => {
    if (!active || trading.sessionPending || sending.current) return;
    if (!trading.signedIn) return trading.onSignIn();
    if (!canSend || busy) return;
    if (ask === null) return;
    sending.current = true;
    setBusy(true);
    setFailed(null);
    const done = await onWithdraw(ask, pressOf(), unconfirmed?.attempt).catch((error: unknown) => {
      setFailed(publicErrorMessage(error, "Withdrawal could not be confirmed. Try again to check it.", "execution_unconfirmed"));
      return unconfirmed?.attempt ?? false;
    }).finally(() => {
      sending.current = false;
    });
    setPending(typeof done === "object" && address !== null ? { address, ask, attempt: done } : null);
    setBusy(done === true);
  };
  const withdrawActions = <WithdrawActions
    action={action}
    terms={askTerms(ask, address, fee, checking)}
    busy={busy}
    restoringSession={trading.sessionPending === true}
    checking={checking}
    details={details}
    retryDetails={retryDetails}
    retryBalance={retryBalance}
    failed={failed}
    onSend={() => void send()}
  />;
  return (
    <>
      <WithdrawAmount
        id={id}
        coin={coin}
        details={details}
        amount={amount}
        refused={check.refused}
        value={check.value}
        locked={locked}
        balanceKnown={balanceKnown}
        balancePending={balancePending}
        amountRef={amountRef}
        onAmount={typeAmount}
        onMax={() => { setAmount(groupDigits(exactText({ n: maxWithdrawAtoms(coin, fee), scale: coin.decimals }))); setTouched(true); }}
      />
      <WithdrawDestination
        id={id}
        to={to}
        locked={locked}
        bad={destination.bad}
        message={trading.signedIn ? destination.message : "Sign in to withdraw"}
        onResolved={setTo}
        onChange={(value) => {
          setTo(value);
          setTouched(true);
        }}
      />
      <WithdrawTerms coinType={coin.coinType} fee={fee} known={address !== null} pending={listingPending} />
      <TradeDock docked>
        <div className={styles.withdrawEnd}>
          <WalletFundingSwitch reason={withdrawSwitchReason(coin, check.atoms)} draft={{ screen: { kind: "wd", key: coin.key }, coins: [coin], amount, recipient: to }}
            funding={funding.funding} qualifies={funding.qualifies} surface={draftSurface} fallback={withdrawActions} />
        </div>
      </TradeDock>
    </>
  );
}

function WithdrawActions({
  action,
  terms,
  busy,
  restoringSession,
  checking,
  details,
  retryDetails,
  retryBalance,
  failed,
  onSend,
}: Readonly<{
  action: ReturnType<typeof authenticatedAction>;
  /** The withdrawal a press sends: one that began on another sends nothing. */
  terms: string;
  busy: boolean;
  restoringSession: boolean;
  checking: boolean;
  /** While these did not load the button loads them again. */
  details: CoinDetails;
  retryDetails: () => void;
  retryBalance: (() => void) | null;
  failed: string | null;
  onSend: () => void;
}>) {
  const working = checking ? "Asking Sui…" : "Sending";
  return (
    <>
      {retryBalance && !checking ? <KitButton onClick={retryBalance} size="xs">Retry balance</KitButton> : null}
      {failed ? <p className={styles.status} role="alert">{failed}</p> : null}
      {/* The phase stays in words beside the ring; a session read keeps the resting label's width. */}
      <MainAction block={action.disabled && !restoringSession ? { reason: action.label, fix: details === "failed" ? retryDetails : undefined } : null} onPress={onSend} terms={terms} verb={action.label}
        waiting={restoringSession && "Restoring session"} working={busy ? working : null} />
    </>
  );
}

function WithdrawDestination({ id, to, locked, bad, message, onChange, onResolved }: Readonly<{
  id: string;
  to: string;
  locked: boolean;
  bad: boolean;
  message: string;
  onChange: (value: string) => void;
  onResolved: (address: string) => void;
}>) {
  const destination = useSuiAddressLookup(to, onResolved);
  const badAddress = destination.name ? destination.error !== null : bad;
  return (
    <div className={styles.field}>
      <label htmlFor={`${id}-to`}>To</label>
      <FieldBox element="div">
        <FieldBoxInput
          aria-describedby={`${id}-msg`}
          aria-invalid={badAddress || undefined}
          autoCapitalize="off"
          autoComplete="off"
          disabled={locked}
          id={`${id}-to`}
          onBlur={(event) => destination.lookup(event.currentTarget.value)}
          onChange={(event) => {
            destination.invalidate();
            onChange(event.target.value);
          }}
          onKeyDown={destination.onKeyDown}
          placeholder={SUI_ADDRESS_PLACEHOLDER}
          spellCheck={false}
          value={to}
        />
      </FieldBox>
      <span aria-live="polite" className={clsx(styles.msg, badAddress && styles.bad)} id={`${id}-msg`}>
        <WithdrawAddressMessage destination={destination} fallback={destination.refusal ?? message} />
      </span>
      <span className="sr-only" role="status">{destination.confirmation}</span>
    </div>
  );
}

function WithdrawAddressMessage({ destination, fallback }: Readonly<{ destination: ReturnType<typeof useSuiAddressLookup>; fallback: string }>) {
  if (destination.status === "pending") return <LoadingIndicator label={SUI_NAME_LOOKUP_LABEL} />;
  if (destination.error) return <DiagnosticText message={destination.error} />;
  return destination.name ? "Press Enter or leave the field to look up the name." : fallback;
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
  // Never an amount of one coin beside the name of another, not even while the wallet is read.
  const payUnknown = inCoin.key !== trade.pair.in;
  return { inCoin, outCoin, payUnknown, field: payUnknown ? EMPTY_TRADE_AMOUNT : trade.field };
}

/** The trade pair of the opening screen; navigation retains later edits. */
function initialTrade(screen: CoinScreen): TradeState {
  const pair = screen.kind === "trade" ? { in: screen.key, out: screen.out ?? pairFor(screen.key).out } : pairFor("usdc");
  const field = screen.kind === "trade" && screen.amount ? typedAmount(screen.amount) : EMPTY_TRADE_AMOUNT;
  return { pair, field, detail: false, focus: screen.kind === "trade" ? screen.focus ?? null : null };
}

/** The wallet is still being read (or made): its balances show as skeletons, not as nothing. */
function walletPending(status: string): boolean {
  return status === "loading" || status === "creating";
}

/**
 * The coin's holding: the amount and its dollars, only for a balance that was read (never a dash or $0.00 for an
 * unread wallet), skeletons while it is, nothing once the read failed.
 */
function CoinBalance({ coin, hidden, known, pending }: Readonly<{ coin: WalletCoinView; hidden: boolean; known: boolean; pending: boolean }>) {
  if (!known) {
    return (
      <div className={styles.coinBal}>
        <b className="num">{pending ? <SkeletonText>0.00 {coin.symbol}</SkeletonText> : null}</b>
        {pending ? <span className="num"><SkeletonText>$0.00</SkeletonText></span> : null}
      </div>
    );
  }
  return (
    <div className={styles.coinBal}>
      <b className="num">{hidden ? HIDDEN_AMOUNT : coinAmt(coin, coin.amount)}</b>
      {hidden ? <span className="num">{HIDDEN_AMOUNT}</span> : coin.value === null ? null : <span className="num">{cents(coin.value)}</span>}
    </div>
  );
}
