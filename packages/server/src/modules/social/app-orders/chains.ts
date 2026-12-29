import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { AppPerpAction, AppPerpVenue } from "@blast/core/modules/social/contracts/app-perps.ts";
import type { AppApproval, AppChain, AppQuoteRefusal, AppStopReason } from "@blast/core/modules/social/contracts/app-orders.ts";

import type { PerpAccount, PerpEnd } from "./perps/actions.ts";
import type { PerpStepAsk } from "./store.ts";

/**
 * What each chain and each bridge brings to an order. The order itself (`machine.ts`, the store and the routes) knows no
 * chain: it asks these ports, and `Ports` names them. None of them stores anything or decides an order's state.
 */

/** Dollars are atoms of USDC or USDG, both with 6 decimals. */
export type DollarAtoms = bigint;

/** A transaction for the phone: `payload` goes to the app as it is, inside `to_approve`. */
export type BuiltTransaction = Readonly<{
  payload: Readonly<{ type: AppApproval["type"] }> & Readonly<Record<string, unknown>>;
  /** After this, an unsigned transaction is useless and may be built again. */
  approveByMs: number;
  /** Once approved, its chain says by then what became of it. Not set where nobody can say. */
  settledByMs?: number;
  /** When its building began. The order sets it: what the wallet spent since then can make the bytes useless. */
  builtAtMs?: number;
  /** What the port itself needs to check and settle it. Plain JSON: it is stored with the step. */
  facts: Readonly<Record<string, unknown>>;
  /** What leaves and the least that comes back, as built. */
  pay: Readonly<{ assetId: string; atoms: bigint }>;
  /** `promised`: the transaction or its signed order enforces `minAtoms`. False when it is only the service's price. */
  receive: Readonly<{ assetId: string; minAtoms: bigint; to: string; promised: boolean }>;
}>;

export type BuildResult = BuiltTransaction | Readonly<{ refused: AppStopReason }>;

/** Ready to send, and not sent. `reference` finds its result later, whatever happens to the answer of `send`. */
export type SignedTransaction = Readonly<{ reference: string; sendable: Uint8Array }>;

export type Outcome =
  | Readonly<{ status: "landed"; transactionId: string; receivedAtoms: bigint | null }>
  | Readonly<{ status: "failed"; transactionId: string }>
  /** Proven: it never ran and never can. A missing answer or a node that is behind is `unknown`. */
  | Readonly<{ status: "never" }>
  | Readonly<{ status: "unknown" }>;

export type ChainPort = Readonly<{
  chain: AppChain;
  /**
   * Checks that the approval is this wallet's, for exactly the built bytes, and adds Blast's fee payment. Sends nothing.
   * Null refuses the approval; the step then still waits for a good one. `key` names this one attempt for good: a chain that
   * knows no transaction id before sending uses it as its reference and its idempotency key.
   */
  sign(ask: Readonly<{
    built: BuiltTransaction;
    approval: AppApproval;
    wallet: Readonly<{ walletId: string; address: string }>;
    key: string;
  }>): Promise<SignedTransaction | null>;
  /** Gives back what a transaction reserved that nobody will sign. Safe to repeat. A chain that reserves nothing has none. */
  release?(built: BuiltTransaction): Promise<void>;
  /** Safe to repeat with the same `signed`. An error says nothing about whether it ran. */
  send(signed: SignedTransaction): Promise<void>;
  outcome(signed: SignedTransaction, built: BuiltTransaction, signal: AbortSignal): Promise<Outcome>;
  /** What the wallet holds of one coin, or null when it cannot be read now. Null is never zero. */
  balance(address: string, assetId: string, signal: AbortSignal): Promise<bigint | null>;
}>;

/** Estimated: the network fee and the deposits that Blast pays. Counted for each person and day. */
type BlastCost = Readonly<{ blastCostUsd: DollarAtoms }>;

export type TradeAsk = Readonly<{
  side: "buy" | "sell";
  assetId: string;
  /** Dollars for a buy, the coin's atoms for a sale. Blast's fee is inside. */
  payAtoms: bigint;
  slippageBps: number;
  /** For a price: the rate in our settings. For a build: what the price showed, and a trade that takes another is `price_changed`. */
  feeBps: number;
  /** The number of the contract list in the app (`app-contracts.ts`): the phone signs nothing else. */
  contractsVersion: number;
}>;
export type TradePrice = Readonly<{
  receiveAtoms: bigint;
  minReceiveAtoms: bigint;
  /** What Blast really takes: none where a trade has no swap to take it from. */
  blastFeeBps: number;
  blastFeeUsd: DollarAtoms;
  /** Another launchpad's own fees, already in the amounts. */
  launchpad: Readonly<{ feeBps: number; feeUsd: DollarAtoms; creatorFeeBps: number; creatorFeeUsd: DollarAtoms }> | null;
  priceImpactBps: number | null;
} & BlastCost>;

/** Why there is no price, with the facts the app shows beside it (`{ max_usd }`). */
export type PriceRefusal = Readonly<{ refused: AppQuoteRefusal["code"]; details?: Readonly<Record<string, unknown>> }>;

export type TradePort = Readonly<{
  chain: AppChain;
  price(ask: TradeAsk, signal: AbortSignal): Promise<TradePrice | PriceRefusal>;
  /** A fresh route that still gives at least `minReceiveAtoms`, else `price_changed`. */
  build(ask: TradeAsk & Readonly<{ sender: string; minReceiveAtoms: bigint }>, signal: AbortSignal): Promise<BuildResult>;
}>;

export type MovePrice = Readonly<{ arriveAtoms: DollarAtoms; minArriveAtoms: DollarAtoms; promised: boolean; seconds: number } & BlastCost>;
export type MoveProgress =
  | Readonly<{ status: "arrived"; atoms: DollarAtoms; transactionId: string }>
  | Readonly<{ status: "refunded"; atoms: DollarAtoms }>
  | Readonly<{ status: "moving" }>;

/** One direct direction. A direction through a third chain is two of these. */
export type MovePort = Readonly<{
  from: AppChain;
  to: AppChain;
  minUsd: DollarAtoms;
  price(sendAtoms: DollarAtoms, signal: AbortSignal): Promise<MovePrice | Readonly<{ refused: AppStopReason }>>;
  build(ask: Readonly<{ sender: string; recipient: string; sendAtoms: DollarAtoms; minArriveAtoms: DollarAtoms }>, signal: AbortSignal): Promise<BuildResult>;
  /** Reads only the bridge and the receiving chain. No answer is `moving`. */
  progress(signed: SignedTransaction, built: BuiltTransaction, signal: AbortSignal): Promise<MoveProgress>;
}>;

/** Money or a coin to another address on the same chain. */
export type SendPort = Readonly<{
  chain: AppChain;
  /** Whether `address` can receive on this chain. Reads nothing. */
  validRecipient(address: string): boolean;
  /** The most that can leave now, or null when it cannot be read. */
  most(ask: Readonly<{ sender: string; assetId: string }>, signal: AbortSignal): Promise<Readonly<{ atoms: bigint }> | null>;
  /** The smallest amount this chain sends. */
  least(assetId: string): bigint;
  build(ask: Readonly<{ sender: string; recipient: string; assetId: string; atoms: bigint }>, signal: AbortSignal): Promise<BuildResult>;
}>;

/** Perps at every venue. Each account and position is on Sui, and so is every step. */
export type PerpsPort = Readonly<{
  /** `tradeDigest` is the request that a later step is about. */
  build(ask: PerpStepAsk & Readonly<{ sender: string; ownAtoms: string; contractsVersion: number }>, order: Readonly<{ orderId: string; tradeDigest: string | null }>, signal: AbortSignal): Promise<BuildResult>;
  /** Whether a trade that landed is only a request, which the venue fills in a transaction of its own. */
  isRequest(venue: AppPerpVenue, action: AppPerpAction): boolean;
  takeBackFromMs(venue: AppPerpVenue, digest: string, signal: AbortSignal): Promise<number | null>;
  /** Null while the request runs. */
  end(venue: AppPerpVenue, digest: string, takeBack: string | null, signal: AbortSignal): Promise<PerpEnd | null>;
  /** The account that a transaction made in the wallet, or null when it made none. */
  made(venue: AppPerpVenue, owner: string, digest: string, signal: AbortSignal): Promise<PerpAccount | null>;
}>;

/** What this deployment can do. A chain or a direction without a port is off. */
export type Ports = Readonly<{
  chains: Readonly<Partial<Record<AppChain, ChainPort>>>;
  trades: Readonly<Partial<Record<AppChain, TradePort>>>;
  sends: Readonly<Partial<Record<AppChain, SendPort>>>;
  moves: readonly MovePort[];
  /** Absent where perps were never set up. */
  perps?: PerpsPort;
}>;

/** The one dollar coin we count on each chain. */
export const DOLLAR_ASSETS: Readonly<Record<AppChain, string>> = {
  sui: `sui:${USDC_COIN_TYPE}`,
  solana: "solana:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  robinhood: "robinhood:0x5fc5360d0400a0fd4f2af552add042d716f1d168",
};
