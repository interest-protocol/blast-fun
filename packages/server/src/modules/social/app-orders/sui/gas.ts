import { TransactionDataBuilder } from "@mysten/sui/transactions";

import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import { endingAt } from "@blast/core/modules/sponsor/end-time.ts";
import type { SponsorKindRequest } from "@blast/server/modules/sponsor/service.ts";

import type { BuildResult, BuiltTransaction } from "../chains.ts";

/** The phone needs this long to sign and we need it to send, before the gas reservation ends. */
const SEND_MARGIN_MS = 10_000;
/** A trade runs within this time or never: longer than the gas reservation, and less than the 3 minutes a phone accepts. */
const TRADE_ENDS_AFTER_MS = 150_000;
/** Sui's nodes write down a transaction moments after it ran. */
export const WRITTEN_WITHIN_MS = 10_000;

export const coinTypeOf = (assetId: string) => assetId.slice("sui:".length);

type Reserved = Readonly<{ reservation_id: string; transaction_bytes: string; expires_at_ms: number }>;
type Ask = Readonly<{ sender: string; kindBytes: Uint8Array; signal: AbortSignal }> & Pick<BuiltTransaction, "pay" | "receive">;

/** What a built transaction on Sui remembers. `lastEpoch`: Sui runs it in this epoch at the latest. `endMs`: the time its own calls stop it at, for a trade. */
export type SuiFacts = Readonly<{ reservationId: string | null; lastEpoch: number; endMs: number | null }>;

/**
 * The last epoch that the bytes themselves allow. Every transaction we give a phone must have one, no later than the next
 * epoch: without it a signed one could run at any time. Mainnet takes no end in minutes there (protocol 145).
 */
function lastEpochOf(bytes: Uint8Array): number {
  const { expiration } = TransactionDataBuilder.fromBytes(bytes);
  const window = expiration?.$kind === "ValidDuring" ? expiration.ValidDuring : null;
  const [first, last] = [Number(window?.minEpoch ?? NaN), Number(window?.maxEpoch ?? NaN)];
  if (!(last - first === 0 || last - first === 1)) throw new Error("A transaction for the app must end with the next epoch.");
  return last;
}

/** The only way to a transaction that the phone signs on Sui. */
export function suiTransaction(sender: string, bytes: string, { reservationId, endMs }: Pick<SuiFacts, "reservationId" | "endMs">, approveByMs: number, amounts: Pick<BuiltTransaction, "pay" | "receive">): BuiltTransaction {
  const raw = Buffer.from(bytes, "base64");
  const facts: SuiFacts = { reservationId, lastEpoch: lastEpochOf(raw), endMs };
  return {
    payload: { type: "sui_transaction", address: sender, bytes, digest: TransactionDataBuilder.getDigestFromBytes(raw) },
    approveByMs, facts, ...(endMs !== null && { settledByMs: endMs + WRITTEN_WITHIN_MS }), pay: amounts.pay, receive: amounts.receive,
  };
}

export type SuiGasDependencies = Readonly<{
  sponsor: () => Readonly<{ sponsor(request: SponsorKindRequest): Promise<Reserved>; sponsorBatch(request: Extract<SponsorKindRequest, { intent: "trade" }>): Promise<Reserved> }>;
  /** The Privy user of a wallet we registered. */
  ownerOf(address: string): Promise<string>;
  now?: () => number;
}>;

/** Blast's gas for a transaction we built, under the limits that the website's trades and withdrawals have. */
export function createSuiGas({ sponsor, ownerOf, now = Date.now }: SuiGasDependencies) {
  async function reserve(ask: Ask, intent: "trade" | "withdraw"): Promise<BuildResult> {
    const did = await ownerOf(ask.sender);
    const endMs = intent === "trade" ? now() + TRADE_ENDS_AFTER_MS : null;
    const kindBytes = endMs === null ? ask.kindBytes : endingAt(ask.kindBytes, endMs);
    const request = {
      caller: { kind: "privy", did }, presaleId: null, sender: ask.sender, kindBytes, signal: ask.signal,
      // A step is built without its request, also after the app closed. The person stands in for the connection.
      ip: `app:${did}`,
    } as const;
    try {
      const reserved = await (intent === "trade" ? sponsor().sponsorBatch({ ...request, intent }) : sponsor().sponsor({ ...request, intent }));
      return suiTransaction(ask.sender, reserved.transaction_bytes, { reservationId: reserved.reservation_id, endMs }, reserved.expires_at_ms - SEND_MARGIN_MS, ask);
    } catch (error) {
      if (error instanceof PresaleRouteError && (error.code === "budget_exceeded" || error.code === "rate_limited")) return { refused: "network_fee_unavailable" };
      throw error;
    }
  }
  return Object.freeze({
    reserveTrade: (ask: Ask) => reserve(ask, "trade"),
    reserveWithdrawal: (ask: Ask) => reserve(ask, "withdraw"),
  });
}

export type SuiGas = ReturnType<typeof createSuiGas>;
