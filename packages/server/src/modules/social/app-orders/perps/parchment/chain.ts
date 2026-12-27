import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi } from "@mysten/sui/client";

import { ACCOUNT_CAP_TYPE, EVENTS, type SharedObject } from "./contracts.ts";

/** What Sui itself says about an account and an order. Parchment's own service is only asked where to look. */
const { Address: id, U8: u8, U64: u64, U128: u128, Bool: bool } = { Address: bcs.Address, U8: bcs.u8(), U64: bcs.u64(), U128: bcs.u128(), Bool: bcs.bool() };
const AccountCap = bcs.struct("AccountCap", { id, account_id: id });
const OrderRequested = bcs.struct("OrderRequestedEventV1", {
  order_id: id, account_id: id, owner: id, requester: id, market_id: id, kind: u8, is_long: bool, margin: u64, leverage: u64, position_id: u64, acceptable_price_wad: u128,
  min_factor_bps: u64, max_fee_bps: u64, exec_fee: u64, requested_ms: u64, fill_deadline_ms: u64, cancel_after_ms: u64, emergency_after_ms: u64, fee_owed: u64,
});
const OrderFinalized = bcs.struct("OrderFinalizedEventV1", {
  order_id: id, account_id: id, owner: id, market_id: id, kind: u8, outcome: u8, position_id: u64, price_wad: u128, price_ts_ms: u64, refund: u64, exec_fee: u64, finalized_ms: u64, sender: id, exec_fee_refunded: u64,
});
const ClosePosition = bcs.struct("ClosePositionEventV1", { position_id: u64, account_id: id, gross: u64, haircut: u64, fee: u64, net: u64, queued: bool, builder_id: bcs.option(bcs.u32()), builder_amount: u64 });

/** By the contract's own number for how an order ended. Every other number gave the money of the request back and changed nothing. */
const ENDS: Readonly<Record<number, OrderEnd["end"]>> = { 0: "filled", 1: "liquidated", 10: "gone", 11: "filled", 13: "filled" };
/** `liquidated`: the close found nothing left. `gone`: the position had already ended before the close. */
export type OrderEnd = Readonly<{ end: "filled" | "liquidated" | "gone" | "not_filled"; positionId: bigint; priceWad: bigint; atMs: number; /** The win waits until the pool can pay it. */ queued: boolean }>;
export type PersonsAccount = Readonly<{ accountId: string; capId: string; account: SharedObject }>;

type SuiEvent = Readonly<{ eventType: string; bcs: Uint8Array }>;

export function createParchmentChain(client: () => ClientWithCoreApi) {
  async function events(digest: string, signal: AbortSignal): Promise<readonly SuiEvent[]> {
    const answer = await client().core.getTransaction({ digest, include: { events: true, effects: true }, signal });
    const transaction = answer.Transaction;
    return transaction?.effects.status.success ? transaction.events : [];
  }
  const found = <Value>(all: readonly SuiEvent[], name: string, type: Readonly<{ parse(bytes: Uint8Array): Value }>): Value[] =>
    all.filter(({ eventType }) => eventType === `${EVENTS}::Event<${EVENTS}::${name}>`).map((event) => type.parse(event.bcs));

  return Object.freeze({
    /** The accounts whose key is in the wallet. Nobody else can trade in them or empty them. */
    async accounts(owner: string, signal: AbortSignal): Promise<readonly PersonsAccount[]> {
      const { objects: caps, hasNextPage } = await client().core.listOwnedObjects({ owner, type: ACCOUNT_CAP_TYPE, limit: 50, include: { content: true }, signal });
      if (hasNextPage) throw new Error("The wallet holds more Parchment accounts than one page.");
      const known = caps.map((cap) => ({ capId: cap.objectId, accountId: AccountCap.parse(cap.content).account_id }));
      if (known.length === 0) return [];
      const { objects } = await client().core.getObjects({ objectIds: known.map(({ accountId }) => accountId), signal });
      return known.map((account, index) => {
        const object = objects[index];
        if (!object || object instanceof Error || object.owner.$kind !== "Shared") throw new Error("A Parchment account could not be read.");
        return { ...account, account: { objectId: account.accountId, initialSharedVersion: Number(object.owner.Shared.initialSharedVersion) } };
      });
    },
    /** The order that a sent request made. */
    async orderOf(digest: string, signal: AbortSignal): Promise<Readonly<{ orderId: string; accountId: string }> | null> {
      const [requested] = found(await events(digest, signal), "OrderRequestedEventV1", OrderRequested);
      return requested ? { orderId: requested.order_id, accountId: requested.account_id } : null;
    },
    /** How an order ended in the transaction `digest`, or null when that transaction doesn't end it. */
    async end(orderId: string, digest: string, signal: AbortSignal): Promise<OrderEnd | null> {
      const all = await events(digest, signal);
      const finalized = found(all, "OrderFinalizedEventV1", OrderFinalized).find((event) => event.order_id === orderId);
      if (!finalized) return null;
      const closed = found(all, "ClosePositionEventV1", ClosePosition).find((event) => event.position_id === finalized.position_id);
      return {
        end: ENDS[finalized.outcome] ?? "not_filled",
        positionId: BigInt(finalized.position_id), priceWad: BigInt(finalized.price_wad), atMs: Number(finalized.finalized_ms), queued: closed?.queued ?? false,
      };
    },
  });
}
export type ParchmentChain = ReturnType<typeof createParchmentChain>;
