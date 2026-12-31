"use client";

import { TRANSACTION_DELAY_SECONDS } from "#web/components/social/transaction-delay.ts";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import type { SocialTransferFee } from "@blast/core/web/contracts/coins.ts";
import type { WalletWithdrawView, WithdrawPreset } from "#web/components/blast-ui/blocks/home/wallet/WalletWithdraw.tsx";
import { focusWithdrawField, openWithdrawField } from "#web/components/blast-ui/blocks/home/wallet/withdraw-fields.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { dotSuiName, resolveSuiName } from "#web/lib/sui-address-input.ts";

import { useCaptureViewerScope } from "../../SignInGate.tsx";
import { useFormPress } from "../../coins/use-form-press.ts";
import { useCoinDetails } from "../../coins/coin-details.ts";
import { amountsUnknown, maxWithdrawAtoms, type WalletCoinView } from "../../coins/coin-model.ts";
import { whenViewerLeaves } from "../../viewer-left.ts";
import type { WithdrawAttempt } from "../../coins/withdraw-attempt.ts";
import { plainText } from "../../trade/trade-ticket.ts";
import { checkForm, heldCoinMark, heldCoinNote, heldCoinRow, heldCoins, presetText, withdrawForm, type NameLookup, type WithdrawFailure, type WithdrawFormView } from "./wallet-model.ts";

/** How long a typed name.sui rests before it is looked up: one lookup per name, not per key. */
const NAME_LOOKUP_DELAY_MS = 400;

/** A withdrawal that was sent and is not confirmed yet: which one a check asks after. `earlier`: an equal one from before, so the trader's own press sent nothing. */
export type SentAttempt = Readonly<WithdrawAttempt & { digest: string; earlier: boolean }>;
type WithdrawWaiting = Readonly<{ status: "pending"; message: string; attempt: SentAttempt }>;

export type WithdrawSendResult =
  /** `earlier`: see `SentAttempt`. `told`: its toast has said so already. */
  | Readonly<{ status: "sent"; digest: string; earlier?: boolean; told?: true }>
  /** `cancelled`: the trader said no in the wallet; the line under the form stays calm. `digest`: it failed on Sui. `neverSent`: the digest of one that never got there. */
  | Readonly<{ status: "failed"; message: string; digest: string | null; cancelled?: true; neverSent?: string; told?: true }>
  | WithdrawWaiting
  /** Nobody can tell whether anything was sent. */
  | Readonly<{ status: "pending"; message: string; attempt?: undefined }>;

/** `send` broke off without an answer, so the coins may have left. */
const UNKNOWN: WithdrawSendResult = {
  status: "pending",
  message: diagnosticMessage("We can’t tell if this was sent. Check your wallet before trying again.", { code: "execution_unconfirmed" }),
};

/** Its coins on screen may be gone: the wallet has to be read before anything goes out. */
export const WALLET_UNREAD = diagnosticMessage("Your wallet could not be read again, so nothing was sent. Try again.", { code: "service_unavailable" });

export type WithdrawalPreference =
  | { status: "pending" }
  | { status: "error"; retry: () => void }
  | { status: "ready"; undoAccount?: string };

export type WalletWithdrawInput = Readonly<{
  /** False once the wallet closes or leaves Withdraw: an Undo window still open then sends nothing. */
  active: boolean;
  /** False as well while the wallet's last read failed: what waits for a signature then ends. */
  canSign: boolean;
  preference: WithdrawalPreference;
  /** Every coin of the Blast wallet; null while the read is out. */
  coins: readonly WalletCoinView[] | null;
  fee: SocialTransferFee;
  /** The Blast wallet's own address (sending to it is refused). */
  own: string;
  /** Builds, signs and sends one withdrawal (the V1 flow), unless `press` ends before it goes out. With `check` it never sends: it asks after that one. */
  send: (coin: WalletCoinView, atoms: bigint, recipient: string, press: AbortSignal, check?: SentAttempt) => Promise<WithdrawSendResult>;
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
const earlierWords = ({ amountText, coin }: Ready) => `Your earlier withdrawal of ${amountText} went through, and nothing new was sent. Press again to send ${amountsUnknown(coin) ? "" : "another "}${amountText}.`;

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
  if (preference.status === "error") return { verb, block: { reason: "Settings didn’t load. Try again", fix: preference.retry }, working };
  return { verb, waiting: "Checking your settings", working };
}

/** The coin on `own`'s form. A send can take all of it out of the wallet, or the wallet can be read again without it: the form, and its Undo, stay until the countdown and the send have ended. */
function formCoin(own: string, coins: readonly WalletCoinView[] | null, key: string | null, pressed: Ready | null, unconfirmed: Unconfirmed | null): WalletCoinView | null {
  const held = coins?.find((each) => each.key === key) ?? null;
  if (unconfirmed) return held ?? { ...unconfirmed.ready.coin, atoms: 0n, amount: 0, value: 0 };
  return pressed?.own === own ? pressed.coin : held;
}

/** What a press agrees to: the withdrawal on screen, or the question after one that was sent. */
const pressTerms = (ready: Pick<Ready, "atoms" | "recipient"> | null, from: readonly (string | undefined)[], unconfirmed: Unconfirmed | null) =>
  ready ? [...from, ready.atoms, ready.recipient].join(" ") : unconfirmed?.result.attempt.digest;

/**
 * The wallet's Withdraw, live: pick a coin you hold, the amount (Max and presets), a 0x address or a
 * name.sui (looked up once the typing rests), then send immediately unless the account opted into Undo. Key it by the
 * wallet's open, so each open starts fresh; closing or leaving Withdraw (`active` false) cancels an
 * Undo window still open, and the amount and address hold still while it counts.
 */
export function useWalletWithdraw({ active, canSign, coins, fee, own, send, onResult, onDone, preference }: WalletWithdrawInput): WalletWithdrawView {
  const { amountsHidden } = useShellPrefs();
  const undoAccount = preference.status === "ready" ? preference.undoAccount : undefined;
  const [query, setQuery] = useState("");
  const [coinKey, setCoinKey] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [preset, setPreset] = useState<WithdrawPreset | null>(null);
  const [to, setTo] = useState("");
  const [lookup, setLookup] = useState<NameLookup | null>(null);
  const [lookups, setLookups] = useState(0);
  const [counting, setCounting] = useState<Readonly<{ left: number; ready: Ready }> | null>(null);
  const [sending, setSending] = useState<Ready | null>(null);
  const [failure, setFailure] = useState<WithdrawFailure | null>(null);
  const [sent, setSent] = useState<Unconfirmed | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const timer = useRef<number | null>(null);
  const pressOf = useFormPress(canSign, own);
  const captureViewer = useCaptureViewerScope();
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

  const undo = useCallback(() => {
    if (timer.current === null) return;
    window.clearInterval(timer.current);
    timer.current = null;
    held.current = false;
    setCounting(null);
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

  // So does a wallet that can't be read, also when the next read works. The form is still on screen, so it says why.
  useLayoutEffect(() => {
    if (canSign || timer.current === null) return;
    undo();
    setFailure({ message: WALLET_UNREAD, cancelled: false });
  }, [canSign, undo]);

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

  const startOver = () => {
    setCoinKey(null);
    setAmount("");
    setPreset(null);
    setTo("");
  };

  // Another account starts with an empty form.
  const id = useId();
  useEffect(() => whenViewerLeaves(`withdraw-form:${id}`, () => {
    undo();
    setSent(null);
    setDone(null);
    setFailure(null);
    startOver();
  }));

  // Only the wallet that sent it can ask after it. Another one fills in its own form meanwhile.
  const unconfirmed = sent?.ready.own === own ? sent : null;
  const typed = unconfirmed?.ready ?? { coin: { key: coinKey }, amount, to };
  const { coin, details, retry: retryDetails } = useCoinDetails(formCoin(own, coins, typed.coin.key, counting?.ready ?? sending, unconfirmed), active);
  if (done) return doneView(done, fee, onDone);

  const count = counting?.left ?? 0;
  if (coin === null) {
    const rows = coins === null ? null : heldCoins(coins, query);
    const held = coins !== null && coins.some((each) => each.atoms > 0n);
    return {
      step: "list",
      query,
      onQuery: setQuery,
      rows: rows?.map((coin) => heldCoinRow(coin, amountsHidden, "Withdraw")) ?? null,
      onPick: (key) => openWithdrawField("amount", () => {
        setCoinKey(key);
        setAmount("");
        setPreset(null);
        setFailure(null);
      }),
      note: heldCoinNote(rows, held, "No coins yet"),
    };
  }

  const lookUpAgain = () => {
    setLookup(null);
    setLookups((n) => n + 1);
  };
  const drawn = withdrawForm({ coin, details, fee, own, amount: typed.amount, to: typed.to, lookup, count, sending: sending !== null, failure }, {
    focus: focusWithdrawField,
    retryName: lookUpAgain,
    retryDetails,
  });
  const form = unconfirmed ? checkForm(drawn, unconfirmed.result.message, sending !== null) : drawn;
  const busy = count > 0 || sending !== null;
  const locked = busy || unconfirmed !== null;
  const max = maxWithdrawAtoms(coin, fee);

  const settle = (result: WithdrawSendResult, ready: Ready, seen: boolean) => {
    if (result.status !== "sent") setFailure(failureOf(result));
    else if (result.earlier) setFailure({ message: earlierWords(ready), cancelled: true });
    else if (seen) setDone({ amountText: ready.amountText, toText: ready.toText, usdText: ready.usdText, digest: result.digest });
    // Landed after Withdraw was left: Withdraw starts over.
    else startOver();
  };

  const fire = async (ready: Ready, check?: WithdrawWaiting) => {
    held.current = true;
    setSending(ready);
    const sameViewer = captureViewer();
    // A check that broke off knows no more than before it.
    const result = await send(ready.coin, ready.atoms, ready.recipient, pressOf(), check?.attempt).catch(() => check ?? UNKNOWN);
    held.current = false;
    // Whoever signed in since hears nothing of it. Its receipt stays for the one who sent it.
    const mine = sameViewer();
    const here = mine && mounted.current && shown.current.own === ready.own;
    const seen = here && shown.current.active;
    if (mine) onResult(result, ready.amountText, seen);
    if (!mounted.current) return;
    setSending(null);
    const waits = mine && result.status === "pending" && result.attempt !== undefined;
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
    setCounting({ left, ready });
    const interval = window.setInterval(() => {
      if (timer.current !== interval) return;
      if (document.hidden) return undo();
      left -= 1;
      if (left > 0) {
        setCounting({ left, ready });
        return;
      }
      if (timer.current !== null) window.clearInterval(timer.current);
      timer.current = null;
      setCounting(null);
      void fire(ready);
    }, 1000);
    timer.current = interval;
  };

  return {
    step: "form",
    mark: heldCoinMark(coin),
    untyped: form.untyped,
    available: amountsHidden ? `Available ${HIDDEN_AMOUNT}` : form.available,
    amount: typed.amount,
    onAmount: (text) => {
      if (locked) return;
      setAmount(plainText(text));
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
      terms: pressTerms(form.ready, [own, undoAccount, coin.coinType, fee], unconfirmed),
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
      openWithdrawField("query", () => {
        setSent(null);
        setCoinKey(null);
        setAmount("");
        setPreset(null);
        setFailure(null);
      });
    },
    announce: form.announce,
  };
}
