import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { launchpadEventBcs } from "@interest-protocol/blast-sdk/launchpad";
import type { SuiClientTypes } from "@mysten/sui/client";
import type { SuiGrpcClient } from "@mysten/sui/grpc";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { isValidTransactionDigest, SUI_DECIMALS } from "@mysten/sui/utils";

import { exactText } from "@blast/core/lib/exact-amount.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { expectedTrade, type ExpectedTrade, type ReviewedOrder } from "./execution-review.ts";

export type Receipt = Pick<ExpectedTrade, "address" | "side" | "launchId" | "coinType"> & {
  checkpoint: string;
  eventIndex: number;
  amount: string;
  output: string;
};

export type Outcome =
  | { status: "confirmed"; digest: string; receipt: Receipt }
  | { status: "submitted"; digest: string }
  | { status: "failed"; digest: string | null; reason: string };

const deployment = getBlastDeployment("mainnet");
const launchpad = deployment.packages.launchpad;
const prefix = launchpad.originalPackageId + "::events::";

function net(event: SuiClientTypes.Event, trade: ExpectedTrade) {
  const name = trade.side === "buy" ? "Bought" : "Sold";
  if (
    event.sender !== trade.address ||
    event.eventType !== prefix + name + "<" + trade.coinType + "," + SUI_COIN_TYPE + ">"
  )
    return null;
  if (trade.side === "buy") {
    const p = launchpadEventBcs.Bought.parse(event.bcs);
    if (
      p.launch_id !== trade.launchId ||
      p.quote_in !== trade.amount ||
      p.quote_refund !== 0n ||
      p.meme_out_gross !== p.meme_out_net + p.protocol_meme_fee + p.creator_meme_fee ||
      !Buffer.from(event.bcs).equals(launchpadEventBcs.Bought.serialize(p).toBytes())
    )
      return null;
    return p.meme_out_net;
  }
  const p = launchpadEventBcs.Sold.parse(event.bcs);
  if (
    p.launch_id !== trade.launchId ||
    p.meme_in_gross !== trade.amount ||
    !Buffer.from(event.bcs).equals(launchpadEventBcs.Sold.serialize(p).toBytes())
  )
    return null;
  return p.quote_out_gross - p.protocol_quote_fee - p.creator_quote_fee;
}

// The locally built transaction contains exactly one trade. Decode the same raw BCS
// in simulation and settlement; only the latter can supply a real checkpoint.
export function matchFill(events: SuiClientTypes.Event[], trade: ExpectedTrade) {
  const fills = events.flatMap((event, eventIndex) =>
    event.eventType.startsWith(prefix + "Bought<") || event.eventType.startsWith(prefix + "Sold<")
      ? [{ event, eventIndex }]
      : [],
  );
  if (fills.length !== 1) return null;
  const { event, eventIndex } = fills[0];
  const output = net(event, trade);
  if (output === null || output < trade.minimum) return null;
  return { eventIndex, output };
}

export async function reconcile(
  client: SuiGrpcClient,
  digest: string,
  trade: ExpectedTrade,
): Promise<Outcome> {
  const pending: Outcome = { status: "submitted", digest };
  try {
    const { chainIdentifier } = await client.core.getChainIdentifier();
    if (chainIdentifier !== deployment.chainIdentifier) return pending;
    const result = await client.core.waitForTransaction({
      digest,
      timeout: 8_000,
      include: { effects: true, events: true, bcs: true },
    });
    const tx = result.Transaction ?? result.FailedTransaction;
    if (
      !tx.checkpoint ||
      !/^[1-9]\d{0,19}$/.test(tx.checkpoint) ||
      tx.sender !== trade.address ||
      tx.digest !== digest ||
      tx.effects.transactionDigest !== digest ||
      TransactionDataBuilder.getDigestFromBytes(tx.bcs) !== digest
    )
      return pending;
    if (result.FailedTransaction && tx.effects.status.success === false) {
      return { status: "failed", digest, reason: "Trade failed on Sui. Network fees may apply." };
    }
    if (!result.Transaction || !tx.effects.status.success) return pending;
    const fill = matchFill(tx.events, trade);
    if (!fill) return pending;
    const { side, launchId, address, coinType, decimals } = trade;
    const receipt: Receipt = {
      checkpoint: tx.checkpoint,
      eventIndex: fill.eventIndex,
      side,
      launchId,
      address,
      coinType,
      amount: exactText({ n: trade.amount, scale: side === "buy" ? SUI_DECIMALS : decimals }),
      output: exactText({ n: fill.output, scale: side === "buy" ? decimals : SUI_DECIMALS }),
    };
    return { status: "confirmed", digest, receipt };
  } catch {
    // Missing or malformed settlement evidence can never authorize a resubmit.
    return pending;
  }
}

/** Recover a saved digest after restart. Callers obtain decimals from the verified launch. */
export async function reconcileExecution(
  client: SuiGrpcClient,
  order: ReviewedOrder,
  decimals: number,
): Promise<Outcome> {
  if (
    order.mode !== "live" ||
    order.status !== "submitted" ||
    !order.digest ||
    !isValidTransactionDigest(order.digest)
  ) {
    throw new TypeError("Expected a submitted live order.");
  }
  return reconcile(client, order.digest, expectedTrade(order, decimals));
}
