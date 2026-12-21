import type { SuiClientTypes } from "@mysten/sui/client";
import { SUI_MAINNET_GRPC_URL } from "@blast/core/lib/sui-mainnet.ts";
import type { Flow } from "./wallet-layers.ts";

export const SUI = "0x" + "2".padStart(64, "0") + "::sui::SUI";
type Payment = Pick<SuiClientTypes.Transaction<{ balanceChanges: true }>, "sender" | "balanceChanges" | "digest" | "checkpoint" | "timestampMs">;

/** Never interpret a swap, pool interaction or gas sponsorship as a direct payment. */
export function simpleSend(commands: readonly SuiClientTypes.TransactionCommand[]) {
  return commands.length > 0 && commands.every(command => {
    if (command.$kind !== "MoveCall") return ["SplitCoins", "MergeCoins", "TransferObjects"].includes(command.$kind);
    const call = command.MoveCall;
    return /^0x0*2$/.test(call.package) && ["transfer::public_transfer", "coin::send_funds", "balance::send_funds", "coin::redeem_funds",
      "balance::redeem_funds", "funds_accumulator::withdrawal_split"].includes(call.module + "::" + call.function);
  });
}

export function paymentRows(tx: Payment): Flow[] {
  const { sender, balanceChanges, digest, timestampMs, checkpoint } = tx;
  if (!checkpoint || !timestampMs) return [];
  const proof = { digest, timestampMs, checkpoint: Number(checkpoint), txSlot: null };
  return balanceChanges.flatMap(({ address, amount, coinType }) => {
    if (address === sender || BigInt(amount) <= 0n) return [];
    const paid = balanceChanges.some(change => change.address === sender && change.coinType === coinType && BigInt(change.amount) < 0n);
    if (!paid) return [];
    return [{ from: sender, to: address, coinType, amount: BigInt(amount), kind: "transfer", count: 1, first: proof, last: proof }];
  });
}

async function mainnet() {
  const { SuiGrpcClient } = await import("@mysten/sui/grpc");
  return new SuiGrpcClient({ network: "mainnet", baseUrl: SUI_MAINNET_GRPC_URL, format: "text" });
}

export async function readFunderBalance(owner: string, coinType: string, signal: AbortSignal) {
  const client = await mainnet();
  const { balance } = await client.core.getBalance({ owner, coinType, signal });
  return balance.balance;
}

export async function recentPayments(address: string, upstream: boolean, checkpoint: number, signal: AbortSignal, before?: number): Promise<Flow[]> {
  const client = await mainnet();
  // Stay within a recent window. A fullnode prunes history and cannot certify a wallet's first deposit.
  const startCheckpoint = Math.max(0, checkpoint - 4_000_000);
  if (before !== undefined && before <= startCheckpoint) return [];
  const page = await client.core.listTransactions({
    filter: upstream ? { affectedAddress: address } : { sender: address },
    startCheckpoint, endCheckpoint: before, limit: 24, order: upstream ? "ascending" : "descending",
    include: { transaction: true, balanceChanges: true }, signal,
  });
  const result: Flow[] = [];
  for (const { Transaction: tx } of page.transactions) {
    if (!tx || tx.transaction.gasData.owner !== tx.sender || !simpleSend(tx.transaction.commands)) continue;
    const rows = paymentRows(tx);
    if (!upstream) result.push(...rows.filter(row => row.from === address));
    else {
      const first = rows.find(row => row.to === address && row.coinType === SUI);
      if (first) return [{ ...first, kind: "funded", observed: true }];
    }
  }
  return result;
}
