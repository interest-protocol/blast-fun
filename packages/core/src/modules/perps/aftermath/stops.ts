import { randomBytes } from "node:crypto";
import { bcs } from "@mysten/sui/bcs";
import { blake2b } from "@noble/hashes/blake2.js";
import { z } from "zod";

import type { PartnerFee } from "./contract.ts";

/**
 * A stop loss, a take profit, or both, as one ticket in the account. The chain holds only a hash of it, and one address
 * of ours that may run it: that address can close this position when its price is reached, or drop the ticket, and
 * nothing else. The phone gets every value beside the bytes and works out the same hash before it signs.
 */
export type StopTicket = Readonly<{
  executor: string;
  /** The market's object. */
  market: string;
  direction: "long" | "short";
  /** Dollars in 10^18ths, on the mark price. At least one of the two. */
  stopLoss: bigint | null;
  takeProfit: bigint | null;
  /** Always set, so that a forgotten ticket can't close a later position. */
  expiresAtMs: bigint;
  /** 16 random bytes. They keep the prices secret until the ticket runs. */
  salt: Uint8Array;
  /** What Blast takes when it runs. It is in the hash, so it can't grow later, and the account must still allow it then. */
  fee: PartnerFee | null;
}>;

/** The contract's kinds of ticket. The other one, 1, can also open a position: never use it, and the phone refuses it. */
export const CLOSING_TICKET = 0n;
/** The mark price: Aftermath's index with the order book's average. The order book alone, 1, is easy to push. */
const MARK_PRICE = 2;
/** However large the position is by then. An order that only reduces is cut to the position's size. */
export const WHOLE_POSITION = (1n << 63n) - 1n;
/** What Aftermath wants locked in each ticket. Whoever cancels or runs the ticket gets it. */
export const TICKET_SUI = 1_000_000n;

const Price = bcs.option(bcs.u256());
/** In the contract's own order. The salt follows as raw bytes, without a length. */
const Details = bcs.struct("StopOrderDetails", {
  market: bcs.Address,
  expires_at_ms: bcs.option(bcs.u64()),
  is_limit_order: bcs.bool(),
  trigger_price: bcs.u8(),
  stop_loss: Price,
  take_profit: Price,
  position_is_short: bcs.bool(),
  size: bcs.u64(),
  limit_price: bcs.u64(),
  order_type: bcs.u64(),
  fee: bcs.option(bcs.struct("IntegratorInfo", { integrator_id: bcs.u32(), fee: bcs.u32() })),
});

const whole = z.string().regex(/^-?\d{1,78}$/).transform(BigInt);
const objectId = z.string().regex(/^0x[0-9a-f]{64}$/);
/** `PartnerFee` in what we store. */
export const partnerFeeSchema = z.strictObject({ integratorId: z.number().int().min(0).max(4_294_967_295), fee: z.number().int().min(1).max(10_000_000) });
/** A ticket as it is stored, with its numbers as text. */
export const stopTicketSchema = z.object({
  executor: objectId, market: objectId, direction: z.enum(["long", "short"]), stopLoss: whole.nullable(), takeProfit: whole.nullable(), expiresAtMs: whole,
  salt: z.string().regex(/^[0-9a-f]{32}$/).transform((hex) => new Uint8Array(Buffer.from(hex, "hex"))), fee: partnerFeeSchema.nullable(),
});
/** The values as they were before they were stored. */
export const storedStop = (ticket: unknown): StopTicket => stopTicketSchema.parse(ticket);

export type StopSide = "stop_loss" | "take_profit";
/** Which of the ticket's prices the mark price has reached. The contract has the last word. */
export function reachedAt({ direction, stopLoss, takeProfit }: StopTicket, mark: bigint): StopSide | null {
  const [below, above] = direction === "long" ? [stopLoss, takeProfit] : [takeProfit, stopLoss];
  if (below !== null && mark <= below) return direction === "long" ? "stop_loss" : "take_profit";
  if (above !== null && mark >= above) return direction === "long" ? "take_profit" : "stop_loss";
  return null;
}

export const newSalt = (): Uint8Array => new Uint8Array(randomBytes(16));

/** The ticket's values under the contract's names. */
export function stopValues(stop: StopTicket) {
  if (stop.stopLoss === null && stop.takeProfit === null) throw new RangeError("A ticket needs a stop loss or a take profit.");
  return {
    market: stop.market,
    expires_at_ms: stop.expiresAtMs,
    // At any price: a stop that waits for a better one may never close the position.
    is_limit_order: false,
    trigger_price: MARK_PRICE,
    stop_loss: stop.stopLoss,
    take_profit: stop.takeProfit,
    position_is_short: stop.direction === "short",
    size: WHOLE_POSITION,
    limit_price: 0n,
    order_type: 0n,
    fee: stop.fee && { integrator_id: stop.fee.integratorId, fee: stop.fee.fee },
  };
}

export const stopDetails = (stop: StopTicket): Uint8Array => new Uint8Array([...Details.serialize(stopValues(stop)).toBytes(), ...stop.salt]);
export const stopHash = (stop: StopTicket): Uint8Array => blake2b(stopDetails(stop), { dkLen: 32 });

/** What the phone needs to work out the hash itself: every value under the contract's name, in the order of the hash. */
export const stopProof = (stop: StopTicket) => ({
  type: "aftermath_stop", executor: stop.executor,
  details: Object.fromEntries(Object.entries(stopValues(stop)).map(([name, value]) => [name, typeof value === "bigint" ? String(value) : value])),
  salt: Buffer.from(stop.salt).toString("hex"),
});
