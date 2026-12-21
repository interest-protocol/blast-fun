import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { walletMapBalance, walletMapPage, type WalletMapPage } from "@blast/core/web/contracts/wallet-map.ts";
import type { Flow } from "./wallet-layers.ts";
import { walletRead } from "./wallet-reads.ts";

export const SUI = "0x" + "2".padStart(64, "0") + "::sui::SUI";
export type PaymentRequest = { address: string; upstream: boolean; before?: number; cursor?: string };

function lookup(address: string, params: URLSearchParams, signal: AbortSignal) {
  return walletRead(signal, async deadline => {
    const response = await gatedFetch("/api/social/wallets/" + address + "/map?" + params, { signal: deadline });
    if (!response.ok) throw new Error("Wallet read failed");
    return response.json() as Promise<unknown>;
  });
}

export async function readFunderBalance(owner: string, coin: string, signal: AbortSignal) {
  const data = await lookup(owner, new URLSearchParams({ coin }), signal);
  return walletMapBalance.parse(data).balance;
}

export function evidence(row: WalletMapPage["rows"][number], upstream: boolean): Flow {
  const { from, to, coinType, amount, digest, timestampMs, checkpoint } = row;
  const proof = { digest, timestampMs, checkpoint, txSlot: null };
  return { from, to, coinType, amount: BigInt(amount), count: 1, first: proof, last: proof,
    ...(upstream ? { kind: "funded", observed: true } : { kind: "transfer" }) };
}

export async function recentPayments(request: PaymentRequest, start: number, signal: AbortSignal) {
  const { address, upstream, before, cursor } = request;
  if (before !== undefined && before <= start) return { rows: [], next: null };
  const params = new URLSearchParams({ direction: upstream ? "received" : "sent", start: String(start) });
  if (before !== undefined) params.set("before", String(before));
  if (cursor) params.set("cursor", cursor);
  const page = walletMapPage.parse(await lookup(address, params, signal));
  return { rows: page.rows.map(row => evidence(row, upstream)), next: page.next };
}
