"use client";

import { TRANSACTION_DELAY_SECONDS } from "#web/components/social/transaction-delay.ts";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import type { SocialTransferFee } from "@blast/core/web/contracts/coins.ts";
import type { WalletWithdrawView } from "#web/components/blast-ui/blocks/home/wallet/WalletWithdraw.tsx";
import { focusWithdrawField, withdrawField } from "#web/components/blast-ui/blocks/home/wallet/withdraw-fields.ts";
import { changeStep } from "#web/components/blast-ui/kit/dialog-parts.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { dotSuiName, resolveSuiName } from "#web/lib/sui-address-input.ts";

import { maxWithdrawAtoms, type WalletCoinView } from "../../coins/coin-model.ts";
import type { WithdrawAttempt } from "../../coins/withdraw-attempt.ts";
import { checkForm, cleanAmount, heldCoinMark, heldCoinNote, heldCoinRow, heldCoins, presetText, withdrawForm, type NameLookup, type WithdrawFailure, type WithdrawFormView } from "./wallet-model.ts";
import { keepWithdrawDraft, withdrawDraft, type WithdrawDraft } from "./wallet-store.ts";

/** How long a typed name.sui rests before it is looked up: one lookup per name, not per key. */
const NAME_LOOKUP_DELAY_MS = 400;

/** A withdrawal that was sent and is not confirmed yet: which one a check asks after. `earlier`: an equal one from before, so the trader's own press sent nothing. */
export type SentAttempt = Readonly<WithdrawAttempt & { digest: string; earlier: boolean }>;
type WithdrawWaiting = Readonly<{ status: "pending"; message: string; attempt: SentAttempt }>;

export type WithdrawSendResult =
  /** `earlier`: see `SentAttempt`. */
  | Readonly<{ status: "sent"; digest: string; earlier?: boolean }>
  /** `cancelled`: the trader said no in the wallet; the line under the form stays calm. `digest`: it failed on Sui. `neverSent`: the digest of one that never got there. */
  | Readonly<{ status: "failed"; message: string; digest: string | null; cancelled?: true; neverSent?: string }>
  | WithdrawWaiting
  /** Nobody can tell whether anything was sent. */
  | Readonly<{ status: "pending"; message: string; attempt?: undefined }>;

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

/** One withdrawal as it was pressed: the wallet and coin it leaves from, what was typed, and what that came to. */
type Ready = Readonly<{ own: string; coin: WalletCoinView; amount: string; to: string; atoms: bigint; recipient: string; amountText: string; toText: string; usdText: string | null }>;
type Done = Pick<Ready, "amountText" | "toText" | "usdText"> & Readonly<{ digest: string }>;
type Unconfirmed = Readonly<{ ready: Ready; result: WithdrawWaiting }>;

/** What stands above the button when the press only settled an earlier withdrawal: the trader decides about another one. */
const earlierWords = (amountText: string) => `Your earlier withdrawal of ${amountText} went through, and nothing new was sent. Press again to send another ${amountText}.`;

/** The first step: the coins the wallet holds. */
function coinList(coins: readonly WalletCoinView[] | null, query: string, hidden: boolean, onQuery: (query: string) => void, onPick: (key: string) => void): WalletWithdrawView {
  const rows = coins === null ? null : heldCoins(coins, query);
  const held = coins !== null && coins.some((each) => each.atoms > 0n);
  return {
    step: "list",
    query,
    onQuery,
    rows: rows?.map((coin) => heldCoinRow(coin, hidden, "Withdraw")) ?? null,
    onPick,
    note: heldCoinNote(rows, held, "No coins yet"),
  };
}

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

/** A form that is ready still waits for the account's Undo choice: sending without it would skip an Undo the trader asked for. */
function withdrawAction({ verb, block, waiting, working, ready }: WithdrawFormView, preference: WithdrawalPreference) {
  if (ready === null || preference.status === "ready") return { verb, block, waiting, working };
  if (preference.status === "error") return { verb, block: { reason: "Settings couldn’t load. Try again", fix: preference.retry }, working };
  return { verb, waiting: "Checking your settings", working };
}

/** The coin on `own`'s form. A send can take all of it out of the wallet, and the form stays on it until that send has ended. */
function formCoin(own: string, coins: readonly WalletCoinView[] | null, key: string | null, sending: Ready | null, unconfirmed: Unconfirmed | null): WalletCoinView | null {
  const held = coins?.find((each) => each.key === key) ?? null;
  if (unconfirmed) return held ?? { ...unconfirmed.ready.coin, atoms: 0n, amount: 0, value: 0 };
  return sending?.own === own ? sending.coin : held;
}

const EMPTY: Omit<WithdrawDraft, "own"> = { coinKey: null, amount: "", preset: null, to: "", failure: null };

/** Keeps what is typed for a form drawn again. One that was `sent` is never typed in by itself: a second press would send it twice. */
function useKeptDraft(active: boolean, sent: boolean, { own, coinKey, amount, preset, to, failure }: WithdrawDraft) {
  useEffect(() => {
    if (active) keepWithdrawDraft(sent ? null : { own, coinKey, amount, preset, to, failure });
  }, [active, sent, own, coinKey, amount, preset, to, failure]);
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
  const [draft] = useState(() => (active && withdrawDraft(own)) || EMPTY);
  const [coinKey, setCoinKey] = useState(draft.coinKey);
  const [amount, setAmount] = useState(draft.amount);
  const [preset, setPreset] = useState(draft.preset);
  const [to, setTo] = useState(draft.to);
  const [lookup, setLookup] = useState<NameLookup | null>(null);
  const [lookups, setLookups] = useState(0);
  const [count, setCount] = useState(0);
  const [sending, setSending] = useState<Ready | null>(null);
  const [failure, setFailure] = useState<WithdrawFailure | null>(draft.failure);
  const [sent, setSent] = useState<Unconfirmed | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [wasActive, setWasActive] = useState(active);
  const timer = useRef<number | null>(null);
  const mounted = useRef(true);
  /** True from Withdraw's press until its send ends: a clipboard read that lands then changes nothing. */
  const held = useRef(false);
  /** What is on screen when a send lands: it outlives leaving Withdraw and a change of wallet. */
  const shown = useRef({ active, own });

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current !== null) window.clearInterval(timer.current);
    };
  }, []);

  useKeptDraft(active, [sending, sent, done].some(Boolean), { own, coinKey, amount, preset, to, failure });

  const undo = useCallback(() => {
    if (timer.current === null) return;
    window.clearInterval(timer.current);
    timer.current = null;
    held.current = false;
    setCount(0);
  }, []);

  // Leaving the form, switching senders or losing the opt-in cancels a queued send.
  useLayoutEffect(() => {
    shown.current = { active, own };
    undo();
    if (!active || !undoAccount) return;
    window.addEventListener("pagehide", undo);
    document.addEventListener("visibilitychange", undo);
    return () => {
      window.removeEventListener("pagehide", undo);
      document.removeEventListener("visibilitychange", undo);
    };
  }, [active, own, undoAccount, undo]);

  // Closing Withdraw while one waits to be confirmed: its form goes, so its toast stays until it is read.
  const left = useRef({ sent, onResult });
  useLayoutEffect(() => { left.current = { sent, onResult }; });
  useLayoutEffect(() => {
    if (!active) return;
    return () => {
      const { sent: waiting, onResult: tell } = left.current;
      // A check that is still out tells its own answer.
      if (waiting && !held.current) tell(waiting.result, waiting.ready.amountText, false);
    };
  }, [active]);

  const name = dotSuiName(to);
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

  // Sent stays while the wallet closes; coming back to Withdraw starts a new one.
  if (active !== wasActive) {
    setWasActive(active);
    if (active && done) {
      setDone(null);
      setCoinKey(null);
      setAmount("");
      setPreset(null);
      setTo("");
    }
  }

  if (done) return doneView(done, fee, onDone);

  // Only the wallet that sent it can ask after it. Another one fills in its own form meanwhile.
  const unconfirmed = sent?.ready.own === own ? sent : null;
  const typed = unconfirmed?.ready ?? { coin: { key: coinKey }, amount, to };
  const coin = formCoin(own, coins, typed.coin.key, sending, unconfirmed);
  if (coin === null) {
    return coinList(coins, query, amountsHidden, setQuery, (key) => changeStep(() => {
      setCoinKey(key);
      setAmount("");
      setPreset(null);
      setFailure(null);
    }, () => withdrawField("amount")));
  }

  const lookUpAgain = () => {
    setLookup(null);
    setLookups((n) => n + 1);
  };
  const drawn = withdrawForm({ coin, fee, own, amount: typed.amount, to: typed.to, lookup, count, sending: sending !== null, failure }, {
    focus: focusWithdrawField,
    retryName: lookUpAgain,
  });
  const form = unconfirmed ? checkForm(drawn, unconfirmed.result.message, sending !== null) : drawn;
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
    if (result.status !== "sent") setFailure(failureOf(result));
    else if (result.earlier) setFailure({ message: earlierWords(ready.amountText), cancelled: true });
    else if (seen) setDone({ amountText: ready.amountText, toText: ready.toText, usdText: ready.usdText, digest: result.digest });
    // Landed after Withdraw was left: Withdraw starts over.
    else startOver();
  };

  const fire = async (ready: Ready, check?: WithdrawWaiting) => {
    held.current = true;
    setSending(ready);
    // A check that broke off knows no more than before it.
    const result = await send(ready.coin, ready.atoms, ready.recipient, check?.attempt).catch(() => check ?? UNKNOWN);
    held.current = false;
    const here = mounted.current && shown.current.own === ready.own;
    const seen = here && shown.current.active;
    onResult(result, ready.amountText, seen);
    if (!mounted.current) return;
    setSending(null);
    const waits = result.status === "pending" && result.attempt !== undefined;
    setSent(waits ? { ready, result } : null);
    // Another wallet's form hears of it by the toast alone.
    if (here && !waits) settle(result, ready, seen);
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
    mark: heldCoinMark(coin),
    available: amountsHidden ? `Available ${HIDDEN_AMOUNT}` : form.available,
    amount: typed.amount,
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
    to: typed.to,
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
      terms: form.ready ? [own, undoAccount, coin.coinType, form.ready.atoms, form.ready.recipient].join(" ") : unconfirmed?.result.attempt.digest,
      onPress: () => {
        if (!active || busy || held.current) return;
        if (unconfirmed) void fire(unconfirmed.ready, unconfirmed.result);
        else if (form.ready !== null && preference.status === "ready") start({ own, coin, amount, to, ...form.ready });
      },
    },
    checking: unconfirmed !== null,
    counting: count > 0,
    onUndo: undo,
    onChange: () => {
      if (busy) return;
      // It is no longer on this form: its toast keeps the link, and an equal withdrawal still only asks after it.
      if (unconfirmed) onResult(unconfirmed.result, unconfirmed.ready.amountText, false);
      changeStep(() => {
        setSent(null);
        setCoinKey(null);
        setAmount("");
        setPreset(null);
        setFailure(null);
      }, () => withdrawField("query"));
    },
    announce: form.announce,
  };
}
