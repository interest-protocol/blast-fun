import type { ClientWithCoreApi, SuiClientTypes } from "@mysten/sui/client";

import { atomsGrouped } from "@blast/core/web/format.ts";
import type { TradeShow } from "#web/components/blast-feel/trade-show.ts";
import type { TradeSettlement } from "./trade-kit.ts";
import type { PressEnd } from "./trade-rounds.ts";

export type TradeWord = "buy" | "sell" | "swap";

/** How long a form waits for a trade whose answer got lost. It is free again after that, and says that the trade may still land. */
export const LOST_ANSWER_MS = 30_000;
/** Of that, how long the trade itself may take to be sent and answered. After it the form is told that nobody knows yet. */
export const ANSWER_MS = 15_000;
/** What a form says meanwhile, and after it. */
export const checkingLast = (side: TradeWord) => `Checking your last ${side}`;
/** What the button asks while another one could be the second. */
export const repeatQuestion = (side: TradeWord) => `You may ${side} twice. Confirm ${side}`;
export const lastMayLand = (side: TradeWord) => `Your last ${side} may still go through. Blast on another device won’t warn you about it. Check your activity before you ${side} again.`;

const feeText = (mist: string) => `${atomsGrouped(mist, 9)}\u00a0SUI`;
/** The most a network fee paid by the wallet can cost, with every digit: the next press agrees to exactly this. */
export const maxFeeText = (mist: string) => `Up to ${feeText(mist)}`;
/** Blast's gas cannot pay this trade: the form asks, and the next press agrees to `maxFeeText`. */
export const walletFeeAsk = (mist: string) => `Blast can’t pay the network fee right now. Nothing was sent. Press again to pay up to ${feeText(mist)}.`;

/** The end of a one-tap trade nobody can speak for. It never says "not bought": a second try could pay twice. */
export const NOBODY_KNOWS = { kind: "failed", message: "Couldn’t check the trade. See your activity before trying again.", unsure: true } as const satisfies PressEnd;

/** What a form being filled in has to say. That its last trade may still land has its own words, and never hides a problem. */
export function formNotice(notice: Readonly<{ message: string; unresolved?: true }> | null, lastTrade: object | null): string | null {
  return notice === null || (notice.unresolved && lastTrade) ? null : notice.message;
}

/** How long one look may take: one that hangs must not hold up the next. */
const LOOK_MS = 10_000;

type Asked = SuiClientTypes.TransactionResult<{ effects: true }>;

/**
 * The effects of the transaction that was asked for, once a checkpoint holds it. Null when the answer is about another
 * one, or contradicts itself: it proves nothing then.
 */
export function settledEffects(result: Asked, digest: string): SuiClientTypes.TransactionEffects | null {
  const transaction = result.Transaction ?? result.FailedTransaction;
  const effects = transaction?.effects;
  if (!effects || transaction.digest !== digest || effects.transactionDigest !== digest || transaction.checkpoint == null) return null;
  return effects.status.success === (result.Transaction !== undefined) ? effects : null;
}

export async function readTradeSettlement(client: ClientWithCoreApi, digest: string): Promise<TradeSettlement> {
  const result = await client.core.getTransaction({ digest, include: { effects: true }, signal: AbortSignal.timeout(LOOK_MS) });
  const effects = settledEffects(result, digest);
  if (effects === null) return "pending";
  return effects.status.success ? "confirmed" : "failed";
}

/** The first wait between looks at a sent trade. Each one is twice the last, up to `FOLLOW_MAX_MS`. */
const FOLLOW_MS = 2_000;
const FOLLOW_MAX_MS = 5 * 60_000;

/**
 * Looks for a sent trade until it settles, whatever is on screen: its form may be closed long before. It never gives up
 * while `wanted`: a lost connection and a trade that is not coming look the same from here, and by then a look is rare.
 * A form that waits for the answer asks for `forMs` only, and the last look is at its end.
 */
export async function followTrade<End extends string>(check: () => Promise<End | "pending">, wanted: () => boolean, forMs = Infinity): Promise<End | "pending"> {
  const end = Date.now() + forMs;
  for (let look = 0; Date.now() < end; look += 1) {
    const wait = Math.min(FOLLOW_MS * 2 ** look, FOLLOW_MAX_MS, end - Date.now());
    await new Promise((resolve) => setTimeout(resolve, wait));
    if (!wanted()) return "pending";
    const now = await check().catch(() => "pending" as const);
    if (now !== "pending") return now;
  }
  return "pending";
}

/** What left the wallet. A curve in another coin was paid through it: "12.4 USDC → 5 SUI". */
export function walletPaid(paid: string | undefined): string | undefined {
  return paid?.split(" → ")[0];
}

/** Ends the coin's own words (`showTrade`) as the trade ended. A sent trade that is followed goes on. */
export function showTapEnd(show: TradeShow, end: PressEnd, currentViewer: boolean, unavailable: string): void {
  if (!currentViewer) show("unknown");
  else if (end.kind === "ok") {
    if (!end.sent) show("confirmed", undefined, end.received ?? walletPaid(end.paid));
  } else if (end.kind === "fallback") show("failed", unavailable);
  else show(end.kind === "failed" && end.unsure ? "unknown" : "failed", end.message);
}
