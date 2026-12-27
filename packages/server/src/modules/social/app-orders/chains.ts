import type { AppApproval, AppChain, AppStopReason } from "@blast/core/modules/social/contracts/app-orders.ts";

/**
 * What each chain and each bridge brings to an order. The order itself (`machine.ts`, the store and the routes) knows no
 * chain: it asks these ports, and `registry.ts` names them. None of them stores anything or decides an order's state.
 */

/** Dollars are atoms of USDC or USDG, both with 6 decimals. */
export type DollarAtoms = bigint;

/** A transaction for the phone: `payload` goes to the app as it is, inside `to_approve`. */
export type BuiltTransaction = Readonly<{
  payload: Readonly<{ type: AppApproval["type"] }> & Readonly<Record<string, unknown>>;
  /** After this, an unsigned transaction is useless and may be built again. */
  approveByMs: number;
  /** What the port itself needs to check and settle it. Plain JSON: it is stored with the step. */
  facts: Readonly<Record<string, unknown>>;
  /** What leaves and the least that comes back, as built. */
  pay: Readonly<{ assetId: string; atoms: bigint }>;
  receive: Readonly<{ assetId: string; minAtoms: bigint; to: string }>;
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
   * Null refuses the approval; the step then still waits for a good one.
   */
  sign(built: BuiltTransaction, approval: AppApproval, wallet: Readonly<{ walletId: string; address: string }>): Promise<SignedTransaction | null>;
  /** Safe to repeat with the same `signed`. An error says nothing about whether it ran. */
  send(signed: SignedTransaction): Promise<void>;
  outcome(signed: SignedTransaction, built: BuiltTransaction, signal: AbortSignal): Promise<Outcome>;
  /** The wallet's checked dollar coin, or null when it cannot be read now. */
  dollars(address: string, signal: AbortSignal): Promise<DollarAtoms | null>;
}>;

export type TradeAsk = Readonly<{
  side: "buy" | "sell";
  assetId: string;
  /** Dollars for a buy, the coin's atoms for a sale. Blast's fee is inside. */
  payAtoms: bigint;
  slippageBps: number;
  feeBps: number;
}>;
export type TradePrice = Readonly<{ receiveAtoms: bigint; minReceiveAtoms: bigint; blastFeeUsd: DollarAtoms; priceImpactBps: number | null }>;

export type TradePort = Readonly<{
  chain: AppChain;
  price(ask: TradeAsk, signal: AbortSignal): Promise<TradePrice | Readonly<{ refused: AppStopReason }>>;
  /** A fresh route that still gives at least `minReceiveAtoms`, else `price_changed`. */
  build(ask: TradeAsk & Readonly<{ sender: string; minReceiveAtoms: bigint }>, signal: AbortSignal): Promise<BuildResult>;
}>;

export type MovePrice = Readonly<{ arriveAtoms: DollarAtoms; minArriveAtoms: DollarAtoms; seconds: number }>;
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
