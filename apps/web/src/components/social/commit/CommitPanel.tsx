"use client";
import { atomsToField, parseAtoms } from "#web/components/social/trade/trade-ticket.ts";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DisclosureSummary } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";

import clsx from "clsx";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";

import { SheetDock } from "#web/components/blast-ui/Sheet.tsx";
import { groupedExact } from "@blast/core/web/exact-amount.ts";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { MainAction } from "#web/components/blast-ui/kit/MainAction.tsx";
import { TextArea } from "#web/components/blast-ui/kit/FormFields.tsx";
import { qty } from "@blast/core/web/format.ts";
import { commitOffLine, type CommitBlocker } from "@blast/core/web/contracts/commit.ts";
import { USED_ALLOCATION_MESSAGE, allocationLine, balanceLine, commitAmounts, commitRefusal, commitTerms, conversionLine, sanitizeAmount, toAtoms, walletRoom, type CommitInput, type CommitPayCoin, type CommitSale, type CommitViewer } from "@blast/core/modules/social/commit/quote.ts";
import { validateWhy, WHY_MAX_CODE_POINTS, whyLength } from "@blast/core/modules/social/whys/validate.ts";

import { useSignInDraft } from "../sign-in-draft";
import { useSocialViewer } from "../SignInGate";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { WHY_TEXT_MESSAGES } from "../post/why-client";
import { commitButton, type CommitButton } from "./commit-button.ts";
import { CommitLock } from "./CommitFooter.tsx";
import styles from "./commit.module.css";
import { coinTypeName, withPreferredCoins, maxWithdrawAtoms, type WalletCoinView } from "../coins/coin-model";
import { fundedPaymentInput, saleQuoteCoin } from "./commit-payment";
import { canTrade } from "../coins/swap-model";
import { AmountPresets } from "#web/components/blast-ui/blocks/coin/AmountPresets.tsx";
import type { AmountPick } from "#web/components/blast-ui/preset-prefs.ts";
import { sellPresetAtoms, typedPreset } from "../trade/trade-ticket.ts";
import { atomsText, atomsValue } from "@blast/core/web/format.ts";
import { impactText, isOffered } from "../trades/trade-quote-view";
import { useCommitSwap } from "./use-commit-swap";
import { useWalletCoinBalance, type WalletCoinBalance } from "../coins/use-wallet-coin-balance";
import type { CommitPhase } from "./commit-flow";
import { PaymentCoinSelector } from "./PaymentCoinSelector";
import { CommitPendingNotice } from "./CommitPendingNotice";

/**
 * The commit panel (FEATURE-MAP §4, with R3's changes): "You pay", the
 * pay-with toggle, the amount with its presets, the terms, the why, and one
 * primary button that is the only thing in the product that can start a
 * signature (AC-092).
 *
 * Commitment terms come from `commit/quote.ts`; routed payments use the
 * router's guaranteed quote-coin minimum. The panel owns the pay coin, amount and why.
 *
 * Accessibility beyond the reference, which the Definition of Done requires
 * and FEATURE-MAP §4 asks for in as many words ("the prototype does not; add
 * it"): the why's hint is tied to the textarea with `aria-describedby`, and an
 * amount the panel refuses points the amount field at the button that says
 * why, so a screen reader hears the reason on the field rather than only on a
 * control it may never reach.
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
  sale: CommitSale;
  viewer: CommitViewer;
  walletCoins?: readonly WalletCoinView[];
  walletCoinsState?: "loading" | "unavailable" | "ready";
  initialPayCoin?: string;
  initialPaymentCoin?: WalletCoinView;
  draft?: CommitDraft;
  onDraftChange?: (draft: CommitDraft) => void;
  onDetails?: () => void;
  walletFee?: "wallet" | "sponsored";
  walletAddress?: string | null;
  /** Why blasting is off, for reasons that do not depend on the pay coin. */
  blockers: readonly CommitBlocker[];
  nowMs: number;
  /** Starts the commit. The panel shows the phase and any refusal it answers. */
  onBlast: (input: CommitBlastInput, onPhase: (phase: CommitPhase) => void) => Promise<Readonly<{ ok: true; digest?: string; pending?: string } | { ok: false; message?: string; cancelled?: true }>>;
  /** "Add USDC" / "Add SUI": the Deposit sheet for that coin. */
  onDeposit: (coin: CommitPayCoin) => void;
  /** The dialog's handle on the amount field, so the sheet can focus it on open. */
  amountRef?: RefObject<HTMLInputElement | null>;
  /**
   * Drawn in a page's column rather than a sheet (the sale page's side box,
   * OA-43's `panelHTML(…, 'side')`): the primary button sits in the panel
   * itself, as the gate's does, not in the sheet's dock. Nothing else changes.
   */
  inline?: boolean;
  /** The Buy sheet keeps its form body scrolling between a fixed header and action. */
  purchase?: boolean;
  active?: boolean;
  summary?: ReactNode;
  details?: ReactNode;
}>;

const BUSY_LABEL: Readonly<Record<CommitPhase, string>> = {
  preparing: "Preparing commitment",
  signing: "Confirm in your wallet",
  executing: "Blasting",
};

function whyValidationMessage(why: string): string | null {
  if (why.trim().length === 0) return null;
  const checked = validateWhy(why);
  return checked.ok ? null : WHY_TEXT_MESSAGES[checked.code];
}

function blastPhaseLabel(phase: CommitPhase | null, routed: boolean, payWith: CommitPayCoin, quoteCoin: CommitPayCoin): string {
  if (phase === null) return "";
  return phase === "executing" && (routed || payWith !== quoteCoin) ? "Swapping and blasting" : BUSY_LABEL[phase];
}

function initialSwapType(quoteType: string, coin: string | undefined): string | null {
  return coin && coin !== quoteType ? coin : null;
}

/** What the wallet can pay with now: the fresh balance less the SUI a wallet-paid fee needs. Null until it is verified. */
function spendableAtoms(coin: WalletCoinView | null, balance: WalletCoinBalance, fee: CommitPanelProps["walletFee"]): bigint | null {
  return coin && balance.status === "ready" ? maxWithdrawAtoms({ ...coin, atoms: balance.atoms }, fee === "sponsored" ? "sponsored" : "wallet") : null;
}

function commitStatusText(blockers: readonly CommitBlocker[], allocationUsed: boolean, walletExpected: boolean): string | null {
  if (allocationUsed) return USED_ALLOCATION_MESSAGE;
  const reasons = blockers.filter(reason => reason !== "wallet_missing" || walletExpected);
  return reasons.length > 0 ? commitOffLine(reasons) : null;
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

function amountAccessibility(refusal: ReturnType<typeof commitRefusal>, short: boolean, offLine: string | null, primaryId: string, noteId: string) {
  const invalidAmount = short || refusal === "min" || refusal === "cap" || refusal === "insufficient";
  return { invalidAmount, amountDescribedBy: [invalidAmount ? primaryId : null, offLine ? noteId : null].filter(Boolean).join(" ") };
}

function paymentChoices(quoteCoin: WalletCoinView, coins: readonly WalletCoinView[]) {
  return [quoteCoin, ...coins.filter(coin => coin.atoms > BigInt(0) && coin.coinType !== quoteCoin.coinType)];
}

function initialPayment(quoteCoin: WalletCoinView, coins: readonly WalletCoinView[], options: Pick<CommitPanelProps, "draft" | "initialPayCoin" | "initialPaymentCoin">) {
  const type = options.draft?.coinType ?? options.initialPayCoin;
  const amount = options.draft?.amount;
  const known = coins.find((each) => each.coinType === type) ?? options.draft?.paymentCoin ?? options.initialPaymentCoin;
  const coin = type === quoteCoin.coinType ? quoteCoin : known?.coinType === type ? known : undefined;
  const atoms = coin && amount ? parseAtoms(amount, coin.decimals) : null;
  return { type: type ?? coin?.coinType, amount: amount !== undefined ? coin && atoms !== null ? atomsText(atoms, coin.decimals) : amount : null, changed: Boolean(type && !coin) };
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
  const [paymentChanged, setPaymentChanged] = useState(initial.changed);
  const [why, setWhyState] = useState(draft?.why ?? "");
  const saveDraft = (patch: Partial<CommitDraft>) => onDraftChange?.({
    coinType: swapType ?? quoteCoin.coinType, amount: typed, why,
    paymentCoin: swapCoin?.metadataAvailable !== false ? swapCoin ?? undefined : undefined,
    ...patch,
  });
  const setTyped = (value: string) => {
    setTypedState(value);
    setPaymentChanged(false);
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
    setPaymentChanged(false);
    return true;
  };
  return { swapCoin, routed: swapType !== null, typed, setTyped, why, setWhy, paymentChanged, setPaymentChanged, selectPayment };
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
  const quotedAtoms = payment.ready ? payment.quote?.min_out ?? null : null;
  const input = routed ? fundedPaymentInput(directInput, quotedAtoms, quoteCoin.decimals) : directInput;
  const inputAtoms = routed ? payment.atoms : parseAtoms(direct.typed, quoteCoin.decimals);
  const insufficient = exceedsSpendable(inputAtoms, spendableAtoms(payBase, balance, walletFee));
  const refusal = commitRefusal(input) ?? (!routed && insufficient ? "insufficient" : null);
  return { balance, payCoin, allocationUsed, payment, quotedAtoms, input, amounts: commitAmounts(input), insufficient, refusal };
}

function useCommitPanelControls({ sale, viewer, blockers, nowMs, onBlast, onDeposit, amountRef, inline = false, purchase = false, active = true, walletCoins = [], walletCoinsState = "ready", initialPayCoin, initialPaymentCoin, walletFee, walletAddress, draft, onDraftChange, onDetails }: CommitPanelProps) {
  const session = useSocialViewer();
  const run = useShellActions();
  const prefix = useId();
  const amountId = `amt-${prefix}`;
  const whyId = `why-${prefix}`;
  const hintId = `hint-${prefix}`;
  const primaryId = `go-${prefix}`;
  const noteId = `note-${prefix}`;
  const payWith = sale.quoteCoin;
  const quoteCoin = saleQuoteCoin(sale, walletCoins);
  const canSwap = true;
  const [phase, setPhase] = useState<CommitPhase | null>(null);
  const busy = phase !== null;
  const { swapCoin, routed, typed, setTyped, why, setWhy, paymentChanged, setPaymentChanged, selectPayment } = useCommitFields({
    sale, quoteCoin, walletCoins, signedIn: session.signedIn, active, busy, draft, initialPayCoin, initialPaymentCoin, onDraftChange,
  });
  const walletExpected = session.signedIn && !session.sessionPending;
  const viewerChanges = useViewerChanges([walletExpected, session.sessionIdentity, session.callsign, walletAddress].join(" "));
  const [picking, setPicking] = useState(false);
  // The coin on screen is being paid with: its list closes, and stays closed afterwards.
  if (busy && picking) setPicking(false);
  /** The last blast's refusal; `cancelled` when the trader said no in the wallet (a calm status, not an alert). */
  const [refused, setRefused] = useState<Readonly<{ message: string; cancelled: boolean }> | null>(null);
  const [pending, setPending] = useState<Readonly<{ message: string; digest?: string }> | null>(null);
  const ownAmount = useRef<HTMLInputElement | null>(null);

  // A restored draft keeps the caret at its end, so the person carries on
  // where they stopped. Once only: it must not fight the person typing.
  useEffect(() => {
    const field = amountRef?.current ?? ownAmount.current;
    if (field) field.setSelectionRange(field.value.length, field.value.length);
  }, [amountRef]);

  const whyError = whyValidationMessage(why);
  const { balance, payCoin, allocationUsed, payment, quotedAtoms, input, amounts, insufficient, refusal } = useCommitPayment({
    direct: { sale, viewer, payWith, typed, why, whyError, blockers, nowMs },
    swapCoin, quoteCoin, routed, active, busy, walletExpected, signedIn: session.signedIn, walletAddress, walletFee, walletCoinsState,
  });
  const terms = commitTerms(sale, amounts.quote);
  const phaseLabel = blastPhaseLabel(phase, routed, payWith, sale.quoteCoin);
  const offLine = commitStatusText(blockers, allocationUsed, walletExpected);
  const length = whyLength(why);

  const submitting = useRef(false);
  async function submit() {
    if (submitting.current) return;
    // Recheck the quote immediately before requesting a signature.
    const order = routed ? swapOrder(payment, swapCoin) : { quoteAtoms: (parseAtoms(typed, quoteCoin.decimals) ?? BigInt(0)).toString() };
    if (!order) { payment.refresh(); return; }
    submitting.current = true;
    setRefused(null);
    setPending(null);
    setPaymentChanged(false);
    setPhase("preparing");
    return await (async () => {
      const result = await onBlast({ payWith, pay: routed ? Number(typed.replaceAll(",", "")) : amounts.pay, usd: amounts.usd, quote: amounts.quote, why: why.trim(),
        ...order,
      }, setPhase);
      if (!result.ok) setRefused({ message: result.message ?? diagnosticMessage("That didn’t go through. Nothing was sent.", { code: "request_refused" }), cancelled: result.cancelled === true });
      else if (result.pending) setPending({ message: result.pending, digest: result.digest });
    })().catch((error) => {
      setRefused({ message: publicErrorMessage(error, "This commitment could not be confirmed. Check your wallet before retrying.", "execution_unconfirmed"), cancelled: false });
    }).finally(() => {
      submitting.current = false;
      setPhase(null);
    });
  }

  const { invalidAmount, amountDescribedBy } = amountAccessibility(refusal, insufficient, offLine, primaryId, noteId);

  const pickPayment = (coin: WalletCoinView) => {
    if (selectPayment(coin)) setRefused(null);
  };
  const paymentChoice = <PaymentCoinSelector accepted={quoteCoin} coins={walletCoins} busy={busy} selected={payCoin} onPick={pickPayment} open={picking} onOpenChange={setPicking} purchase={purchase} />;

  const conversion = paymentConversion(input, routed, quotedAtoms);
  const balanceLine = paymentBalance(input, routed, payCoin, walletExpected);
  const mainAction = (): CommitButton => ({
    ...commitButton({
      session, active, working: phaseLabel || null, input, refusal, pay: amounts.pay, purchase, route: routed ? payment.state : null,
      paySymbol: payCoin.symbol, balance, short: insufficient,
    }, {
      signIn: () => run("openSignIn"),
      commit: () => void submit(),
      deposit: () => onDeposit(quoteCoin.key),
      refreshQuote: payment.refresh,
      focusAmount: () => ownAmount.current?.focus(),
      pickCoin: () => setPicking(true),
      openMessage: () => {
        const field = document.getElementById(whyId);
        const disclosure = field?.closest("details");
        if (disclosure) disclosure.open = true;
        field?.focus();
      },
    }),
    asPressed: true,
    terms: [sale.presaleId, viewerChanges, payCoin.coinType, typed, why].join(" "),
  });

  const attachAmount = (element: HTMLInputElement | null) => {
    ownAmount.current = element;
    if (amountRef) amountRef.current = element;
  };
  return { active, allocationUsed, conversion, balanceLine, balance, payCoin, insufficient, canSwap, walletCoinsState, walletFee, walletCoins, quoteCoin, swapCoin, routed, payment, paymentChanged, pickPayment, paymentChoice, attachAmount, sale, inline, purchase, onDetails, amounts, amountId, whyId, hintId, noteId, payWith, setTyped, typed, why, setWhy, whyError, input, terms, busy, session, offLine, length, invalidAmount, amountDescribedBy, mainAction, primaryId, refused, pending };
}

function paymentConversion(input: CommitInput, routed: boolean, atoms: string | null): string {
  if (!routed) return conversionLine(input);
  return atoms === null ? "" : `You contribute ${atomsToField(BigInt(atoms), input.sale.quoteDecimals ?? 6)} ${input.sale.quoteCoin} · swap minimum`;
}

function paymentBalance(input: CommitInput, routed: boolean, coin: WalletCoinView | null, signedIn: boolean): string {
  if (!signedIn) return "";
  return routed && coin ? `Balance ${atomsToField(coin.atoms, coin.decimals)} ${coin.symbol}` : balanceLine(input);
}

function settlementText(atoms: string | null, coin: WalletCoinView): string {
  return atoms === null ? "Unavailable" : `${atomsToField(BigInt(atoms), coin.decimals)} ${coin.symbol}`;
}

function swapTerms(quote: NonNullable<ReturnType<typeof useCommitSwap>["quote"]>, coin: WalletCoinView, fee: CommitPanelProps["walletFee"]) {
  return [
    ["Estimated swap output", settlementText(quote.amount_out, coin)],
    ["Minimum contribution", settlementText(quote.min_out, coin)],
    ["Swap route", quote.route_label ?? "Unavailable"],
    ["Price impact", quote.price_impact_bps === null ? "Unavailable" : impactText(quote.price_impact_bps)],
    ["Slippage", impactText(quote.slippage_bps)],
    ["Blast swap fee", quote.blast_fee_bps === null ? "Unavailable" : `${impactText(quote.blast_fee_bps)} · ${settlementText(quote.blast_fee_amount, coin)}`],
    ["Network fee", fee === "sponsored" ? "Paid by Blast" : "Paid in SUI · shown in wallet"],
  ];
}

function SwapTerms({ payment, walletFee, quoteCoin }: Readonly<{ payment: ReturnType<typeof useCommitSwap>; walletFee: CommitPanelProps["walletFee"]; quoteCoin: WalletCoinView }>) {
  if (!payment.ready || !payment.quote) return null;
  return swapTerms(payment.quote, quoteCoin, walletFee).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>);
}

/** The trader's own percents and Max of the pay coin's spendable balance, as on every trade ticket. */
function CommitPresets({ coin: heldCoin, routed, busy, signedIn, input, typed, onPick, walletFee }: Readonly<{ coin: WalletCoinView | null; routed: boolean; busy: boolean; signedIn: boolean; input: CommitInput; /** The amount in the field: paid with another coin, `input` holds what the swap brings. */ typed: string; onPick: (value: string) => void; walletFee: CommitPanelProps["walletFee"] }>) {
  const textOf = presetText(heldCoin, walletFee, routed ? null : input);
  return <AmountPresets disabled={busy || !signedIn || !textOf} off={(pick) => !textOf?.(pick)} onPick={(pick) => onPick(textOf?.(pick) ?? "")}
    selected={(percents) => heldCoin && textOf ? typedPreset(typed, (text) => parseAtoms(text, heldCoin.decimals), textOf, percents) : null} />;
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

function CommitWhy({ why, whyError, whyId, hintId, length, busy, setWhy }: Readonly<{ why: string; whyError: string | null; whyId: string; hintId: string; length: number; busy: boolean; setWhy: (value: string) => void }>) {
  return (
      <div className={styles.whybox}>
        <div className={styles.whyLbl}>
          <label htmlFor={whyId}>
            <b>Why are you in?</b> <em>optional</em>
          </label>
          <span className={clsx(styles.counter, styles.num, length > 250 && styles.near)}>
            {length}/{WHY_MAX_CODE_POINTS}
          </span>
        </div>
        <TextArea
          aria-describedby={hintId}
          aria-invalid={whyError ? true : undefined}
          disabled={busy}
          id={whyId}
          // Four times the limit in UTF-16 units, so a long paste is still
          // caught by `validateWhy` and counted in code points, not clipped.
          maxLength={WHY_MAX_CODE_POINTS * 4}
          onChange={(event) => setWhy(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault();
          }}
          placeholder="Add a note"
          resize="none"
          rows={2}
          value={why}
        />
        <span className={styles.hint} id={hintId}>
          {whyError ?? ""}
        </span>
      </div>
  );
}

function PaymentGuidance({ controls }: Readonly<{ controls: ReturnType<typeof useCommitPanelControls> }>) {
  const { sale, walletCoins, quoteCoin, walletCoinsState, canSwap, session, input, routed } = controls;
  if (!session.signedIn || session.sessionPending || walletCoinsState !== "ready") return null;
  if (!canSwap && paymentChoices(quoteCoin, walletCoins).length > 1) return <p className={styles.note}>Other coins unavailable.</p>;
  if (canSwap && !routed && commitRefusal(input) === "insufficient" && walletCoins.some(coin => coin.coinType !== quoteCoin.coinType && coin.atoms > BigInt(0) && canTrade(coin))) return <p className={styles.note}>Choose another coin or add {sale.quoteCoin}.</p>;
  return null;
}

function CommitAmount({ controls, presets }: Readonly<{ controls: ReturnType<typeof useCommitPanelControls>; presets?: ReactNode }>) {
  const { conversion, quoteCoin, swapCoin, routed, paymentChoice, attachAmount, amountId, setTyped, typed, busy, invalidAmount, amountDescribedBy } = controls;
  return (
      <div className={styles.amt}>
        <div className={styles.amtTop}>
          <label htmlFor={amountId}>You pay</label>
          <PayBalance controls={controls} />
        </div>
        <div className={styles.amtRow}>
          <FieldBoxInput
            line
            aria-describedby={amountDescribedBy === "" ? undefined : amountDescribedBy}
            aria-invalid={invalidAmount ? true : undefined}
            autoComplete="off"
            className={styles.amtInput}
            disabled={busy}
            id={amountId}
            inputMode="decimal"
            placeholder="0"
            {...decimalFieldProps((text) => setTyped(sanitizeAmount(text, swapCoin?.decimals ?? quoteCoin.decimals)))}
            ref={attachAmount}
            value={typed}
          />
          {paymentChoice}
        </div>
        <div className={styles.amtFoot}>
          <span data-routed={routed || undefined}>{routed ? conversion : null}</span>
          {presets}
        </div>
      </div>
  );
}

/** The pay coin's balance beside the label. Signed out there is none to show. */
function PayBalance({ controls }: Readonly<{ controls: ReturnType<typeof useCommitPanelControls> }>) {
  const { balanceLine, balance, payCoin, walletCoinsState, session, invalidAmount } = controls;
  if (session.sessionPending || (session.signedIn && walletCoinsState === "loading")) return <span role="status"><SkeletonLine label="Loading coins" status={false} /></span>;
  if (!session.signedIn) return null;
  if (walletCoinsState !== "ready") return <span role="status">Coins unavailable. Refresh.</span>;
  return balance.status === "ready" ? <CommitBalance balance={balanceLine} coin={payCoin} wrong={invalidAmount} /> : <PendingBalance balance={balance} />;
}

function PendingBalance({ balance }: Readonly<{ balance: WalletCoinBalance }>) {
  if (balance.status !== "unavailable") return <span role="status"><SkeletonLine label="Loading balance" status={false} /></span>;
  return <span role="status">Balance unavailable. {balance.retry ? <KitButton onClick={balance.retry} size="xs" variant="text">Try again</KitButton> : "Refresh."}</span>;
}

/** `wrong`: over the balance, or a refused amount. Colour only, so the line never moves. */
function CommitBalance({ balance, coin, wrong }: Readonly<{ balance: string; coin?: WalletCoinView | null; wrong: boolean }>) {
  if (!coin) return <span>{balance}</span>;
  const value = { n: coin.atoms, scale: coin.decimals };
  const exact = groupedExact(value, coin.decimals);
  const compact = groupedExact(value, Math.min(coin.decimals, 4), "floor");
  const displayed = coin.atoms > BigInt(0) && compact === "0" ? "<0.0001" : compact;
  return <span className={styles.balance} data-tone={wrong ? "down" : undefined} role="group" aria-label={`Balance ${exact === compact || compact === "0" ? "" : "approximately "}${displayed} ${coin.symbol}`}>Balance {exact === compact || compact === "0" ? "" : "≈ "}{displayed} {coin.symbol}</span>;
}

export function CommitPanel(props: Parameters<typeof useCommitPanelControls>[0]) {
  const controls = useCommitPanelControls(props);
  const { allocationUsed, sale, purchase, noteId, offLine, refused, pending } = controls;
  return (
    <div className={clsx(styles.panel, purchase && styles.purchase, props.summary && styles.dialogPanel)} data-kind="commit" data-key={sale.presaleId}>
      <div className={purchase || props.summary ? styles.purchaseBody : styles.panel}>
        {props.summary}
        {!allocationUsed ? <CommitFields controls={controls} /> : null}
        {props.details}

        {offLine ? (
          <p className={styles.note} id={noteId} role="status">
            {offLine}
          </p>
        ) : null}

        {refused?.cancelled ? <p className={styles.note} key="cancelled" role="status">{refused.message}</p> : null}
        {refused && !refused.cancelled ? <p className={styles.note} key="refused" role="alert"><DiagnosticText message={refused.message} /></p> : null}
        <CommitPendingNotice pending={pending} />
      </div>
      <CommitAction controls={controls} />
    </div>
  );
}

function CommitFields({ controls }: Readonly<{ controls: ReturnType<typeof useCommitPanelControls> }>) {
  const { walletFee, payCoin, balance, routed, busy, session, input, typed, setTyped } = controls;
  return <>
    <CommitAmount controls={controls} presets={<CommitPresets walletFee={walletFee} coin={payCoin} routed={routed} busy={busy || (session.signedIn && !session.sessionPending && balance.status !== "ready")} signedIn={session.signedIn && !session.sessionPending} input={input} typed={typed} onPick={setTyped} />} />
    <CommitPayment controls={controls} />
    <CommitEstimates controls={controls} />
    <CommitExtras controls={controls} />
  </>;
}

function CommitPayment({ controls }: Readonly<{ controls: ReturnType<typeof useCommitPanelControls> }>) {
  const { paymentChanged, routed, payment } = controls;
  return <>
    <PaymentGuidance controls={controls} />
    {paymentChanged ? <p className={styles.note} role="status">Payment coin unavailable. Choose another coin.</p> : null}
    {routed ? <p className={styles.note} role="status">{payment.message}</p> : null}
  </>;
}

function CommitEstimates({ controls }: Readonly<{ controls: ReturnType<typeof useCommitPanelControls> }>) {
  const { purchase, amounts, terms, sale } = controls;
  const hasEstimate = amounts.quote > 0;
  const tokens = !hasEstimate || terms.tokens === null ? "—" : `≈ ${qty(terms.tokens)} ${sale.symbol}`;
  const fill = hasEstimate ? `${Math.round(terms.fill * 100)}% at current funding` : "—";
  return <div className={purchase ? styles.allocation : undefined}>
      {purchase ? <div className={styles.allocationHeading} aria-live="polite">
        <span>Estimated allocation</span>
        <b className={styles.estimate}>{tokens}</b>
        <small>{hasEstimate ? "If the presale closed now" : "Enter an amount to see your estimate"}</small>
      </div> : null}
      <CommitTermsList controls={controls} tokens={tokens} fill={fill} />
  </div>;
}

function CommitTermsList({ controls, tokens, fill }: Readonly<{ controls: ReturnType<typeof useCommitPanelControls>; tokens: string; fill: string }>) {
  const { purchase, amounts, terms, routed, payment, walletFee, quoteCoin } = controls;
  return <dl className={styles.terms}>
    {routed ? <div><dt>Transaction details</dt><dd><details><summary>Route, fees and minimum</summary><dl><SwapTerms payment={payment} walletFee={walletFee} quoteCoin={quoteCoin} /></dl></details></dd></div> : null}
    {!purchase ? <div><dt>Estimated tokens <small>if closed now</small></dt><dd className={styles.num}>{tokens}</dd></div> : null}
    <div><dt>{purchase ? "Payment allocated" : "Allocation"}</dt><dd>{purchase ? fill : amounts.quote > 0 ? allocationLine(terms) : "—"}</dd></div>
    <div><dt>Tokens unlock</dt><dd>At launch, no lockup</dd></div>
  </dl>;
}

function CommitExtras({ controls }: Readonly<{ controls: ReturnType<typeof useCommitPanelControls> }>) {
  const { purchase, sale, why, whyError, whyId, hintId, length, busy, setWhy, onDetails } = controls;
  const disclosure = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (whyError && disclosure.current) disclosure.current.open = true; }, [whyError]);
  const whyField = <CommitWhy why={why} whyError={whyError} whyId={whyId} hintId={hintId} length={length} busy={busy} setWhy={setWhy} />;
  return <>
      {purchase ? <>
        <details className={styles.disclosure}>
          <DisclosureSummary>How this presale works</DisclosureSummary>
          <p className={styles.context}>Allocation is set at close. Unused payment is refunded; a full refund is available if the target is missed. Claim tokens at launch, with no lockup.</p>
        </details>
        <Link className={styles.detailsLink} href={`/presale/${sale.presaleId}`} onClick={onDetails} prefetch={false}>Presale details <span aria-hidden="true">→</span></Link>
      </> : null}
      <details className={clsx(styles.disclosure, styles.optional)} ref={disclosure}>
        <DisclosureSummary>Add a message <span>Optional</span></DisclosureSummary>
        {whyField}
      </details>
  </>;
}

function CommitAction({ controls }: Readonly<{ controls: ReturnType<typeof useCommitPanelControls> }>) {
  const { allocationUsed, purchase, inline, mainAction, offLine, noteId, primaryId } = controls;
  const dock = <>
    <MainAction {...mainAction()} aria-describedby={offLine ? noteId : undefined} id={primaryId} />
    {!allocationUsed ? <CommitLock /> : null}
  </>;
  if (purchase) return <div className={styles.purchaseFooter}>{dock}</div>;
  return inline ? dock : <SheetDock>{dock}</SheetDock>;
}
