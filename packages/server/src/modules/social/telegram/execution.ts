import { createHash } from "node:crypto";
import {
  evaluateProtocolAccess,
  getBlastDeployment,
  launchpadDeployment,
  observeDeploymentRuntime,
} from "@interest-protocol/blast-sdk/deployments";
import {
  LAUNCHPAD_PAUSE_BITS,
  LaunchpadTransactions,
} from "@interest-protocol/blast-sdk/launchpad";
import type { SuiClientTypes } from "@mysten/sui/client";
import type { Signer } from "@mysten/sui/cryptography";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { normalizeStructTag, toBase64 } from "@mysten/sui/utils";
import { isValidTransactionSignature } from "@mysten/sui/verify";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";
import type { BotWallet } from "./manual-store.ts";
import type { createBlastMarket } from "./market.ts";

import {
  checkOrder,
  current,
  fresh,
  refresh,
  TradeRefusal,
  type Trade,
  type ReviewedOrder,
} from "./execution-review.ts";
import { matchFill, reconcile, type Outcome } from "./execution-receipt.ts";

export { reviewedMinimum, type ReviewedOrder } from "./execution-review.ts";
export { reconcileExecution, type Receipt, type Outcome } from "./execution-receipt.ts";

type Markets = ReturnType<typeof createBlastMarket>;
type WalletSigner = (wallet: BotWallet) => Promise<Signer>;
const deployment = getBlastDeployment("mainnet");
export const gasBudget = 50_000_000n; // 0.05 SUI maximum for the signed transaction.

/** Limit fragmentation and request cost. Never withdraw from an address balance. */
async function coins(client: SuiGrpcClient, owner: string, coinType: string, required: bigint) {
  const { objects } = await client.core.listCoins({ owner, coinType, limit: 64 });
  const selected: SuiClientTypes.Coin[] = [];
  const ids = new Set<string>();
  let total = 0n;
  if (objects.length > 64) throw new TradeRefusal("Too many coin objects.");
  for (const coin of objects) {
    if (
      ids.has(coin.objectId) ||
      !/^(?:0|[1-9]\d{0,19})$/.test(coin.balance) ||
      coin.owner.AddressOwner !== owner ||
      normalizeStructTag(coin.type) !== normalizeStructTag("0x2::coin::Coin<" + coinType + ">")
    ) {
      throw new TradeRefusal("Coin ownership changed.");
    }
    ids.add(coin.objectId);
    selected.push(coin);
    total += BigInt(coin.balance);
    if (total >= 1n << 64n) throw new TradeRefusal("Coin balance overflow.");
    if (total >= required) return selected;
  }
  throw new TradeRefusal("Insufficient spendable coin objects for the trade and gas.");
}

// Keep Auto distinct from web reviews. Binding a hash of the server-generated
// UUID also separates identical orders without publishing internal row IDs.
function autoRecipient(tx: Transaction, address: string, requestId?: string) {
  if (requestId) {
    const nonce = createHash("sha256").update("blast:telegram:auto:v1:").update(requestId).digest();
    tx.pure.vector("u8", [...nonce]);
  }
  return tx.pure.address(address);
}

export async function prepareTrade(client: SuiGrpcClient, trade: Trade, mode: "review" | "auto" = "review", approvedGas?: bigint, requestId?: string) {
  const budget = mode === "auto" && approvedGas !== undefined ? approvedGas : gasBudget;
  const {
    side,
    amount,
    minimum,
    market: { launch },
    address,
  } = trade;
  const [runtime, epochInfo, gas, tokens] = await Promise.all([
    observeDeploymentRuntime(client, deployment),
    client.ledgerService.getEpoch({ readMask: { paths: ["epoch", "reference_gas_price"] } }),
    coins(client, address, SUI_COIN_TYPE, budget + (side === "buy" ? amount : 0n)),
    side === "sell" ? coins(client, address, launch.memeType, amount) : [],
  ]);
  const access = evaluateProtocolAccess({ manifest: deployment, mode: "production", runtime });
  const epoch = epochInfo.response.epoch;
  if (
    access.signing !== "enabled" ||
    access.paused.launchpad & LAUNCHPAD_PAUSE_BITS.Trading ||
    epochInfo.headers["x-sui-chain-id"] !== deployment.chainIdentifier ||
    !epoch?.referenceGasPrice ||
    !epoch.epoch
  ) {
    throw new TradeRefusal("Blast trading unavailable.");
  }
  const tx = new Transaction();
  tx.setSender(address);
  tx.setGasOwner(address);
  tx.setGasBudget(budget);
  tx.setGasPayment(gas);
  tx.setGasPrice(epoch.referenceGasPrice);
  tx.setExpiration({ Epoch: epoch.epoch.toString() });
  const sdk = new LaunchpadTransactions(launchpadDeployment(deployment));
  const args = {
    launch: {
      objectId: launch.objectId,
      initialSharedVersion: launch.initialSharedVersion,
      mutable: true as const,
    },
    memeType: launch.memeType,
    quoteType: launch.quoteType,
  };
  // SDK buy/sell shorthand resolves tx.coin() against address funds first.
  // Use the same native calls with explicit object inputs and a single recipient.
  if (side === "buy") {
    const recipient = mode === "auto" ? autoRecipient(tx, address, requestId) : address;
    const [quoteCoin] = tx.splitCoins(tx.gas, [amount]);
    const bought = tx.add(sdk.call.buy({ ...args, quoteCoin, minMemeOut: minimum }));
    tx.transferObjects([bought[0], bought[1]], recipient);
  } else {
    const [first, ...others] = tokens.map((token) => tx.objectRef(token));
    if (others.length) tx.mergeCoins(first, others);
    const [memeCoin] = tx.splitCoins(first, [amount]);
    const sold = tx.add(sdk.call.sell({ ...args, memeCoin, minQuoteOut: minimum }));
    tx.transferObjects([sold], address);
  }
  const bytes = await tx.build();

  const digest = TransactionDataBuilder.getDigestFromBytes(bytes);
  const simulation = await client.core.simulateTransaction({
    transaction: bytes.slice(),
    include: { effects: true, events: true, bcs: true },
    checksEnabled: true,
    doGasSelection: false,
  });
  const result = simulation.Transaction;
  if (
    !result?.effects.status.success ||
    simulation.gasPaymentMocked !== false ||
    result.sender !== address ||
    // Sui can omit the top-level digest on unsigned preflights. Require the
    // exact transaction bytes in its place and always verify the effects digest.
    (result.digest !== undefined && result.digest !== digest) ||
    (result.bcs === undefined ? result.digest === undefined : !Buffer.from(bytes).equals(result.bcs)) ||
    result.effects.transactionDigest !== digest ||
    !matchFill(result.events, trade)
  ) {
    throw new TradeRefusal("Trade simulation failed.");
  }
  return { bytes, digest };
}

type Guard = (digest?: string) => Promise<boolean>;
type Persist = (digest: string) => Promise<boolean>;

// The store claims once across workers. Prevent even a second signing attempt
// in this process while a claimed review could still be valid.
function attempts() {
  const claimed = new Map<string, number>();
  return (order: ReviewedOrder) => {
    const now = Date.now();
    for (const [id, expiry] of claimed) {
      if (expiry <= now) claimed.delete(id);
    }
    if (claimed.has(order.id) || claimed.size >= 4096) throw new TradeRefusal("Order unavailable.");
    claimed.set(order.id, order.expiresAtMs);
  };
}

export function createExecutionWithClient(
  client: SuiGrpcClient,
  markets: Markets,
  signer: WalletSigner,
) {
  const reserve = attempts();
  return async (
    source: BotWallet,
    claimed: ReviewedOrder,
    guard: Guard,
    persist: Persist,
  ): Promise<Outcome> => {
    const wallet = Object.freeze({ walletId: source.walletId, address: source.address });
    const order = Object.freeze({ ...claimed });
    let saved: string | null = null;
    try {
      checkOrder(order, wallet);
      const trade = await refresh(markets, order);
      const { bytes, digest } = await prepareTrade(client, trade);
      const authorized = async (persisted?: string) => {
        if (!(await guard(persisted)) || !current(order) || !fresh(trade.market)) {
          throw new TradeRefusal("Review expired or access changed.");
        }
      };
      await authorized();
      reserve(order);
      const key = await signer(wallet);
      if (key.toSuiAddress() !== trade.address) throw new TradeRefusal("Wallet changed.");
      await authorized();
      const signed = await key.signTransaction(bytes.slice());
      if (
        signed.bytes !== toBase64(bytes) ||
        !(await isValidTransactionSignature(bytes, signed.signature, {
          offline: true,
          address: trade.address,
        }))
      ) {
        throw new TradeRefusal("Wallet signature did not match.");
      }
      if (!current(order) || !fresh(trade.market) || !(await persist(digest)))
        throw new TradeRefusal("Could not save this trade.");
      saved = digest;
      await authorized(digest);
      try {
        await client.core.executeTransaction({
          transaction: bytes,
          signatures: [signed.signature],
        });
      } catch {
        // A lost response can still mean the trade landed. Only read this digest.
      }
      return reconcile(client, digest, trade);
    } catch (error) {
      return {
        status: "failed",
        digest: saved,
        reason: error instanceof TradeRefusal ? error.message : "Trade unavailable.",
      };
    }
  };
}

export function createExecution(baseUrl: string, market: Markets, signer: WalletSigner) {
  const client = new SuiGrpcClient({
    network: "mainnet",
    baseUrl,
    format: "text",
    fetch: boundedFetch(5_000),
  });
  return createExecutionWithClient(client, market, signer);
}
