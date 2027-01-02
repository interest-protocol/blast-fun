"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Transaction } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { createMainnetClient } from "#web/components/social/sponsored-transaction.ts";
import { inStep } from "#web/components/social/trade/trade-turns.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import type { LaunchpadSigner } from "../../transaction/signer.ts";
import {
  activeDcaOrders,
  activeLimitOrders,
  cancelOrder,
  dcaOrderKind,
  forgetCredential,
  isRegistered,
  limitOrderKind,
  OrderServiceError,
  register,
  sameCoin,
  saveCredential,
  savedCredential,
  TERMS_MESSAGE,
  type Credential,
  type DcaOrder,
  type LimitOrder,
  type OrderSteps,
} from "./aftermath-orders.ts";
import { orderDiffers, spendDiffers, triedExactly, type OrderToPlace } from "./order-transaction.ts";

/** Open orders move only when a keeper fills a part or one expires: a half-minute read is fresh enough. */
const ORDERS_POLL_MS = 30_000;

export const ordersKey = (address: string) => ["aftermath-orders", address] as const;

export type OpenOrders = Readonly<{
  /** Null until the wallet has signed Aftermath's terms in this browser: limit orders cannot be read without it. */
  limit: readonly LimitOrder[] | null;
  dca: readonly DcaOrder[];
}>;

async function readOrders(address: string, signal: AbortSignal): Promise<OpenOrders> {
  const credential = savedCredential(address);
  const [dca, limit] = await Promise.all([
    activeDcaOrders(address, signal),
    credential ? activeLimitOrders(address, credential, signal).catch((error: unknown) => {
      // A signature Aftermath no longer accepts is dropped; the next order or "Show" asks for a fresh one.
      if (error instanceof OrderServiceError && (error.status === 401 || error.status === 403)) {
        forgetCredential(address);
        return null;
      }
      throw error;
    }) : null,
  ]);
  return { dca, limit };
}

export function useOpenOrders(address: string | null) {
  return useQuery({
    queryKey: ordersKey(address ?? ""),
    queryFn: ({ signal }) => readOrders(address ?? "", signal),
    enabled: !!address,
    staleTime: ORDERS_POLL_MS / 2,
    // Poll only while some order is open; with none, the read on mount, on focus and after placing is enough.
    refetchInterval: (current) => (hasOpen(current.state.data) ? pollInterval(ORDERS_POLL_MS, current) : false),
    refetchIntervalInBackground: false,
  }, useAppQueryClient());
}

export function useCoinOrders(address: string | null, coinType: string | null) {
  const query = useOpenOrders(coinType ? address : null);
  const data = query.data;
  // One object per read, so effects keyed on it (fill notices) run when orders change, not on every cap tick.
  const orders = useMemo(() => {
    if (!data) return undefined;
    const onCoin = (order: Readonly<{ coin: string }>[]) => coinType !== null && order.some(({ coin }) => sameCoin(coin, coinType));
    return {
      limit: data.limit?.filter((order) => onCoin([order.allocatedCoin, order.buyCoin])) ?? null,
      dca: data.dca.filter((order) => onCoin([order.overview.allocatedCoin, order.overview.buyCoin])),
    };
  }, [data, coinType]);
  return { ...query, orders };
}

const hasOpen = (data: OpenOrders | undefined) => !!data && (data.dca.length > 0 || (data.limit?.length ?? 0) > 0);

export class OrderSignError extends Error {}

/** The wallet signed and the send failed on the way: the order may be on chain. */
export class OrderUncertainError extends Error {}

/** One signature of Aftermath's terms per wallet and browser; it registers the wallet the first time. */
export async function ensureCredential(signer: LaunchpadSigner): Promise<Credential> {
  const saved = savedCredential(signer.address);
  if (saved) return saved;
  if (!signer.signPersonalMessage) throw new OrderSignError("This wallet cannot sign messages, which orders need.");
  const message = new TextEncoder().encode(TERMS_MESSAGE);
  const credential = { bytes: toBase64(message), signature: await signer.signPersonalMessage(message) };
  if (!(await isRegistered(signer.address))) await register(signer.address, credential);
  saveCredential(signer.address, credential);
  return credential;
}

export type Placed = Readonly<{ digest: string; ok: boolean }>;

/** Stops an order at the first part that is not what the trader asked for. */
function asAskedFor(part: string | null): void {
  if (part === "network fee") throw new OrderSignError("Sui’s network fee is unusually high, so the order was not signed. Try again later.");
  if (part) throw new OrderSignError(`Aftermath’s order isn’t the one you asked for (${part}), so it was not signed.`);
}

/** The order's transaction as the wallet signs it, once those very bytes say what was asked and Sui has tried them and takes no more than that. */
async function buildOrder(client: ReturnType<typeof createMainnetClient>, wallet: string, order: OrderToPlace): Promise<Uint8Array<ArrayBuffer>> {
  const unbuilt = Transaction.fromKind(order.kind === "limit" ? await limitOrderKind(order.request) : await dcaOrderKind(order.request));
  unbuilt.setSender(wallet);
  const bytes = await inStep(() => unbuilt.build({ client }));
  // A Sui node fills in what Aftermath left open, so only the built bytes say what the wallet signs.
  const transaction = Transaction.from(bytes);
  const differs = orderDiffers(transaction, order);
  // The saved signature may be the damaged part: the next press asks the wallet for it again.
  if (differs === "wallet") forgetCredential(wallet);
  asAskedFor(differs);
  const tried = await inStep(() => client.core.simulateTransaction({ transaction: bytes, include: { balanceChanges: true, effects: true, bcs: true } }));
  if (tried.$kind !== "Transaction") throw new OrderSignError("The order would fail on chain, so it was not signed.");
  if (!triedExactly(bytes, tried)) throw new OrderSignError("Sui did not try this exact order, so it was not signed. Try again.");
  asAskedFor(spendDiffers(transaction, tried.Transaction, order));
  return bytes;
}

/**
 * Builds the order's transaction, has the wallet sign exactly it, and sends it. The wallet pays gas.
 * `checkPrice` throws when the order's price is no longer the coin's. It is the last thing before the wallet is asked,
 * as the market moves while Aftermath builds the order.
 */
export async function placeOrder(signer: LaunchpadSigner, order: OrderToPlace, { checkPrice, beforeSend, sent }: OrderSteps): Promise<Placed> {
  await ensureCredential(signer);
  const client = createMainnetClient();
  const bytes = await buildOrder(client, signer.address, order);
  await checkPrice();
  const signed = await signer.signTransaction(bytes);
  if (signed.bytes !== toBase64(bytes)) throw new OrderSignError("The wallet signed a different transaction. The order was not sent.");
  await beforeSend();
  const answer = await sent(bytes, () => client.core.executeTransaction({ transaction: bytes, signatures: [signed.signature] })).catch(() => {
    throw new OrderUncertainError("The order may have been placed. Check Your orders before trying again.");
  });
  return answer.$kind === "Transaction"
    ? { digest: answer.Transaction.digest, ok: true }
    : { digest: answer.FailedTransaction.digest, ok: false };
}

export async function cancelOpenOrder(signer: LaunchpadSigner, kind: "limit" | "dca", objectId: string): Promise<void> {
  const credential = await ensureCredential(signer);
  await cancelOrder(kind, signer.address, credential, objectId);
}

export function useRefreshOrders() {
  const client = useAppQueryClient();
  return async (address: string) => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ordersKey(address) }),
      client.invalidateQueries({ queryKey: ["order-history", address] }),
    ]);
  };
}
