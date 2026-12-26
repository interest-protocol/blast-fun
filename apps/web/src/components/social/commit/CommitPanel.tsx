"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";

import { atomsText, atomsValue, qty } from "@blast/core/web/format.ts";
import type { CommitBlocker } from "@blast/core/web/contracts/commit.ts";
import { coinMoney, commitAmounts, commitRefusal, commitTerms, sanitizeAmount, toAtoms, walletRoom, type CommitInput, type CommitPayCoin, type CommitRefusal, type CommitSale, type CommitViewer } from "@blast/core/modules/social/commit/quote.ts";

import { AmountPresets } from "#web/components/blast-ui/blocks/coin/AmountPresets.tsx";
import { TradeBalance } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { quoteRows } from "#web/components/blast-ui/blocks/coin/quote-rows.tsx";
import { AmountField } from "#web/components/blast-ui/kit/Field.tsx";
import { SteadyForm } from "#web/components/blast-ui/kit/SteadyForm.tsx";
import { FormSection, TransactionForm, type FormFact, type TransactionFormProps } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import type { AmountPick } from "#web/components/blast-ui/preset-prefs.ts";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import { balanceFigure } from "#web/lib/market-format.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { coinTypeName, withPreferredCoins, maxWithdrawAtoms, type WalletCoinView } from "../coins/coin-model";
import { coinQuoteFacts, usdText } from "../coins/swap-model";
import { useWalletCoinBalance, type WalletCoinBalance } from "../coins/use-wallet-coin-balance";
import { checkThesis } from "../post/thesis-check.ts";
import { ThesisCard, ThesisCardTitle, ThesisField } from "../post/ThesisBox.tsx";
import { WHY_TEXT_MESSAGES } from "../post/why-client";
import { presaleViewerQuery } from "../queries";
import { useSignInDraft } from "../sign-in-draft";
import { useSocialViewer } from "../SignInGate";
import { parseAtoms, sellPresetAtoms, typedPreset } from "../trade/trade-ticket.ts";
import { isOffered } from "../trades/trade-quote-view";
import { commitButton, type CommitButton } from "./commit-button.ts";
import type { CommitPhase } from "./commit-flow";
import { CHECKING_LAST_BUY } from "./commit-input";
import { fundedPaymentInput, saleQuoteCoin } from "./commit-payment";
import { ownCommitment, type CommitSaleRead } from "./commit-view";
import { commitDock, panelClass, type CommitPlace } from "./commit-place.tsx";
import { AllocationOutput, DollarLine, OtherCoin } from "./CommitFormParts.tsx";
import { CommitPendingNotice } from "./CommitPendingNotice";
import { PaymentCoinSelector } from "./PaymentCoinSelector";
import { HeldCommitment } from "./HeldCommitment.tsx";
import { moneyNote, pageFormRows, presaleDetails, presaleFacts, saleCoin } from "./presale-rows.tsx";
import { useCommitSwap } from "./use-commit-swap";
import { useRefusal } from "./use-refusal.ts";
import { useWhileActive } from "./use-while-active.ts";

/**
 * The one form that buys into a presale: over a post, in the coin window and on the presale's own page. It is a
 * `TransactionForm`, as every form that builds a transaction: what you pay and get, what you already committed, your
 * thesis, the terms as rows, and one button that says why it cannot go yet.
 *
 * Commitment terms come from `commit/quote.ts`; a payment in another coin counts the swap's guaranteed minimum.
 * An amount the form refuses points its field at the button that says why, so a screen reader hears it on the field.
 */

export type CommitBlastInput = Readonly<{
  payWith: CommitPayCoin;
  /** What leaves the wallet, in the pay coin. */
  pay: number;
  usd: number;
  /** The commitment in the sale's own coin. */
  quote: number;
  /** The why, trimmed; empty means none. */
  why: string;
  swapQuoteId?: string;
  quoteAtoms?: string;
  paymentSymbol?: string;
  /** A routed payment's exact input, the swap quote's `amount_in`, in the paying coin's atoms. */
  paymentAtoms?: string;
  paymentDecimals?: number;
}>;

export type CommitDraft = Readonly<{ coinType: string; amount: string; why: string; paymentCoin?: WalletCoinView }>;

export type CommitPanelProps = Readonly<{
  /** The sale as it was read: its coin, its terms and who may buy. */
  detail: CommitSaleRead;
  sale: CommitSale;
  viewer: CommitViewer;
  walletCoins?: readonly WalletCoinView[];
  walletCoinsState?: "loading" | "unavailable" | "ready";
  initialPayCoin?: string;
  initialPaymentCoin?: WalletCoinView;
  draft?: CommitDraft;
  onDraftChange?: (draft: CommitDraft) => void;
  /** The way to the presale's own page was taken: the window around the form closes. */
  onDetails?: () => void;
  walletFee?: "wallet" | "sponsored";
  walletAddress?: string | null;
  /** Why blasting is off, for reasons that do not depend on the pay coin. */
  blockers: readonly CommitBlocker[];
  nowMs: number;
  /** Starts the commit. The panel shows the phase and any refusal it answers. */
  onBlast: (input: CommitBlastInput, onPhase: (phase: CommitPhase) => void) => Promise<Readonly<{ ok: true; digest?: string; pending?: string } | { ok: false; message?: string; cancelled?: true }>>;
  /** "Add SUI": the Deposit sheet for that coin. */
  onDeposit: (coin: CommitPayCoin) => void;
  /** Reads the sale and what the viewer brings to it again, under the form as it stands. */
  onReadAgain?: () => void;
  /** That read is on its way. */
  readingAgain?: boolean;
  /** The dialog's handle on the amount field, so the sheet can focus it on open. */
  amountRef?: RefObject<HTMLInputElement | null>;
  /** Set where the coin being bought can be changed from the form. */
  onChangeCoin?: () => void;
  place?: CommitPlace;
  active?: boolean;
  /** Over the form, and scrolling with it: how far the raise is. */
  summary?: ReactNode;
}>;

const BUSY_LABEL: Readonly<Record<CommitPhase, string>> = {
  preparing: "Preparing your buy…",
  signing: "Confirm in your wallet",
  executing: "Buying…",
  checking: CHECKING_LAST_BUY,
};

function whyValidationMessage(why: string): string | null {
  const { problem } = checkThesis(why);
  return problem && WHY_TEXT_MESSAGES[problem];
}

function initialSwapType(quoteType: string, coin: string | undefined): string | null {
  return coin && coin !== quoteType ? coin : null;
}

/** What the wallet can pay with now: the fresh balance less the SUI a wallet-paid fee needs. Null until it is verified. */
function spendableAtoms(coin: WalletCoinView | null, balance: WalletCoinBalance, fee: CommitPanelProps["walletFee"]): bigint | null {
  return coin && balance.status === "ready" ? maxWithdrawAtoms({ ...coin, atoms: balance.atoms }, fee === "sponsored" ? "sponsored" : "wallet") : null;
}

/** The sealed swap a payment in another coin goes with. Null without one that still holds: the order would spend the sale's own coin instead. */
function swapOrder({ quote, ready }: Pick<ReturnType<typeof useCommitSwap>, "quote" | "ready">, coin: WalletCoinView | null) {
  if (!ready || !coin || !quote?.quote_id || quote.min_out === null || quote.amount_in === null || !isOffered(quote, Date.now())) return null;
  return { swapQuoteId: quote.quote_id, quoteAtoms: quote.min_out, paymentSymbol: coin.symbol, paymentAtoms: quote.amount_in, paymentDecimals: coin.decimals };
}

/** Counts each change of person or wallet, so a press that began before one never commits, not even once the first is back. */
function useViewerChanges(viewer: string): number {
  const [seen, setSeen] = useState({ viewer, changes: 0 });
  if (seen.viewer !== viewer) setSeen({ viewer, changes: seen.changes + 1 });
  return seen.changes;
}

function initialPayment(quoteCoin: WalletCoinView, coins: readonly WalletCoinView[], options: Pick<CommitPanelProps, "draft" | "initialPayCoin" | "initialPaymentCoin">) {
  const type = options.draft?.coinType ?? options.initialPayCoin;
  const amount = options.draft?.amount;
  const known = coins.find((each) => each.coinType === type) ?? options.draft?.paymentCoin ?? options.initialPaymentCoin;
  const coin = type === quoteCoin.coinType ? quoteCoin : known?.coinType === type ? known : undefined;
  const atoms = coin && amount ? parseAtoms(amount, coin.decimals) : null;
  return { type: type ?? coin?.coinType, amount: amount !== undefined ? coin && atoms !== null ? atomsText(atoms, coin.decimals) : amount : null };
}

function selectedPaymentCoin(type: string | null, coins: readonly WalletCoinView[], picked: WalletCoinView | null, accepted: WalletCoinView): WalletCoinView | null {
  if (type === null) return null;
  const held = coins.find(coin => coin.coinType === type);
  if (held) return held;
  if (picked?.coinType === type) return picked;
  return { ...accepted, coinType: type, key: type, symbol: coinTypeName(type), name: "Payment coin unavailable", metadataAvailable: false, price: null, atoms: 0n, amount: 0 };
}

type CommitFieldsOptions = Pick<CommitPanelProps, "sale" | "draft" | "initialPayCoin" | "initialPaymentCoin" | "onDraftChange"> & Readonly<{
  quoteCoin: WalletCoinView;
  walletCoins: readonly WalletCoinView[];
  signedIn: boolean;
  active: boolean;
  busy: boolean;
}>;

function useCommitFields({ sale, quoteCoin, walletCoins, signedIn, active, busy, draft, initialPayCoin, initialPaymentCoin, onDraftChange }: CommitFieldsOptions) {
  const initial = initialPayment(quoteCoin, walletCoins, { draft, initialPayCoin, initialPaymentCoin });
  const [swapType, setSwapType] = useState<string | null>(() => initialSwapType(quoteCoin.coinType, initial.type));
  const [pickedCoin, setPickedCoin] = useState<WalletCoinView | null>(draft?.paymentCoin ?? initialPaymentCoin ?? null);
  const swapCoin = selectedPaymentCoin(swapType, withPreferredCoins(walletCoins), pickedCoin, quoteCoin);
  // The box holds only what the person typed (or their own draft): no default amount, so typing never joins one (#1012).
  const [typed, setTypedState] = useState(initial.amount ?? "");
  const [why, setWhyState] = useState(draft?.why ?? "");
  const saveDraft = (patch: Partial<CommitDraft>) => onDraftChange?.({
    coinType: swapType ?? quoteCoin.coinType, amount: typed, why,
    paymentCoin: swapCoin?.metadataAvailable !== false ? swapCoin ?? undefined : undefined,
    ...patch,
  });
  const setTyped = (value: string) => {
    setTypedState(value);
    saveDraft({ amount: value });
  };
  const setWhy = (value: string) => { setWhyState(value); saveDraft({ why: value }); };
  useSignInDraft(`commit:fields:${sale.presaleId}`, !signedIn ? { payWith: sale.quoteCoin, typed, why, swapType: swapType ?? "" } : null, (saved) => {
    if (saved.payWith !== sale.quoteCoin) return;
    setSwapType(saved.swapType || null);
    setTypedState(saved.typed ?? "");
    setWhyState(saved.why ?? "");
    onDraftChange?.({ coinType: saved.swapType || quoteCoin.coinType, amount: saved.typed ?? "", why: saved.why ?? "" });
  }, active);

  const selectPayment = (coin: WalletCoinView) => {
    const type = coin.coinType;
    if (busy || type === (swapType ?? quoteCoin.coinType)) return false;
    setSwapType(type === quoteCoin.coinType ? null : type);
    setTypedState("");
    setPickedCoin(coin);
    saveDraft({ coinType: type, amount: "", paymentCoin: coin });
    return true;
  };
  return { swapCoin, routed: swapType !== null, typed, setTyped, why, setWhy, selectPayment };
}

type CommitPaymentOptions = Pick<CommitPanelProps, "walletAddress" | "walletCoinsState" | "walletFee"> & Readonly<{
  direct: CommitInput;
  swapCoin: WalletCoinView | null;
  quoteCoin: WalletCoinView;
  routed: boolean;
  active: boolean;
  busy: boolean;
  walletExpected: boolean;
  signedIn: boolean;
}>;

function applyExactCommitBalance(direct: CommitInput, payBase: WalletCoinView, balance: WalletCoinBalance, routed: boolean) {
  // The same verified balance drives the label, presets, Max and validation.
  const payCoin = balance.status === "ready"
    ? { ...payBase, atoms: balance.atoms, amount: atomsValue(balance.atoms, payBase.decimals) ?? 0 }
    : payBase;
  const directInput = balance.status === "ready" && !routed
    ? { ...direct, viewer: { ...direct.viewer, quoteCoin: direct.sale.quoteCoin, quoteBalance: payCoin.amount } }
    : direct;
  return { payCoin, directInput };
}

function exceedsSpendable(amount: bigint | null, spendable: bigint | null): boolean {
  return spendable !== null && amount !== null && amount > spendable;
}

function useCommitPayment({ direct, swapCoin, quoteCoin, routed, active, busy, walletExpected, signedIn, walletAddress, walletCoinsState, walletFee }: CommitPaymentOptions) {
  const payBase = swapCoin ?? quoteCoin;
  const balance = useWalletCoinBalance(walletAddress, payBase.coinType, active && walletExpected, walletCoinsState === "loading");
  const { payCoin, directInput } = applyExactCommitBalance(direct, payBase, balance, routed);

  const allocationUsed = signedIn && commitRefusal(directInput) === "allocation_used";
  const canQuote = active && walletExpected && !allocationUsed;
  const scope = `${direct.sale.presaleId}:mainnet:${walletAddress ?? ""}`;
  const payment = useCommitSwap(swapCoin, quoteCoin, direct.typed, busy, canQuote, undefined, scope);
  // An amount over the balance still says what it would buy.
  const quotedAtoms = payment.ready || payment.state === "insufficient-balance" ? payment.quote?.min_out ?? null : null;
  const input = routed ? fundedPaymentInput(directInput, quotedAtoms, quoteCoin.decimals) : directInput;
  const inputAtoms = routed ? payment.atoms : parseAtoms(direct.typed, quoteCoin.decimals);
  const insufficient = exceedsSpendable(inputAtoms, spendableAtoms(payBase, balance, walletFee));
  const refusal = commitRefusal(input) ?? (!routed && insufficient ? "insufficient" : null);
  return { balance, payCoin, allocationUsed, payment, input, amounts: commitAmounts(input), insufficient, refusal };
}

const noToken = async () => null;

/**
 * What the viewer has in the sale: the one read its page shows too, raised by every buy the moment it goes in. The
 * host reads it with the sale's facts and after each buy, so the form only listens. Null before it is there.
 */
function useOwnCommitment(sale: CommitSale, member: boolean, active: boolean): ReturnType<typeof ownCommitment> | null {
  const { getAccessToken } = useSocialViewer();
  const { data } = useQuery({ ...presaleViewerQuery(getAccessToken ?? noToken, [sale.presaleId]), enabled: false }, useAppQueryClient());
  const entry = useWhileActive(data?.presales[sale.presaleId], active);
  return member && entry ? ownCommitment(sale, entry) : null;
}

const NO_COINS: readonly WalletCoinView[] = [];

/** No amount changes these, so none can be set: the button says which it is. Another coin can still be picked. */
const SHUT: ReadonlySet<CommitRefusal> = new Set<CommitRefusal>(["closed", "full", "allowlist"]);
/** What the trader typed cannot go: the field turns red with the button. */
const WRONG_AMOUNT: ReadonlySet<CommitRefusal> = new Set<CommitRefusal>(["min", "cap", "insufficient"]);

/** A press while the last one still runs does nothing. */
function useOneAtATime(run: () => Promise<void>): () => void {
  const running = useRef(false);
  return () => {
    if (running.current) return;
    running.current = true;
    void run().finally(() => { running.current = false; });
  };
}

function useCommitPanelControls({ detail, sale, viewer: read, blockers, nowMs, onBlast, onDeposit, onReadAgain, readingAgain, amountRef, place = "sheet", active = true, walletCoins = NO_COINS, walletCoinsState = "ready", initialPayCoin, initialPaymentCoin, walletFee, walletAddress, draft, onDraftChange, onDetails, onChangeCoin }: CommitPanelProps) {
  const session = useSocialViewer();
  const run = useShellActions();
  const id = useId();
  const whyId = `${id}-why`;
  const primaryId = `go-${id}`;
  const payWith = sale.quoteCoin;
  const quoteCoin = saleQuoteCoin(sale, walletCoins);
  const [phase, setPhase] = useState<CommitPhase | null>(null);
  const busy = phase !== null;
  const { swapCoin, routed, typed, setTyped, why, setWhy, selectPayment } = useCommitFields({
    sale, quoteCoin, walletCoins, signedIn: session.signedIn, active, busy, draft, initialPayCoin, initialPaymentCoin, onDraftChange,
  });
  const member = session.signedIn && !session.sessionPending;
  const own = useOwnCommitment(sale, member, active);
  const viewer = own === null ? read : { ...read, committed: own.wallet };
  const held = own?.total ?? read.committed;
  const viewerChanges = useViewerChanges([member, session.sessionIdentity, session.callsign, walletAddress].join(" "));
  const [picking, setPicking] = useState(false);
  // The coin on screen is being paid with: its list closes, and stays closed afterwards.
  if (busy && picking) setPicking(false);
  const [thesisOpen, setThesisOpen] = useState(false);
  const [refused, setRefused] = useRefusal(sale.presaleId, active);
  const [pending, setPending] = useState<Readonly<{ message: string; digest?: string }> | null>(null);
  const ownAmount = useRef<HTMLInputElement | null>(null);

  // A restored draft keeps the caret at its end, so the person carries on
  // where they stopped. Once only: it must not fight the person typing.
  useEffect(() => {
    const field = amountRef?.current ?? ownAmount.current;
    if (field) field.setSelectionRange(field.value.length, field.value.length);
  }, [amountRef]);

  const whyError = whyValidationMessage(why);
  const { balance, payCoin, allocationUsed, payment, input, amounts, insufficient, refusal } = useCommitPayment({
    direct: { sale, viewer, payWith, typed, why, whyError, blockers, nowMs },
    swapCoin, quoteCoin, routed, active, busy, walletExpected: member, signedIn: session.signedIn, walletAddress, walletFee, walletCoinsState,
  });
  const paidAtoms = parseAtoms(typed, payCoin.decimals);

  const submit = useOneAtATime(async () => {
    // Recheck the quote immediately before requesting a signature.
    const order = routed ? swapOrder(payment, swapCoin) : { quoteAtoms: (parseAtoms(typed, quoteCoin.decimals) ?? BigInt(0)).toString() };
    if (!order) { payment.refresh(); return; }
    setRefused(null);
    setPending(null);
    setPhase("preparing");
    await (async () => {
      const result = await onBlast({ payWith, pay: routed ? Number(typed.replaceAll(",", "")) || 0 : amounts.pay, usd: amounts.usd, quote: amounts.quote, why: why.trim(),
        ...order,
      }, setPhase);
      if (!result.ok) setRefused({ message: result.message ?? diagnosticMessage("That didn’t go through. Nothing was sent.", { code: "request_refused" }), cancelled: result.cancelled === true });
      else if (result.pending) setPending({ message: result.pending, digest: result.digest });
    })().catch((error) => {
      setRefused({ message: publicErrorMessage(error, "This commitment could not be confirmed. Check your wallet before retrying.", "execution_unconfirmed"), cancelled: false });
    }).finally(() => setPhase(null));
  });

  const pickPayment = (coin: WalletCoinView) => {
    if (selectPayment(coin)) setRefused(null);
  };
  const action: CommitButton & Readonly<{ id: string }> = {
    ...commitButton({
      session, active, working: phase && BUSY_LABEL[phase], input, refusal, route: routed ? payment.state : null,
      opensToAllMs: detail.terms?.public_buy?.from_ms,
      pays: paidAtoms === null ? null : { n: paidAtoms, scale: payCoin.decimals },
      paySymbol: payCoin.symbol, balance, short: insufficient, readingAgain,
    }, {
      signIn: () => run("openSignIn"),
      commit: submit,
      deposit: () => onDeposit(quoteCoin.key),
      refreshQuote: payment.refresh,
      focusAmount: () => document.getElementById(`${id}-amount`)?.focus(),
      pickCoin: () => setPicking(true),
      readAgain: () => onReadAgain?.(),
      openMessage: () => {
        // A closed section keeps its field out of reach.
        flushSync(() => setThesisOpen(true));
        document.getElementById(whyId)?.focus();
      },
    }),
    asPressed: true,
    terms: [sale.presaleId, viewerChanges, payCoin.coinType, typed, why].join(" "),
    id: primaryId,
  };

  const attachAmount = (element: HTMLInputElement | null) => {
    ownAmount.current = element;
    if (amountRef) amountRef.current = element;
  };
  return {
    id, whyId, primaryId, detail, sale, place, onDetails, onChangeCoin, member, wallet: walletAddress ?? null, action, busy, off: busy || SHUT.has(refusal), refused, pending,
    input, amounts, typed, setTyped, attachAmount, wrong: insufficient || WRONG_AMOUNT.has(refusal), held: held > 0 ? held : null, allocationUsed,
    routed, payment, payCoin, quoteCoin, walletCoins, walletCoinsState, walletFee, balance, balancePending: session.sessionPending === true || (session.signedIn && walletCoinsState === "loading"),
    picking, setPicking, pickPayment, why, setWhy, whyError, thesisOpen, setThesisOpen,
  };
}

type Controls = Readonly<{ controls: ReturnType<typeof useCommitPanelControls> }>;

/** The trader's own percents and Max of the pay coin's spendable balance, as on every trade ticket. */
function CommitPresets({ controls: { payCoin, walletFee, routed, input, typed, setTyped, off, member, balance } }: Controls) {
  const textOf = presetText(payCoin, walletFee, routed ? null : input);
  return <AmountPresets disabled={off || !member || balance.status !== "ready" || !textOf} off={(pick) => !textOf?.(pick)} onPick={(pick) => setTyped(textOf?.(pick) ?? "")}
    selected={(percents) => textOf ? typedPreset(typed, (text) => parseAtoms(text, payCoin.decimals), textOf, percents) : null} />;
}

/** What a pick types, as plain digits, never "1,500", and nothing for a share of no atoms; null until the balance is read. Paying in the sale's own coin (`commit`), Max stops at what this wallet may still commit. */
function presetText(coin: WalletCoinView | null, walletFee: CommitPanelProps["walletFee"], commit: CommitInput | null): ((pick: AmountPick) => string) | null {
  const spendable = coin ? maxWithdrawAtoms(coin, walletFee === "sponsored" ? "sponsored" : "wallet") : null;
  if (!coin || spendable === null) return null;
  const room = commit ? walletRoom(commit.sale, commit.viewer, commit.nowMs) : null;
  const most = room === null ? spendable : minAtoms(spendable, toAtoms(room, coin.decimals));
  return (pick) => {
    const atoms = sellPresetAtoms(pick, { atoms: pick === "max" ? most : spendable, decimals: coin.decimals });
    return atoms === 0n ? "" : atomsText(atoms, coin.decimals);
  };
}

const minAtoms = (a: bigint, b: bigint) => (a < b ? a : b);

/** The pay coin's balance beside the label. Signed out there is none to show; a failed read is on the button, which reads it again. */
function PayBalance({ controls: { balance, balancePending, member, payCoin, walletCoinsState, wrong } }: Controls) {
  if (balancePending) return <TradeBalance pending />;
  if (!member) return <TradeBalance />;
  if (walletCoinsState !== "ready" || balance.status === "unavailable") return <TradeBalance>Balance couldn’t load</TradeBalance>;
  if (balance.status === "loading") return <TradeBalance pending />;
  return <TradeBalance figure={balanceFigure(payCoin.atoms, payCoin.decimals)} tone={wrong ? "down" : null} unit={payCoin.symbol} />;
}

/** The dollars of what is paid: the swap's own figure for a payment in another coin. */
function payDollars({ routed, payment, amounts }: Controls["controls"]): string | null {
  if (routed) return payment.quote?.amount_in_usd == null ? null : `≈ ${usdText(payment.quote.amount_in_usd)}`;
  return amounts.usd > 0 ? `≈ ${coinMoney(amounts.usd, "USDC", 2)}` : null;
}

function CommitInputs({ controls }: Controls) {
  const { id, primaryId, detail, sale, input, amounts, typed, setTyped, attachAmount, wrong, held, allocationUsed, off, payCoin, quoteCoin, walletCoins, picking, setPicking, pickPayment, onChangeCoin, place } = controls;
  const mine = held === null ? null : <HeldCommitment committed={held} detail={detail} sale={sale} />;
  // Its limit is spent: there is no amount left to set, only what the trader has.
  if (allocationUsed) return <><OtherCoin coin={saleCoin(detail)} onChange={onChangeCoin} />{mine}</>;
  const { met, tokens } = commitTerms(input.sale, amounts.quote);
  return <>
    <AmountField
      {...decimalFieldProps((text) => setTyped(sanitizeAmount(text, payCoin.decimals)))}
      aria-describedby={wrong ? primaryId : undefined}
      aria-invalid={wrong || undefined}
      disabled={off}
      fit
      id={`${id}-amount`}
      label="You pay"
      ref={attachAmount}
      sub={<><DollarLine usd={payDollars(controls)} /><CommitPresets controls={controls} /></>}
      top={<PayBalance controls={controls} />}
      trailing={<PaymentCoinSelector accepted={quoteCoin} busy={off} coins={walletCoins} onOpenChange={setPicking} onPick={pickPayment} open={picking} selected={payCoin} />}
      value={typed}
    />
    <AllocationOutput coin={saleCoin(detail)} met={met} onChangeCoin={onChangeCoin} onPage={place === "page"} tokens={amounts.quote > 0 && tokens !== null ? qty(tokens) : null} />
    {mine}
  </>;
}

const WHY = "Why are you in?";

function CommitThesisField({ controls: { whyId, why, setWhy, off } }: Controls) {
  return <ThesisField disabled={off} fieldId={whyId} label={WHY} onText={setWhy} placeholder="Add a note" text={why} />;
}

/** The thesis that goes out with the contribution. */
function CommitThesis({ controls }: Controls) {
  const { id, why, whyError, off, thesisOpen, setThesisOpen } = controls;
  return (
    <FormSection disabled={off} id={`${id}-thesis`} label="Thesis" onToggle={() => setThesisOpen(!thesisOpen)} open={thesisOpen} value={why.trim() === "" ? "Optional" : "Added"} warning={whyError ? "Check thesis" : undefined}>
      <ThesisCard head={<ThesisCardTitle>{WHY}</ThesisCardTitle>}>
        <CommitThesisField controls={controls} />
      </ThesisCard>
    </FormSection>
  );
}

/** What paying costs. In another coin, the swap into the sale's own goes first, and both succeed or neither does. */
function paymentRows({ routed, payment, payCoin, quoteCoin, walletFee }: Controls["controls"]): Readonly<{ least: readonly FormFact[]; costs: readonly FormFact[]; swap: readonly FormFact[] }> {
  const facts = coinQuoteFacts({ inCoin: payCoin, outCoin: quoteCoin, quote: routed ? payment.quote : null, walletFee: walletFee ?? null });
  if (!routed) return { least: [], costs: [{ label: "Network fee", value: facts.network }], swap: [] };
  const rows = quoteRows({ facts, leastLabel: "You commit at least" });
  return {
    least: rows.facts.slice(0, 1),
    costs: rows.facts.slice(1),
    swap: [...rows.details, { label: "If the swap fails", value: "Nothing is sent" }, { label: `Extra ${quoteCoin.symbol}`, value: "Comes back to you" }],
  };
}

/** The form's rows. The presale's own page says the terms around the form, so it has one sentence, and the thesis is behind Details with the rest. */
function formRows(controls: Controls["controls"]): Pick<TransactionFormProps, "note" | "facts" | "details" | "detailsOpen" | "onDetailsOpen" | "settings"> {
  const { detail, input, amounts, held, allocationUsed, routed, place, onDetails, wallet, thesisOpen, setThesisOpen } = controls;
  const { least, costs, swap } = paymentRows(controls);
  const terms = commitTerms(input.sale, amounts.quote);
  if (place !== "page") return {
    facts: [...least, ...presaleFacts({ detail, input, terms, held: held !== null, wallet }), ...costs],
    details: [...presaleDetails({ detail, input, page: onDetails && { onOpen: onDetails } }), ...swap],
    settings: allocationUsed ? undefined : <CommitThesis controls={controls} />,
  };
  const page = pageFormRows({ detail, input, terms, wallet });
  return {
    note: moneyNote(detail.terms?.buyer_vesting),
    facts: [...least, ...page.facts, ...(routed ? costs : [])],
    details: [
      ...page.details, ...(routed ? [] : costs), ...swap,
      ...(allocationUsed ? [] : [{ label: WHY, value: <CommitThesisField controls={controls} />, wide: true as const }]),
    ],
    detailsOpen: thesisOpen,
    onDetailsOpen: setThesisOpen,
  };
}

function CommitForm({ controls }: Controls) {
  const { sale, routed, payment, place, action, busy, refused, pending } = controls;
  const cancelled = refused?.cancelled ? refused.message : null;
  return (
    <TransactionForm
      {...formRows(controls)}
      action={action}
      aria-label={`Buy ${sale.symbol}`}
      dock={commitDock(place)}
      error={refused && !refused.cancelled ? refused.message : null}
      inputs={<CommitInputs controls={controls} />}
      locked={busy}
      notice={pending ? <CommitPendingNotice pending={pending} /> : cancelled}
      waiting={routed && payment.loading}
    />
  );
}

export function CommitPanel(props: CommitPanelProps) {
  const controls = useCommitPanelControls(props);
  const { active = true, sale, summary } = props;
  return (
    <SteadyForm active={active} className={panelClass(controls.place)} data-kind="commit" data-key={sale.presaleId}>
      {summary}<CommitForm controls={controls} />
    </SteadyForm>
  );
}
