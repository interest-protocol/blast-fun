import { normalizeSuiAddress } from "@mysten/sui/utils";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

import { NOT_FINISHED, type ShownTrade } from "#web/components/blast-feel/trade-show.ts";
import type { TradeBatchBuild, TradeBatchReason } from "@blast/core/modules/social/contracts/trade-batch.ts";
import { rememberedWalletName } from "#web/components/sign-in/wallet-sign-in-client.ts";
import { withoutDiagnostic } from "#web/lib/errors.ts";

import type { TradeAction } from "../coins/swap-model.ts";
import type { BatchAsk, BatchEnd, BatchStopped, Landed } from "./batch-send.ts";
import type { SentTrade } from "./sent-trades.ts";
import type { TradeKit, TradeLook } from "./trade-kit.ts";
import { NOBODY_KNOWS } from "./trade-settlement.ts";
import { inTime, inTurn, NotSent, pressPrice, STEP_MS, type TurnNews } from "./trade-turns.ts";

/**
 * One-tap trades pressed one after the other leave together, as one transaction and one wallet pop-up (Jose,
 * 2026-12-24: ten clicks, fewer than ten pop-ups, and it feels good).
 *
 * There is no timer to wait for: a press waits for its own price anyway, and whoever presses meanwhile joins. One round
 * is on its way at a time, because trades that take SUI from the wallet cannot run beside each other. The next one
 * gathers meanwhile, priced and ready, and leaves the moment the wallet is free.
 */

/** Most coins of one round. A ninth opens the next. Ours: 8 real coins fit twice in a transaction, and fewer can fail together. */
export const ROUND_MAX = 8;
/** With a wallet that asks: how long after the last press its window opens, so it does not cover the next one. */
const QUIET_MS = 700;
/** And how long after the first press at the latest. */
const ASKED_WITHIN_MS = 3_000;
/** With the Blast wallet, which never asks: how long a slow price holds up the others. */
const SENT_WITHIN_MS = 1_500;
/** A price that takes longer is no longer the price of the press. */
const PRICE_WITHIN_MS = 5_000;
/** A press that could not leave by then never does: nobody expects it any more. */
export const LONGEST_PRESS_MS = 45_000;
/** How long a finished round stays to be read, and one with a reason in it. The next one takes its place at once. */
const DONE_MS = 3_000;
const REASON_MS = 5_000;

export type RoundPhase = "gathering" | "building" | "signing" | "landing" | "done";
export type RoundCoin = Readonly<{
  id: number;
  state: "pricing" | "waiting" | "buying" | "bought" | "not_bought" | "unknown";
  why?: string;
}> & Pick<ShownTrade, "side" | "coin" | "symbol" | "amount" | "iconUrl">;
export type Round = Readonly<{
  id: number;
  phase: RoundPhase;
  /** The trader's own wallet opens a window for it. */
  asks: boolean;
  /** That wallet's name, when this browser knows it: "Slush". */
  walletName: string | null;
  coins: readonly RoundCoin[];
}>;
/** `out`: on its way, or just done. `next`: still gathering. */
export type Rounds = Readonly<{ out: Round | null; next: Round | null }>;

const NONE: Rounds = { out: null, next: null };

/** The rounds of each wallet, for whoever shows them. */
export const tradeRounds = createStore<ReadonlyMap<string, Rounds>>()(() => new Map());

export function useTradeRounds(wallet: string): Rounds {
  return useStore(tradeRounds, (rounds) => rounds.get(wallet) ?? NONE);
}

/** How a press ended. */
export type PressEnd =
  /** `paid`: when that was not the amount pressed. `received`: what a sale brought in. */
  | Readonly<{ kind: "ok"; sent: false; digest: string; paid?: string; received?: string }>
  /** Sui does not show it yet, and `recheck` finds out. */
  | Readonly<{ kind: "ok"; sent: true; digest: string; paid?: string; recheck: () => Promise<TradeLook> }>
  /** `unsure`: it may have been sent, and nobody could say. */
  /** `ask`: nothing was sent, because these trades may still go through. A press that knows of them (`knows`) goes out. */
  | Readonly<{ kind: "failed"; message: string; unsure?: true; ask?: readonly string[] }>
  /** The trader said no: nothing was sent. `together`: with every other buy that waited, which one message says. */
  | Readonly<{ kind: "cancelled"; message: string; together?: true }>
  /** Only a coin a tap cannot route on its own could pay: the trade sheet opens on it. */
  | Readonly<{ kind: "review"; message: string; action: TradeAction }>
  /** One tap cannot do it (a sale to join). */
  | Readonly<{ kind: "fallback" }>;

/** A press with its price: what it asks for, and how to say what came of it. */
export type PricedPress = Readonly<{
  ask: BatchAsk;
  /** What it pays, when that is not the amount pressed. */
  paid?: string;
  /** The wallet signed it, and it goes out now. */
  signed?: (digest: string) => void;
  /** It is on Sui. Returns what the transaction itself says about the money. */
  landed?: (transaction: Landed) => Readonly<{ paid?: string; received?: string }>;
}>;

export type RoundPress = Readonly<{
  shown: ShownTrade;
  /** The open trades the trader was told of, and pressed again. */
  knows?: readonly string[];
  kit: Pick<TradeKit, "batch">;
  isCurrentViewer: () => boolean;
  /** Asks the price, once, at the press. */
  price: () => Promise<PricedPress | Readonly<{ end: PressEnd }>>;
  /** Hears that the press waits for the trades before it, and that its turn has come. */
  turn: (now: TurnNews) => void;
  /** Called once, with how it ended. */
  ended: (end: PressEnd) => void;
}>;

type Press = RoundPress & { readonly id: number; readonly at: number; priced?: PricedPress; expiry?: ReturnType<typeof setTimeout>; waits?: boolean; over?: true; /** What it was sent as. */ digest?: string; /** The same trades that were on their way when it was pressed: it was meant to go next to them. */ readonly beside: readonly Press[] };

const WHY = {
  no_market: "No market for this trade yet.",
  price_moved: "The price moved past your slippage.",
  insufficient_balance: "Not enough left in your wallet.",
  cannot_trade: "Sui would refuse this trade.",
  try_again: "Its price came too late. Try again.",
} as const satisfies Record<TradeBatchReason, string>;
const WALLET_OPEN = "Your wallet was still open on the trades before it.";
const ROUND_SLOW = "The trades before it took too long.";
const TAKEN_OUT = "You took it out.";
const BUYS_CANCELED = "Waiting buys canceled";
const BUY_TAKEN_OUT: PressEnd = { kind: "cancelled", message: BUYS_CANCELED, together: true };
const stoppedToo = (symbol: string) => `An earlier ${symbol} trade may still go through and stopped this one too. Nothing was sent. Try again.`;
const NOT_STARTED = "Nothing was sent. Try again.";

const failed = (message: string): PressEnd => ({ kind: "failed", message });

/** What is kept of a press that is sent, for whoever looks for it later. */
function sentCoin({ shown: { side, coin, symbol, amount, iconUrl }, priced }: Press): SentTrade["coins"][number] {
  const trade = priced!.ask.trade;
  return { side, coin, symbol, amount, iconUrl, launchId: "launch_id" in trade ? trade.launch_id : undefined };
}

/** Why a coin of a round that Sui refused was not traded. */
function refusedWhy(press: Press, end: Extract<BatchEnd, { status: "failed" }>, round: readonly Press[]): string {
  if (end.busy) return `Sui was too busy. Nothing was ${press.shown.side === "buy" ? "bought" : "sold"}.`;
  const culprit = round.find(({ priced }) => priced?.ask.trade.coin_type === end.coin);
  if (!culprit || culprit === press) return "It failed on Sui. You can try again.";
  return `${culprit.shown.symbol} failed on Sui and stopped this one too. You can try again.`;
}

function endState(end: PressEnd): RoundCoin["state"] {
  if (end.kind === "ok") return "bought";
  return end.kind === "failed" && end.unsure ? "unknown" : "not_bought";
}

let ids = 0;

/** One wallet's presses: those that gather, and the round on its way. */
function walletRounds(wallet: string) {
  let waiting: readonly Press[] = [];
  let nextId = ++ids;
  /** Until the wallet is known: a window that opens too early is worse than half a second. */
  let asks = true;
  /** This tab holds the wallet's turn, or stands in line for it. */
  let leaving = false;
  /** The presses of the round on its way. */
  let out: readonly Press[] = [];
  let closing: ReturnType<typeof setTimeout> | undefined;
  let clearing: ReturnType<typeof setTimeout> | undefined;

  const read = () => tradeRounds.getState().get(wallet) ?? NONE;
  const signs = () => ({ asks, walletName: asks ? rememberedWalletName(normalizeSuiAddress(wallet)) : null });
  const show = (change: Partial<Rounds>) => tradeRounds.setState((all) => new Map(all).set(wallet, { ...read(), ...change }), true);
  const showNext = () => show({
    next: waiting.length === 0 ? null : { id: nextId, phase: "gathering", ...signs(), coins: waiting.map((press) => coinOf(press, press.priced ? "waiting" : "pricing")) },
  });

  function coinOf({ id, shown: { side, coin, symbol, amount, iconUrl } }: Press, state: RoundCoin["state"]): RoundCoin {
    return { id, side, coin, symbol, amount, iconUrl, state };
  }

  /** The round on its way, if it still is this one. */
  function change(round: number, next: (out: Round) => Round) {
    const { out } = read();
    if (out?.id === round) show({ out: next(out) });
  }

  function mark(round: number, press: Press, state: RoundCoin["state"], why?: string) {
    change(round, (out) => ({ ...out, coins: out.coins.map((coin) => coin.id === press.id ? { ...coin, state, ...(why ? { why: withoutDiagnostic(why) } : {}) } : coin) }));
  }

  function end(press: Press, how: PressEnd) {
    if (press.over) return;
    press.over = true;
    clearTimeout(press.expiry);
    press.ended(how);
  }

  /** Ends a press that still waits. */
  function leave(press: Press, how: PressEnd) {
    waiting = waiting.filter((each) => each !== press);
    showNext();
    end(press, how);
    consider();
  }

  /** Takes out every buy that still waits. False when there is none. */
  function dropBuys(): boolean {
    const buys = waiting.filter(({ shown }) => shown.side === "buy");
    for (const press of buys) leave(press, BUY_TAKEN_OUT);
    return buys.length > 0;
  }

  /** Lets presses wait, in the order they were made, until each is `LONGEST_PRESS_MS` old. */
  function gather(presses: readonly Press[]) {
    for (const press of presses) press.expiry = setTimeout(() => leave(press, failed(read().out?.phase === "signing" ? WALLET_OPEN : ROUND_SLOW)), press.at + LONGEST_PRESS_MS - Date.now());
    waiting = [...waiting, ...presses].sort((a, b) => a.id - b.id);
    showNext();
  }

  /** The presses that stand behind trades on their way hear it. */
  function tellWaiting() {
    for (const press of waiting) {
      if (!press.priced || press.waits) continue;
      press.waits = true;
      press.turn("waiting");
    }
  }

  /** When the gathering round may leave: at once when every price is in, unless a wallet window would cover the next press. */
  function closesAt(): number {
    const first = waiting[0]!.at;
    const all = waiting.every((press) => press.priced);
    if (!asks) return all ? 0 : first + SENT_WITHIN_MS;
    const latest = first + ASKED_WITHIN_MS;
    return all ? Math.min(latest, Math.max(...waiting.map((press) => press.at)) + QUIET_MS) : latest;
  }

  /** Sends the gathered presses off when it is time and the wallet is free. */
  function consider() {
    clearTimeout(closing);
    if (leaving) return tellWaiting();
    if (!waiting.some((press) => press.priced)) return;
    const wait = closesAt() - Date.now();
    if (wait > 0) {
      closing = setTimeout(consider, wait);
      return;
    }
    leaving = true;
    // Its line is shared by every tab, and by the trades of every form.
    void inTurn(wallet, null, go, (now) => { if (now === "waiting") tellWaiting(); }).catch(() => undefined).finally(() => {
      leaving = false;
      consider();
    });
  }

  async function go() {
    for (const press of waiting) if (!press.isCurrentViewer()) leave(press, failed("Your account changed. Nothing was sent."));
    const round = nextId;
    let going = takePriced();
    if (going.length === 0) return;
    nextId = ++ids;
    showNext();
    tellWaiting();
    clearTimeout(clearing);
    show({ out: { id: round, phase: "building", ...signs(), coins: going.map((press) => coinOf(press, "buying")) } });
    // Only the Blast wallet signs a second time: it asks nobody.
    out = going;
    for (let again = false; going.length > 0; again = true) going = await attempt(round, going, again);
    out = [];
    settle(round);
  }

  /** The first priced presses, each of another coin: one transaction trades a coin once. */
  function takePriced(): readonly Press[] {
    const coins = new Set<string>();
    const taken = new Set(waiting.filter((press) => {
      if (!press.priced || coins.size === ROUND_MAX || coins.has(press.shown.coin)) return false;
      coins.add(press.shown.coin);
      return true;
    }));
    for (const press of taken) {
      clearTimeout(press.expiry);
      if (!press.waits) continue;
      press.waits = false;
      press.turn("going");
    }
    waiting = waiting.filter((press) => !taken.has(press));
    return [...taken];
  }

  const finish = (round: number, press: Press, how: PressEnd) => {
    if (press.over) return;
    mark(round, press, endState(how), "message" in how ? how.message : undefined);
    end(press, how);
  };

  function finishStopped(round: number, inside: readonly Press[], stopped: BatchStopped | null, sent: boolean) {
    // A no to the countdown is a no to every buy behind it: each would count down and buy by itself.
    const together = stopped?.delayed === true && dropBuys();
    for (const press of inside) finish(round, press, together && press.shown.side === "buy" ? BUY_TAKEN_OUT : stoppedEnd(stopped, sent));
  }

  /** Builds, signs and sends these presses as one transaction. Returns those to build once more. */
  async function attempt(round: number, going: readonly Press[], again: boolean): Promise<readonly Press[]> {
    let sent = false;
    let inside = going;
    try {
      const [batch, deps] = await inTime(() => Promise.all([import("./batch-send.ts"), going[0]!.kit.batch()]), STEP_MS, () => new NotSent(NOT_STARTED));
      if ("refused" in deps) throw new batch.BatchStopped(deps.refused);
      const from = await batch.batchSigner(deps, wallet);
      asks = from.asks;
      change(round, (out) => ({ ...out, ...signs() }));
      const single = inside = withoutRepeats(batch, round, going);
      if (single.length === 0) return [];
      const build = await batch.askForBatch(deps, single.map((press) => press.priced!.ask), from.signer.address);
      inside = sortOut(round, single, build);
      if (build.transaction === null) return [];
      const signed = await batch.signBatch(deps, from.signer, { ...build, transaction: build.transaction }, () => { if (asks) change(round, (out) => ({ ...out, phase: "signing" })); });
      // The wallet can stay open for minutes: another form or tab may have sent the same trade meanwhile.
      inside = withoutRepeats(batch, round, inside, true);
      if (inside.length === 0) return [];
      change(round, (out) => ({ ...out, phase: "landing" }));
      for (const press of inside) {
        press.digest = signed.digest;
        press.priced!.signed?.(signed.digest);
      }
      sent = true;
      const result = await batch.sendBatch(deps, signed, wallet, inside.map(sentCoin));
      if (result.status === "failed" && !asks && !again) return inside;
      for (const press of inside) report(round, press, result, inside);
    } catch (error) {
      const stopped = isStopped(error) ? error : null;
      if (stopped?.why === "unused" && !asks && !again) return inside;
      finishStopped(round, inside, stopped, sent);
    }
    return [];
  }

  /**
   * Ends the presses that could trade a second time: a trade of the same coin and side may still go through, sent from
   * any form or tab. Returns the others. `signed`: they are one transaction by now, so one of them stops them all.
   */
  function withoutRepeats({ repeatOf }: typeof import("./batch-send.ts"), round: number, presses: readonly Press[], signed = false): readonly Press[] {
    const checked = presses.map((press) => ({
      press, repeat: repeatOf(wallet, press.priced!.ask, press.shown.side, [...press.knows ?? [], ...press.beside.flatMap(({ digest }) => digest ?? [])]),
    }));
    const first = checked.find(({ repeat }) => repeat !== null);
    if (!first) return presses;
    const others = signed ? stoppedToo(first.press.shown.symbol) : null;
    return checked.flatMap(({ press, repeat }) => {
      const message = repeat?.why ?? others;
      if (message === null) return press;
      finish(round, press, { ...failed(message), ...(repeat?.ask && { ask: repeat.ask }) });
      return [];
    });
  }

  /** Ends what the server left out, keeps what waits for the next transaction, and returns the trades in this one. */
  function sortOut(round: number, going: readonly Press[], build: TradeBatchBuild): readonly Press[] {
    const coinType = (press: Press) => press.priced!.ask.trade.coin_type;
    const reasons = new Map(build.left_out.map(({ coin_type, reason }) => [coin_type, reason]));
    const held = new Set(build.later);
    const later = going.filter((press) => held.has(coinType(press)));
    if (later.length > 0) {
      change(round, (out) => ({ ...out, coins: out.coins.filter((coin) => !later.some((press) => press.id === coin.id)) }));
      gather(later);
      tellWaiting();
    }
    for (const press of going) {
      const reason = reasons.get(coinType(press));
      if (reason) finish(round, press, failed(WHY[reason]));
    }
    return going.filter((press) => !held.has(coinType(press)) && !reasons.has(coinType(press)));
  }

  function report(round: number, press: Press, result: BatchEnd, inside: readonly Press[]) {
    if (result.status === "failed") return finish(round, press, failed(refusedWhy(press, result, inside)));
    const { paid, landed } = press.priced!;
    if (result.status === "landed") {
      return finish(round, press, { kind: "ok", sent: false, digest: result.transaction.digest, ...(paid ? { paid } : {}), ...landed?.(result.transaction) });
    }
    // Nobody can say yet. Its coin goes on looking, and the wallet's next round may leave.
    mark(round, press, "unknown", NOT_FINISHED);
    end(press, { kind: "ok", sent: true, digest: result.digest, recheck: result.check, ...(paid ? { paid } : {}) });
  }

  /** A round with nothing left on its way is done, and goes once it was read. */
  function settle(round: number) {
    const { out } = read();
    if (out?.id !== round || out.phase === "done" || out.coins.some((coin) => coin.state === "buying")) return;
    const coins = out.coins.length > 0;
    show({ out: coins ? { ...out, phase: "done" } : null });
    if (coins) clearing = setTimeout(() => { if (read().out?.id === round) show({ out: null }); }, out.coins.some((coin) => coin.why) ? REASON_MS : DONE_MS);
  }

  return {
    press(input: RoundPress) {
      const { side, coin } = input.shown;
      const press: Press = { ...input, id: ++ids, at: Date.now(), beside: [...out, ...waiting].filter(({ shown }) => shown.side === side && shown.coin === coin) };
      if (waiting.length === 0) void knowWallet(input.kit).catch(() => undefined);
      gather([press]);
      void pressPrice(input.price, PRICE_WITHIN_MS).then((answer) => {
        if (press.over) return;
        if ("end" in answer) return leave(press, answer.end);
        press.priced = answer;
        showNext();
        consider();
      }, (error: unknown) => leave(press, failed(error instanceof NotSent ? error.message : NOT_STARTED)));
    },
    drop(id: number): boolean {
      const press = waiting.find((each) => each.id === id);
      if (press) leave(press, { kind: "cancelled", message: TAKEN_OUT });
      return press !== undefined;
    },
    dropBuys,
  };

  async function knowWallet(kit: RoundPress["kit"]) {
    const deps = await kit.batch();
    const known = "refused" in deps ? null : await deps.wallet();
    if (!known) return;
    asks = known.signer !== "privy";
    showNext();
    consider();
  }
}

/** The batch's own way to stop. Its code is loaded only once a round leaves, so its class is not here. */
function isStopped(error: unknown): error is BatchStopped {
  return error instanceof Error && "why" in error;
}

function stoppedEnd(stopped: BatchStopped | null, sent: boolean): PressEnd {
  if (stopped) return { kind: stopped.why === "cancelled" ? "cancelled" : "failed", message: stopped.message };
  return sent ? NOBODY_KNOWS : failed(NOT_STARTED);
}

const wallets = new Map<string, ReturnType<typeof walletRounds>>();

/** Puts a press in its wallet's next round. From here on it always ends (`ended`), on any page. */
export function pressTrade(press: RoundPress): void {
  const { wallet } = press.shown;
  let rounds = wallets.get(wallet);
  if (!rounds) wallets.set(wallet, rounds = walletRounds(wallet));
  rounds.press(press);
}

/** Takes a press out that still waits; one on its way stays. */
export function dropPress(id: number): void {
  for (const rounds of wallets.values()) if (rounds.drop(id)) return;
}

/** Takes out every buy of a wallet that still waits. False when there is none. */
export function dropWaitingBuys(wallet: string): boolean {
  return wallets.get(wallet)?.dropBuys() ?? false;
}
