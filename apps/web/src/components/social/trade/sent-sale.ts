import { isValidTransactionDigest } from "@mysten/sui/utils";

/** The last Sell all a wallet sent, until Sui says how it ended. Kept past a reload and shared by the browser's tabs. */
export type SentSale = Readonly<{ digest: string; sentAt: number }>;

const prefix = "blast:sell-all:";
const sales = new Map<string, SentSale>();

export function saveSentSale(wallet: string, sale: SentSale): void {
  sales.set(wallet, sale);
  try {
    window.localStorage.setItem(prefix + wallet, `${sale.sentAt}:${sale.digest}`);
  } catch { /* Blocked storage: this page still knows. */ }
}

export function readSentSale(wallet: string): SentSale | null {
  try {
    const [sentAt, digest] = window.localStorage.getItem(prefix + wallet)?.split(":") ?? [];
    if (digest && isValidTransactionDigest(digest) && Number.isSafeInteger(Number(sentAt))) return { digest, sentAt: Number(sentAt) };
  } catch { /* Blocked storage: what this page sent still counts. */ }
  return sales.get(wallet) ?? null;
}

export function clearSentSale(wallet: string): void {
  sales.delete(wallet);
  try {
    window.localStorage.removeItem(prefix + wallet);
  } catch { /* There may be nothing stored. */ }
}
