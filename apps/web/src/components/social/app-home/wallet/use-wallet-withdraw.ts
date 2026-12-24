"use client";

import { TRANSACTION_DELAY_SECONDS } from "#web/components/social/transaction-delay.ts";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { coinMarks } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { SocialTransferFee } from "@blast/core/web/contracts/coins.ts";
import { focusWithdrawField, type WalletCoinMark, type WalletWithdrawRow, type WalletWithdrawView, type WithdrawPreset } from "#web/components/blast-ui/blocks/home/wallet/WalletWithdraw.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { resolveSuiName } from "#web/lib/sui-address-input.ts";

import { maxWithdrawAtoms, type WalletCoinView } from "../../coins/coin-model.ts";
import { cleanAmount, coinWords, kfmt, nameToLookUp, presetText, rowAria, shortUsd, withdrawForm, withdrawRows, type NameLookup, type WithdrawFailure, type WithdrawFormView } from "./wallet-model.ts";

/** How long a typed name.sui rests before it is looked up: one lookup per name, not per key. */
const NAME_LOOKUP_DELAY_MS = 400;

export type WithdrawSendResult =
  | Readonly<{ status: "sent"; digest: string }>
  /** `cancelled`: the trader said no in the wallet; the line under the form stays calm. */
  | Readonly<{ status: "failed"; message: string; cancelled?: true }>
  | Readonly<{ status: "pending"; message: string }>;

/** `send` broke off without an answer, so the coins may have left. */
const UNKNOWN: WithdrawSendResult = {
  status: "pending",
  message: diagnosticMessage("We can’t tell if this was sent. Check your wallet before trying again.", { code: "execution_unconfirmed" }),
};

export type WithdrawSent = Readonly<{ amountText: string; toText: string; digest: string }>;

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
  /** Builds, signs and sends one withdrawal (the V1 flow). */
  send: (coin: WalletCoinView, atoms: bigint, recipient: string) => Promise<WithdrawSendResult>;
  /** Done after Sent, or a send that lands after the wallet closed: the toast and the close. */
  onSent: (sent: WithdrawSent) => void;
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
type Done = WithdrawSent & Readonly<{ usdText: string | null }>;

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

/**
 * The wallet's Withdraw, live: pick a coin you hold, the amount (Max and presets), a 0x address or a
 * name.sui (looked up once the typing rests), then send immediately unless the account opted into Undo. Key it by the
 * wallet's open, so each open starts fresh; closing or leaving Withdraw (`active` false) cancels an
 * Undo window still open, and the amount and address hold still while it counts.
 */
export function useWalletWithdraw({ active, coins, fee, own, send, onSent, onDone, preference }: WalletWithdrawInput): WalletWithdrawView {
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
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<WithdrawFailure | null>(null);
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

  const name = nameToLookUp(to);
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

  const coin = coinKey === null ? null : (coins?.find((each) => each.key === coinKey) ?? null);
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
  const form = withdrawForm({ coin, fee, own, amount, to, lookup, count, sending, failure }, {
    focus: focusWithdrawField,
    retryName: lookUpAgain,
  });
  const busy = count > 0 || sending;
  const max = maxWithdrawAtoms(coin, fee);

  const fire = async (ready: Ready) => {
    setSending(true);
    const result = await send(ready.coin, ready.atoms, ready.recipient).catch(() => UNKNOWN);
    held.current = false;
    const sent = { amountText: ready.amountText, toText: ready.toText, usdText: ready.usdText };
    if (result.status === "sent") onSent({ ...sent, digest: result.digest });
    if (!mounted.current || !shown.current) {
      // Landed after Withdraw closed or was left: Withdraw starts over.
      if (!mounted.current) return;
      setSending(false);
      if (result.status === "sent") {
        setCoinKey(null);
        setAmount("");
        setPreset(null);
        setTo("");
      } else {
        setFailure(failureOf(result));
      }
      return;
    }
    setSending(false);
    if (result.status === "sent") setDone({ ...sent, digest: result.digest });
    else setFailure(failureOf(result));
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
      if (busy) return;
      setAmount(cleanAmount(text));
      setPreset(null);
      setFailure(null);
    },
    amountBad: form.amountBad,
    usd: form.usd,
    preset,
    onPreset: (next) => {
      if (busy) return;
      setAmount(presetText(coin, max, next));
      setPreset(next);
      setFailure(null);
    },
    to,
    onTo: (text) => {
      if (busy) return;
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
      terms: form.ready ? [own, undoAccount, coin.coinType, form.ready.atoms, form.ready.recipient].join(" ") : undefined,
      onPress: () => {
        if (!active || busy || held.current || form.ready === null || preference.status !== "ready") return;
        start({ coin, ...form.ready });
      },
    },
    counting: count > 0,
    onUndo: undo,
    onChange: () => {
      if (busy) return;
      setCoinKey(null);
      setAmount("");
      setPreset(null);
      setFailure(null);
      focusWithdrawField("query");
    },
    announce: form.announce,
  };
}
