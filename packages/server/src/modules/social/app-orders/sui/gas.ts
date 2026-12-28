import { bcs } from "@mysten/sui/bcs";
import { TransactionDataBuilder } from "@mysten/sui/transactions";

import { observeMetric } from "@blast/core/lib/metrics.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import type { AppPerpVenue } from "@blast/core/modules/social/contracts/app-perps.ts";
import { evaluateAppPerp } from "@blast/core/modules/sponsor/app-perps.ts";
import { tradeEnd } from "@blast/core/modules/sponsor/app-contracts.ts";
import { APP_ENDS_AFTER_MS, endingAt } from "@blast/core/modules/sponsor/end-time.ts";
import type { SponsorKindRequest } from "@blast/server/modules/sponsor/service.ts";

import type { BuildResult, BuiltTransaction } from "../chains.ts";

/** The phone needs this long to sign and we need it to send, before the gas reservation ends. */
const SEND_MARGIN_MS = 10_000;
/** Sui's nodes write down a transaction moments after it ran. */
export const WRITTEN_WITHIN_MS = 10_000;

export const coinTypeOf = (assetId: string) => assetId.slice("sui:".length);

type Reserved = Readonly<{ reservation_id: string; transaction_bytes: string; expires_at_ms: number }>;
type Ask = Readonly<{ sender: string; kindBytes: Uint8Array; signal: AbortSignal }> & Pick<BuiltTransaction, "pay" | "receive">;

/** What a built transaction on Sui remembers. `lastEpoch`: Sui runs it in this epoch at the latest. `endMs`: the time its own calls stop it at. A USDC withdrawal has none: Sui takes no other call in a transfer without gas. */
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
  /** Who may run a stop, and whether Blast pays the deposit of one more. Without it no transaction makes a stop. */
  stops?: Readonly<{ executor(): string | null; /** Counts it. */ allowed(did: string): Promise<boolean> }>;
  now?: () => number;
}>;

/** Blast's gas for a transaction we built, under the limits that the website's trades and withdrawals have. */
export function createSuiGas({ sponsor, ownerOf, stops, now = Date.now }: SuiGasDependencies) {
  async function reserve(ask: Ask, intent: "trade" | "withdraw" | "perp", endMs: number): Promise<BuildResult> {
    const did = await ownerOf(ask.sender);
    const request = {
      caller: { kind: "privy", did }, presaleId: null, sender: ask.sender, kindBytes: ask.kindBytes, signal: ask.signal,
      // A step is built without its request, also after the app closed. The person stands in for the connection.
      ip: `app:${did}`,
    } as const;
    try {
      const reserved = await (intent === "trade" ? sponsor().sponsorBatch({ ...request, intent }) : sponsor().sponsor({ ...request, intent }));
      return suiTransaction(ask.sender, reserved.transaction_bytes, { reservationId: reserved.reservation_id, endMs }, reserved.expires_at_ms - SEND_MARGIN_MS, ask);
    } catch (error) {
      // Two open reservations are no answer: one of them ends within two minutes, and the next look asks again.
      const spent = error instanceof PresaleRouteError && (error.code === "rate_limited" || (error.code === "budget_exceeded" && error.extra.reason !== "open_reservations"));
      if (spent) return { refused: "network_fee_unavailable" };
      throw error;
    }
  }
  async function reserveEnding({ contractsVersion, ...ask }: Ask & Readonly<{ contractsVersion: number }>, intent: "trade" | "perp"): Promise<BuildResult> {
    const endMs = now() + APP_ENDS_AFTER_MS;
    const kindBytes = endingAt(ask.kindBytes, endMs);
    // As the phone checks it: a trade that ends in another way is one it would not sign.
    if (tradeEnd(bcs.TransactionKind.parse(kindBytes), contractsVersion)?.endMs !== endMs) {
      observeMetric("social.app_order", { outcome: "contracts_refused", code: "trade_end" });
      return { refused: "no_route" };
    }
    return reserve({ ...ask, kindBytes }, intent, endMs);
  }
  return Object.freeze({
    /** Adds the trade's end. Its builder has checked everything before it. */
    reserveTrade: (ask: Ask & Readonly<{ contractsVersion: number }>) => reserveEnding(ask, "trade"),
    /** A perps step under its own rules, checked here against the calls that the phone knows. */
    async reservePerp({ venue, ...ask }: Ask & Readonly<{ contractsVersion: number; venue: AppPerpVenue }>): Promise<BuildResult> {
      const checked = evaluateAppPerp({ kind: bcs.TransactionKind.parse(ask.kindBytes), sender: ask.sender, contractsVersion: ask.contractsVersion, venue, pays: ask.pay.atoms, executor: stops?.executor() ?? null });
      if (!checked.allowed) {
        observeMetric("social.app_order", { outcome: "contracts_refused", code: checked.code });
        return { refused: "no_route" };
      }
      // Anything else, a way out first of all, asks no limit.
      if (checked.newStop && !(await stops!.allowed(await ownerOf(ask.sender)))) return { refused: "network_fee_unavailable" };
      return reserveEnding(ask, "perp");
    },
    /** Adds the withdrawal's end, the same as a trade's. */
    async reserveWithdrawal(ask: Ask): Promise<BuildResult> {
      const endMs = now() + APP_ENDS_AFTER_MS;
      return reserve({ ...ask, kindBytes: endingAt(ask.kindBytes, endMs) }, "withdraw", endMs);
    },
  });
}

export type SuiGas = ReturnType<typeof createSuiGas>;
