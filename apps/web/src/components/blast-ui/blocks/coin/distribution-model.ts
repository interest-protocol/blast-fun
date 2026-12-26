import type { CoinDistributions, DistributionTransfer } from "@blast/core/modules/launchpad-contract/distributions.ts";
import type { WalletService } from "@blast/core/modules/launchpad-contract/links.ts";
import { bpsPercent } from "@blast/core/lib/bps.ts";

export type Receipt = Readonly<{
  sender: string; amount: bigint; transfer: DistributionTransfer;
}>;

export type Recipient = Readonly<{
  address: string; balance: bigint; received: bigint; receipts: readonly Receipt[];
}>;

export function share(part: bigint, whole: bigint | null): string {
  if (!whole || whole < 0n) return "—";
  const bps = (part * 10_000n) / whole;
  return part > 0n && bps === 0n ? "<0.01%" : bpsPercent(bps);
}

/** Scope credits to the selected source. A wallet contributes one balance, even across senders. */
export function distributionView(snapshot: CoinDistributions, selected: string | null = null) {
  const sources = snapshot.sources.filter(s => !selected || s.address === selected);
  const receipts = new Map<string, Receipt[]>();
  let zero = 0n;
  let transfers = 0;
  for (const sender of sources) {
    for (const transfer of sender.transfers) {
      transfers++;
      zero += transfer.zeroAddressAmount;
      for (const { address, amount } of transfer.recipients) {
        const list = receipts.get(address) ?? [];
        list.push({ sender: sender.address, amount, transfer });
        receipts.set(address, list);
      }
    }
  }
  const recipients: Recipient[] = [];
  const services: (Recipient & { service: WalletService })[] = [];
  let held = 0n;
  let received = 0n;
  let holders = 0;
  let repeat = 0;
  for (const { address, balance, service } of snapshot.positions) {
    const entries = receipts.get(address);
    if (!entries) continue;
    const sum = entries.reduce((total, entry) => total + entry.amount, 0n);
    if (service) {
      services.push({ address, balance, service, received: sum, receipts: entries });
      continue;
    }
    recipients.push({ address, balance, received: sum, receipts: entries });
    held += balance;
    received += sum;
    if (balance > 0n) holders++;
    if (entries.length > 1) repeat++;
  }
  recipients.sort((a, b) => a.balance === b.balance ? a.address.localeCompare(b.address) : a.balance > b.balance ? -1 : 1);
  return { sources, recipients, services, holders, held, received, repeat, transfers, zero };
}
