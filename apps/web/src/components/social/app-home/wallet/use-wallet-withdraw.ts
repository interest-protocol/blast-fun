"use client";

import { TRANSACTION_DELAY_SECONDS } from "#web/components/social/transaction-delay.ts";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { coinMarks } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { SocialTransferFee } from "@blast/core/web/contracts/coins.ts";
import { focusWithdrawField, type WalletCoinMark, type WalletWithdrawRow, type WalletWithdrawView, type WithdrawPreset } from "#web/components/blast-ui/blocks/home/wallet/WalletWithdraw.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { resolveSuiName, suiName } from "#web/lib/sui-address-input.ts";

import { maxWithdrawAtoms, type WalletCoinView } from "../../coins/coin-model.ts";
import type { WithdrawAttempt } from "../../coins/withdraw-attempt.ts";
import { checkForm, cleanAmount, coinWords, kfmt, presetText, rowAria, shortUsd, withdrawForm, withdrawRows, type NameLookup, type WithdrawFailure, type WithdrawFormView } from "./wallet-model.ts";

/** How long a typed name.sui rests before it is looked up: one lookup per name, not per key. */
const NAME_LOOKUP_DELAY_MS = 400;

/** A withdrawal that was sent and is not confirmed yet: which one a check asks after. */
export type SentAttempt = Readonly<WithdrawAttempt & { digest: string }>;

export type WithdrawSendResult =
  /** `earlier`: an earlier withdrawal, equal to this one and never confirmed until now. This press sent nothing. */
  | Readonly<{ status: "sent"; digest: string; earlier?: boolean }>
  /** `cancelled`: the trader said no in the wallet; the line under the form stays calm. `digest`: it failed on Sui. `neverSent`: the digest of one that never got there. */
  | Readonly<{ status: "failed"; message: string; digest: string | null; cancelled?: true; neverSent?: string }>
  /** `attempt`: what was sent, while its answer is out; without it nobody can tell whether anything was. */
  | Readonly<{ status: "pending"; message: string; attempt?: SentAttempt }>;

/** `send` broke off without an answer, so the coins may have left. */
const UNKNOWN: WithdrawSendResult = {
  status: "pending",
  message: diagnosticMessage("We can’t tell if this was sent. Check your wallet before trying again.", { code: "execution_unconfirmed" }),
};

export type WithdrawalPreference =
  | { status: "pending" }
  | { status: "error"; retry: () => void }
  | { status: "ready"; undoAccount?: string };

export type WalletWithdrawInput = Readonly<{
  /** False once the wallet closes or leaves Withdraw: an Undo window still open then sends nothing. */
  active: boolean;
  preference: WithdrawalPreference;
  /** Every coin of the Blast wallet; null while the read is out. */
  coins: readonly WalletCoinView[] | null;
  fee: SocialTransferFee;
  /** The Blast wallet's own address (sending to it is refused). */
  own: string;
  /** Builds, signs and sends one withdrawal (the V1 flow). With `check` it never sends: it asks after that one. */
  send: (coin: WalletCoinView, atoms: bigint, recipient: string, check?: SentAttempt) => Promise<WithdrawSendResult>;
  /** How a send or a check ended, for the toast. `seen`: the form is on screen and says it too. */
  onResult: (result: WithdrawSendResult, amountText: string, seen: boolean) => void;
  onDone: () => void;
}>;

function failureOf(result: Exclude<WithdrawSendResult, { status: "sent" }>): WithdrawFailure {
  return { message: result.message, cancelled: result.status === "failed" && result.cancelled === true };
}

export function coinMark(coin: WalletCoinView): WalletCoinMark {
  const pay = coin.key === "sui" ? "SUI" : coin.key === "usdc" ? "USDC" : null;
  return { symbol: coin.symbol, pay, src: coin.iconUrl, toneKey: coin.coinType };
}

function rowOf(coin: WalletCoinView, hidden: boolean): WalletWithdrawRow {
  const marks = coinMarks(coin.coinType, coin.verifiedTeam);
  const face = { key: coin.key, mark: coinMark(coin), name: coin.name, verified: marks.verified, verifiedCommunity: marks.verifiedCommunity };
  if (hidden) return { ...face, usd: HIDDEN_AMOUNT, amount: "", aria: `${coinWords(coin)}. Withdraw` };
  return { ...face, usd: coin.value === null ? "" : shortUsd(coin.value), amount: `${kfmt(coin.amount)} ${coin.symbol}`, aria: rowAria(coin) };
}

type Ready = Readonly<{ coin: WalletCoinView; atoms: bigint; recipient: string; amountText: string; toText: string; usdText: string | null }>;
type Done = Pick<Ready, "amountText" | "toText" | "usdText"> & Readonly<{ digest: string }>;
/** What the form sent from `own`, not confirmed yet. */
type Unconfirmed = Readonly<{ ready: Ready; attempt: SentAttempt; message: string; own: string }>;

/** What stands above the button when the press only settled an earlier withdrawal: the trader decides about another one. */
const earlierWords = (amountText: string) => `Your earlier withdrawal of ${amountText} went through, and nothing new was sent. Press again to send another ${amountText}.`;

/** The sent screen: what went where, and Done hands it back. */
function doneView(done: Done, fee: SocialTransferFee, onDone: () => void): WalletWithdrawView {
  return {
    step: "done",
    sub: `${done.amountText} to ${done.toText}`,
    amount: done.usdText ? `${done.amountText} · ${done.usdText}` : done.amountText,
    to: done.toText,
    fee,
    digest: done.digest,
    onDone,
    announce: `Sent ${done.amountText}.`,
  };
}

/** The list's line when no row shows: a search with no match, or a wallet with nothing in it yet. */
function listNote(rows: readonly unknown[] | null, held: boolean): string | null {
  if (rows === null || rows.length > 0) return null;
  return held ? "No coin matches. Try the ticker." : "No coins yet";
}

/** A form that is ready still waits for the account's Undo choice: sending without it would skip an Undo the trader asked for. */
function withdrawAction({ verb, block, waiting, working, ready }: WithdrawFormView, preference: WithdrawalPreference) {
  if (ready === null || preference.status === "ready") return { verb, block, waiting, working };
  if (preference.status === "error") return { verb, block: { reason: "Settings didn’t load. Try again", fix: preference.retry }, working };
  return { verb, waiting: "Checking your settings", working };
}

/** The form's coin. A send can take all of it out of the wallet, and the form stays on it until that send has ended. */
function formCoin(held: WalletCoinView | null, sending: Ready | null, unconfirmed: Unconfirmed | null): WalletCoinView | null {
  if (unconfirmed) return held ?? { ...unconfirmed.ready.coin, atoms: 0n, amount: 0, value: 0 };
  return sending?.coin ?? held;
}

/**
 * The wallet's Withdraw, live: pick a coin you hold, the amount (Max and presets), a 0x address or a
 * name.sui (looked up once the typing rests), then send immediately unless the account opted into Undo. Key it by the
 * wallet's open, so each open starts fresh; closing or leaving Withdraw (`active` false) cancels an
 * Undo window still open, and the amount and address hold still while it counts.
 */
export function useWalletWithdraw({ active, coins, fee, own, send, onResult, onDone, preference }: WalletWithdrawInput): WalletWithdrawView {
  const { amountsHidden } = useShellPrefs();
  const undoAccount = preference.status === "ready" ? preference.undoAccount : undefined;
  const [query, setQuery] = useState("");
  const [coinKey, setCoinKey] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [preset, setPreset] = useState<WithdrawPreset | null>(null);
  const [to, setTo] = useState("");
  const [lookup, setLookup] = useState<NameLookup | null>(null);
  const [lookups, setLookups] = useState(0);
  const [count, setCount] = useState(0);
  const [sending, setSending] = useState<Ready | null>(null);
  const [failure, setFailure] = useState<WithdrawFailure | null>(null);
  const [sent, setSent] = useState<Unconfirmed | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const timer = useRef<number | null>(null);
  const mounted = useRef(true);
  /** True from Withdraw's press until its send ends: a clipboard read that lands then changes nothing. */
  const held = useRef(false);
  /** Whether Withdraw is still open when a send lands (a send outlives leaving it). */
  const shown = useRef(active);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current !== null) window.clearInterval(timer.current);
    };
  }, []);

  const undo = useCallback(() => {
    if (timer.current === null) return;
    window.clearInterval(timer.current);
    timer.current = null;
    held.current = false;
    setCount(0);
  }, []);

  // Leaving the form, switching senders or losing the opt-in cancels a queued send.
  useLayoutEffect(() => {
    shown.current = active;
    undo();
    if (!active || !undoAccount) return;
    window.addEventListener("pagehide", undo);
    document.addEventListener("visibilitychange", undo);
    return () => {
      window.removeEventListener("pagehide", undo);
      document.removeEventListener("visibilitychange", undo);
    };
  }, [active, own, undoAccount, undo]);

  const name = suiName(to);
  useEffect(() => {
    if (name === null) return;
    let live = true;
    const wait = window.setTimeout(() => {
      resolveSuiName(name).then(
        (address) => { if (live) setLookup({ name, status: address ? "resolved" : "missing", address }); },
        () => { if (live) setLookup({ name, status: "error", address: null }); },
      );
    }, NAME_LOOKUP_DELAY_MS);
    return () => {
      live = false;
      window.clearTimeout(wait);
    };
  }, [name, lookups]);

  if (done) return doneView(done, fee, onDone);

  // Another wallet picked meanwhile starts clean; only the wallet that sent it can ask after it.
  const unconfirmed = sent?.own === own ? sent : null;
  const coin = formCoin(coins?.find((each) => each.key === coinKey) ?? null, sending, unconfirmed);
  if (coin === null) {
    const rows = coins === null ? null : withdrawRows(coins, query);
    const held = coins !== null && coins.some((each) => each.atoms > 0n);
    return {
      step: "list",
      query,
      onQuery: setQuery,
      rows: rows?.map((coin) => rowOf(coin, amountsHidden)) ?? null,
      onPick: (key) => {
        setCoinKey(key);
        setAmount("");
        setPreset(null);
        setFailure(null);
        focusWithdrawField("amount");
      },
      note: listNote(rows, held),
    };
  }

  const lookUpAgain = () => {
    setLookup(null);
    setLookups((n) => n + 1);
  };
  const drawn = withdrawForm({ coin, fee, own, amount, to, lookup, count, sending: sending !== null, failure }, {
    focus: focusWithdrawField,
    retryName: lookUpAgain,
  });
  const form = unconfirmed ? checkForm(drawn, unconfirmed.message, sending !== null) : drawn;
  const busy = count > 0 || sending !== null;
  const locked = busy || unconfirmed !== null;
  const max = maxWithdrawAtoms(coin, fee);

  const startOver = () => {
    setCoinKey(null);
    setAmount("");
    setPreset(null);
    setTo("");
  };

  const settle = (result: WithdrawSendResult, ready: Ready, seen: boolean) => {
    setSending(null);
    const waits = result.status === "pending" && result.attempt !== undefined;
    setSent(waits ? { ready, attempt: result.attempt, message: result.message, own } : null);
    if (waits) return;
    if (result.status !== "sent") setFailure(failureOf(result));
    else if (result.earlier) setFailure({ message: earlierWords(ready.amountText), cancelled: true });
    else if (seen) setDone({ amountText: ready.amountText, toText: ready.toText, usdText: ready.usdText, digest: result.digest });
    // Landed after Withdraw was left: Withdraw starts over.
    else startOver();
  };

  const fire = async (ready: Ready, check?: Unconfirmed) => {
    held.current = true;
    setSending(ready);
    // A check that broke off knows no more than before it.
    const brokenOff: WithdrawSendResult = check ? { status: "pending", message: check.message, attempt: check.attempt } : UNKNOWN;
    const result = await send(ready.coin, ready.atoms, ready.recipient, check?.attempt).catch(() => brokenOff);
    held.current = false;
    const seen = mounted.current && shown.current;
    onResult(result, ready.amountText, seen);
    if (mounted.current) settle(result, ready, seen);
  };

  const start = (ready: Ready) => {
    held.current = true;
    setFailure(null);
    if (!undoAccount) {
      void fire(ready);
      return;
    }
    let left = TRANSACTION_DELAY_SECONDS;
    setCount(left);
    const interval = window.setInterval(() => {
      if (timer.current !== interval) return;
      if (document.hidden) return undo();
      left -= 1;
      if (left > 0) {
        setCount(left);
        return;
      }
      if (timer.current !== null) window.clearInterval(timer.current);
      timer.current = null;
      setCount(0);
      void fire(ready);
    }, 1000);
    timer.current = interval;
  };

  return {
    step: "form",
    mark: coinMark(coin),
    available: amountsHidden ? `Available ${HIDDEN_AMOUNT}` : form.available,
    amount,
    onAmount: (text) => {
      if (locked) return;
      setAmount(cleanAmount(text));
      setPreset(null);
      setFailure(null);
    },
    amountBad: form.amountBad,
    usd: form.usd,
    preset,
    onPreset: (next) => {
      if (locked) return;
      setAmount(presetText(coin, max, next));
      setPreset(next);
      setFailure(null);
    },
    to,
    onTo: (text) => {
      if (locked) return;
      setTo(text);
      // A name entered again, even the same one, is looked up again: its owner may have moved it meanwhile.
      lookUpAgain();
      setFailure(null);
    },
    toBad: form.toBad,
    fee,
    line: form.line,
    action: {
      ...withdrawAction(form, preference),
      terms: form.ready ? [own, undoAccount, coin.coinType, form.ready.atoms, form.ready.recipient].join(" ") : unconfirmed?.attempt.digest,
      onPress: () => {
        if (!active || busy || held.current) return;
        if (unconfirmed) void fire(unconfirmed.ready, unconfirmed);
        else if (form.ready !== null && preference.status === "ready") start({ coin, ...form.ready });
      },
    },
    checking: unconfirmed !== null,
    counting: count > 0,
    onUndo: undo,
    onChange: () => {
      if (locked) return;
      setCoinKey(null);
      setAmount("");
      setPreset(null);
      setFailure(null);
      focusWithdrawField("query");
    },
    announce: form.announce,
  };
}
