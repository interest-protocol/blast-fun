import { TransactionDataBuilder } from "@mysten/sui/transactions";

import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import type { SponsorKindRequest } from "@blast/server/modules/sponsor/service.ts";

import type { BuildResult, BuiltTransaction } from "../chains.ts";

/** The phone needs this long to sign and we need it to send, before the gas reservation ends. */
const SEND_MARGIN_MS = 10_000;

export const coinTypeOf = (assetId: string) => assetId.slice("sui:".length);

type Reserved = Readonly<{ reservation_id: string; transaction_bytes: string; expires_at_ms: number }>;
type Ask = Readonly<{ sender: string; kindBytes: Uint8Array; signal: AbortSignal }> & Pick<BuiltTransaction, "pay" | "receive">;

/** What a built transaction on Sui remembers. `sendByMs`: after this it can't be sent any more. */
export type SuiFacts = Readonly<{ reservationId: string | null; sendByMs: number }>;

export function suiTransaction(sender: string, bytes: string, facts: SuiFacts, approveByMs: number, amounts: Pick<BuiltTransaction, "pay" | "receive">): BuiltTransaction {
  return {
    payload: { type: "sui_transaction", address: sender, bytes, digest: TransactionDataBuilder.getDigestFromBytes(Buffer.from(bytes, "base64")) },
    approveByMs, facts, pay: amounts.pay, receive: amounts.receive,
  };
}

export type SuiGasDependencies = Readonly<{
  sponsor: () => Readonly<{ sponsor(request: SponsorKindRequest): Promise<Reserved>; sponsorBatch(request: Extract<SponsorKindRequest, { intent: "trade" }>): Promise<Reserved> }>;
  /** The Privy user of a wallet we registered. */
  ownerOf(address: string): Promise<string>;
}>;

/** Blast's gas for a transaction we built, under the limits that the website's trades and withdrawals have. */
export function createSuiGas({ sponsor, ownerOf }: SuiGasDependencies) {
  async function reserve(ask: Ask, intent: "trade" | "withdraw"): Promise<BuildResult> {
    const did = await ownerOf(ask.sender);
    const request = {
      caller: { kind: "privy", did }, presaleId: null, sender: ask.sender, kindBytes: ask.kindBytes, signal: ask.signal,
      // A step is built without its request, also after the app closed. The person stands in for the connection.
      ip: `app:${did}`,
    } as const;
    try {
      const reserved = await (intent === "trade" ? sponsor().sponsorBatch({ ...request, intent }) : sponsor().sponsor({ ...request, intent }));
      return suiTransaction(ask.sender, reserved.transaction_bytes, { reservationId: reserved.reservation_id, sendByMs: reserved.expires_at_ms }, reserved.expires_at_ms - SEND_MARGIN_MS, ask);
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
