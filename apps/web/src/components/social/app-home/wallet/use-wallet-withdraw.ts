"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { SocialTransferFee } from "@blast/core/web/contracts/coins.ts";
import { focusWithdrawField, type WalletCoinMark, type WalletWithdrawRow, type WalletWithdrawView, type WithdrawPreset } from "#web/components/blast-ui/blocks/home/wallet/WalletWithdraw.tsx";
import { resolveSuiName } from "#web/lib/sui-address-input.ts";

import { maxWithdrawAtoms, type WalletCoinView } from "../../coins/coin-model.ts";
import { cleanAmount, kfmt, nameToLookUp, presetText, rowAria, shortUsd, withdrawForm, withdrawRows, type NameLookup, type WithdrawFailure } from "./wallet-model.ts";

/** How long a typed name.sui rests before it is looked up: one lookup per name, not per key. */
const NAME_LOOKUP_DELAY_MS = 400;
/** The board's Undo window. */
const UNDO_SECONDS = 3;

export type WithdrawSendResult =
  | Readonly<{ status: "sent"; digest: string }>
  /** `cancelled`: the trader said no in the wallet; the line under the form stays calm. */
  | Readonly<{ status: "failed"; message: string; cancelled?: true }>
  | Readonly<{ status: "pending"; message: string }>;

export type WithdrawSent = Readonly<{ amountText: string; toText: string; digest: string }>;

export type WalletWithdrawInput = Readonly<{
  /** False once the wallet closes or leaves Withdraw: an Undo window still open then sends nothing. */
  active: boolean;
  /** Every coin of the Blast wallet; null while the read is out. */
  coins: readonly WalletCoinView[] | null;
  fee: SocialTransferFee;
  /** The Blast wallet's own address (sending to it is refused). */
  own: string;
  /** Builds, signs and sends one withdrawal (the V1 flow). */
  send: (coin: WalletCoinView, atoms: bigint, recipient: string) => Promise<WithdrawSendResult>;
  /** Done after Sent, or a send that lands after the wallet closed: the toast and the close. */
  onSent: (sent: WithdrawSent, closing: boolean) => void;
}>;

function failureOf(result: Exclude<WithdrawSendResult, { status: "sent" }>): WithdrawFailure {
  return { message: result.message, cancelled: result.status === "failed" && result.cancelled === true };
}

export function coinMark(coin: WalletCoinView): WalletCoinMark {
  const pay = coin.key === "sui" ? "SUI" : coin.key === "usdc" ? "USDC" : null;
  return { symbol: coin.symbol, pay, src: coin.iconUrl, toneKey: coin.coinType };
}

function rowOf(coin: WalletCoinView): WalletWithdrawRow {
  return { key: coin.key, mark: coinMark(coin), name: coin.name, usd: coin.value === null ? "" : shortUsd(coin.value), amount: `${kfmt(coin.amount)} ${coin.symbol}`, aria: rowAria(coin) };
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
    onDone,
    announce: `Sent ${done.amountText}.`,
  };
}

/** The list's line when no row shows: a search with no match, or a wallet with nothing in it yet. */
function listNote(rows: readonly unknown[] | null, held: boolean): string | null {
  if (rows === null || rows.length > 0) return null;
  return held ? "No coin matches. Try the ticker." : "No coins yet. Deposit to start.";
}

/** Pastes the clipboard into the recipient, unless a send already started; a blocked read focuses the field instead. */
function pasteRecipient(sending: () => boolean, set: (text: string) => void) {
  const field = () => focusWithdrawField("to");
  try {
    navigator.clipboard.readText().then((text) => {
      if (!sending()) set(text.trim());
    }, field);
  } catch {
    field();
  }
}

/**
 * The wallet's Withdraw, live: pick a coin you hold, the amount (Max and presets), a 0x address or a
 * name.sui (looked up once the typing rests), three seconds to Undo, then the V1 send. Key it by the
 * wallet's open, so each open starts fresh; closing or leaving Withdraw (`active` false) cancels an
 * Undo window still open, and the amount and address hold still while it counts.
 */
export function useWalletWithdraw({ active, coins, fee, own, send, onSent }: WalletWithdrawInput): WalletWithdrawView {
  const [query, setQuery] = useState("");
  const [coinKey, setCoinKey] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [preset, setPreset] = useState<WithdrawPreset | null>(null);
  const [to, setTo] = useState("");
  const [lookup, setLookup] = useState<NameLookup | null>(null);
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

  useLayoutEffect(() => {
    shown.current = active;
    if (active || timer.current === null) return;
    window.clearInterval(timer.current);
    timer.current = null;
    held.current = false;
  }, [active]);
  // Leaving Withdraw ends its Undo window: back on it, nothing is counting.
  if (!active && count > 0) setCount(0);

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
  }, [name]);

  if (done) return doneView(done, fee, () => onSent(done, true));

  const coin = coinKey === null ? null : (coins?.find((each) => each.key === coinKey) ?? null);
  if (coin === null) {
    const rows = coins === null ? null : withdrawRows(coins, query);
    const held = coins !== null && coins.some((each) => each.atoms > 0n);
    return {
      step: "list",
      query,
      onQuery: setQuery,
      rows: rows?.map(rowOf) ?? null,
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

  const form = withdrawForm({ coin, fee, own, amount, to, lookup, count, sending, failure });
  const busy = count > 0 || sending;
  const max = maxWithdrawAtoms(coin, fee);

  const fire = async (ready: Ready) => {
    setSending(true);
    const result = await send(ready.coin, ready.atoms, ready.recipient);
    held.current = false;
    const sent = { amountText: ready.amountText, toText: ready.toText, usdText: ready.usdText };
    if (!mounted.current || !shown.current) {
      // Landed after Withdraw closed or was left: the toast says Sent, and Withdraw starts over.
      if (result.status === "sent") onSent({ ...sent, digest: result.digest }, false);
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
    let left = UNDO_SECONDS;
    held.current = true;
    setFailure(null);
    setCount(left);
    timer.current = window.setInterval(() => {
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
  };

  return {
    step: "form",
    mark: coinMark(coin),
    available: form.available,
    onMax: () => {
      if (busy) return;
      setAmount(presetText(coin, max, 100));
      setPreset(100);
      setFailure(null);
    },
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
      setFailure(null);
    },
    toBad: form.toBad,
    onPaste: () => {
      if (busy) return;
      pasteRecipient(() => held.current, (text) => {
        setTo(text);
        setFailure(null);
      });
    },
    resolved: form.resolved,
    fee,
    line: form.line,
    label: form.label,
    off: form.off,
    sending,
    counting: count > 0,
    onPress: () => {
      if (busy) return;
      if (form.ready === null) {
        if (form.focus) focusWithdrawField(form.focus);
        return;
      }
      start({ coin, ...form.ready });
    },
    onUndo: () => {
      if (timer.current !== null) window.clearInterval(timer.current);
      timer.current = null;
      held.current = false;
      setCount(0);
    },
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
