"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Transaction } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { createMainnetClient } from "#web/components/social/sponsored-transaction.ts";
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
} from "./aftermath-orders.ts";
import { inTime, STEP_MS } from "#web/components/social/trade/trade-turns.ts";
import { recordOrder, type OrderTicketRecord } from "./order-record.ts";
import { orderDiffers, spendDiffers, type OrderToPlace } from "./order-transaction.ts";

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
  await inTime(async () => {
    if (!(await isRegistered(signer.address))) await register(signer.address, credential);
  }, STEP_MS, () => new OrderSignError("Aftermath took too long to answer, so no order was sent. Try again."));
  saveCredential(signer.address, credential);
  return credential;
}

/** Stops an order whose transaction differs in some part from the one asked for. */
function asAskedFor(part: string | null): void {
  if (part === "network fee") throw new OrderSignError("Sui’s network fee is unusually high, so the order was not signed. Try again later.");
  if (part) throw new OrderSignError(`Aftermath’s order isn’t the one you asked for (${part}), so it was not signed.`);
}

/** The order's transaction as Aftermath builds it, once it is the order asked for and Sui has tried it. */
async function buildOrder(client: ReturnType<typeof createMainnetClient>, order: OrderToPlace, signature: string): Promise<Uint8Array<ArrayBuffer>> {
  const transaction = Transaction.fromKind(order.kind === "limit" ? await limitOrderKind(order.request) : await dcaOrderKind(order.request));
  const differs = orderDiffers(transaction, order, signature);
  // The saved signature may be the damaged part: the next press asks the wallet for it again.
  if (differs === "wallet") forgetCredential(order.request.walletAddress);
  asAskedFor(differs);
  transaction.setSender(order.request.walletAddress);
  const bytes = await transaction.build({ client });
  const simulated = await client.core.simulateTransaction({ transaction: bytes, include: { balanceChanges: true, effects: true } });
  if (simulated.$kind !== "Transaction") throw new OrderSignError("The order would fail on chain, so it was not signed.");
  asAskedFor(spendDiffers(transaction, simulated.Transaction, order));
  return bytes;
}

export type Placed = Readonly<{ digest: string; ok: boolean }>;

/**
 * Builds the order's transaction, has the wallet sign exactly it, and sends it. The wallet pays gas.
 * `checkPrice` throws when the order's price is no longer the coin's. It is the last thing before the wallet is asked,
 * as the market moves while Aftermath builds the order.
 */
export async function placeOrder(signer: LaunchpadSigner, order: OrderToPlace, ticket: OrderTicketRecord, checkPrice: () => Promise<void>): Promise<Placed> {
  const { signature } = await ensureCredential(signer);
  const client = createMainnetClient();
  // The ticket is held until this ends, and a swap may already have paid for the order.
  const bytes = await inTime(() => buildOrder(client, order, signature), STEP_MS, () => new OrderSignError("The order took too long to prepare, so it was not signed. Try again."));
  await checkPrice();
  const signed = await signer.signTransaction(bytes);
  if (signed.bytes !== toBase64(bytes)) throw new OrderSignError("The wallet signed a different transaction. Nothing was sent.");
  const lost = () => new OrderUncertainError("The order may have been placed. Check Your orders before trying again.");
  const sending = inTime(() => client.core.executeTransaction({ transaction: bytes, signatures: [signed.signature] }), STEP_MS, lost).catch(() => {
    throw lost();
  });
  // The order is on its way: nothing here can hold it up.
  recordOrder(bytes, order, ticket);
  const answer = await sending;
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
