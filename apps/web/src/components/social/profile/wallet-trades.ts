import { routedBundleSchema, routedHistorySchema, routedTradesSchema, type ReceiptPage, type RoutedBundle, type RoutedHistory } from "@blast/core/web/contracts/routed-trades.ts";
import { walletTradesSchema } from "@blast/core/web/contracts/wallet-trades.ts";
import { socialWalletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { callSocialApi } from "#web/components/social/social-api.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";

export async function fetchWalletTrades(address: string, before: string | null, signal: AbortSignal, cut?: string) {
  const params = new URLSearchParams();
  if (cut) params.set("through", cut);
  if (before) params.set("before", before);
  const page = params.size ? "?" + params.toString() : "";
  const result = await callSocialApi({ getAccessToken: async () => null, signal },
    socialWalletPagePath(address) + "/trades" + page, { method: "GET" },
    walletTradesSchema.refine((value) => value.address === address && (!cut || (value.market_through === cut && value.receipts_through === cut)) && (!value.next || value.next.startsWith(address + "."))));
  return unwrapApiResult(result);
}

type BundlePage = RoutedHistory & { indexedPages: number; beforeMs: number | null };
export type HistoryPage = ReceiptPage | BundlePage;

function validatePage(page: RoutedHistory, address: string, upper: number) {
  return page.address === address && page.through === upper &&
    page.trades.every(t => t.payer === address && t.checkpoint <= upper) &&
    (!page.next || (page.next.startsWith(address + ".") && Number(page.next.split(".")[1]) <= upper));
}

// A dense event cursor can resume inside a checkpoint. Only a plain cursor
// establishes an exclusive checkpoint boundary.
function lowerBound(page: RoutedHistory, head: boolean) {
  if (page.next === null) return 0;
  const parts = page.next.split(".");
  const lower = Number(parts[1]);
  if (head && parts.length === 3 && parts[2] && parts[2].length <= 320 &&
      /^[A-Za-z0-9+/_-]+={0,2}$/.test(parts[2]) && String(lower) === parts[1] &&
      Number.isSafeInteger(lower) && lower > 0 && lower < Number.MAX_SAFE_INTEGER) return 0;
  if (page.next !== page.address + "." + lower || !(lower > 0 && lower < page.through)) {
    throw new Error("Invalid receipt boundary");
  }
  return lower;
}

// A boundary is useful only at the end of one verified, unbroken chain.
export function joinBundle({ head, indexed, before_ms }: RoutedBundle, address: string, upper: number): BundlePage {
  const joined: BundlePage = { ...head, trades: [], skipped: 0, indexedPages: indexed.length, beforeMs: before_ms };
  const seen = new Set<string>();
  let oldest = Infinity;
  let checkpoint = upper;
  let expected: string | null = address + "." + upper;
  for (const page of [head, ...indexed]) {
    if (expected !== address + "." + page.through || !validatePage(page, address, page.through)) {
      throw new Error("Unmatched receipt range");
    }
    const lower = lowerBound(page, page === head);
    for (const trade of page.trades) {
      const time = Date.parse(trade.timestamp);
      if (trade.checkpoint <= lower || trade.checkpoint > checkpoint || seen.has(trade.digest) || !(time <= oldest)) {
        throw new Error("Overlapping receipt");
      }
      seen.add(trade.digest);
      checkpoint = trade.checkpoint;
      oldest = time;
    }
    joined.trades.push(...page.trades);
    joined.skipped += page.skipped;
    expected = page.next;
  }
  joined.next = expected;
  if (!indexed.length || !joined.next || (before_ms !== null && before_ms > oldest)) joined.beforeMs = null;
  return joined;
}

export async function fetchReceiptBundle(address: string, cut: string, signal: AbortSignal) {
  const params = new URLSearchParams({ history: cut, bundle: "1" });
  const result = await callSocialApi({ getAccessToken: async () => null, signal },
    socialWalletPagePath(address) + "/routed-trades?" + params, { method: "GET" }, routedBundleSchema);
  return joinBundle(unwrapApiResult(result), address, Number(cut));
}

export async function fetchRoutedTrades(address: string, before: string | null, signal: AbortSignal, cut?: string): Promise<ReceiptPage> {
  if (cut) {
    const params = new URLSearchParams({ history: cut });
    if (before) params.set("before", before);
    const upper = Number(before?.split(".")[1] ?? cut);
    const result = await callSocialApi({ getAccessToken: async () => null, signal },
      socialWalletPagePath(address) + "/routed-trades?" + params, { method: "GET" },
      routedHistorySchema.refine(value => validatePage(value, address, upper) && upper <= Number(cut) &&
        (!value.next || value.next !== before)));
    return unwrapApiResult(result);
  }
  const page = before ? "?before=" + encodeURIComponent(before) : "";
  const result = await callSocialApi({ getAccessToken: async () => null, signal },
    socialWalletPagePath(address) + "/routed-trades" + page, { method: "GET" },
    routedTradesSchema.refine((value) => value.address === address && value.trades.every(t => t.payer === address)
      && (!value.next || (value.next !== before && value.next.startsWith(address + ".")))));
  return unwrapApiResult(result);
}

export function uniqueReceipts(pages: readonly ReceiptPage[]) {
  const seen = new Set<string>();
  return pages.flatMap(page => page.trades).filter(trade => {
    if (seen.has(trade.digest)) return false;
    seen.add(trade.digest);
    return true;
  });
}

/** A page can consist entirely of skipped events. Only a dated receipt or a proven
 * excluded checkpoint establishes the start of the selected period. A repeated cursor proves a gap. */
export function routedWindow(pages: readonly HistoryPage[], start?: number | null, end?: number | null, cut?: string) {
  const swaps = uniqueReceipts(pages);
  const last = pages.at(-1)?.next;
  const stalled = !!last && pages.slice(0, -1).some(page => page.next === last);
  const checked = pages.reduce((n, page) => n + page.trades.length + page.skipped, 0);
  const skipped = checked - swaps.length;
  const through = cut ? BigInt(cut) : undefined;
  const first = pages[0];
  let reachedStart = !!first && "beforeMs" in first && first.beforeMs !== null && start != null && first.beforeMs <= start;
  const trades = swaps.filter(trade => {
    const time = Date.parse(trade.timestamp);
    if (start != null && time <= start) {
      reachedStart = true;
      return false;
    }
    return (end == null || time <= end) && (through === undefined || BigInt(trade.checkpoint) <= through);
  });
  const external = trades.filter(trade => trade.recipient !== null && trade.recipient !== trade.payer).length;
  const unknown = trades.filter(trade => trade.recipient === null).length;
  const extra = trades.filter(trade => "evidence" in trade && trade.evidence === "extra_credit").length;
  return { trades, external, unknown, extra, checked, skipped, outside: swaps.length - trades.length, stalled, reachedStart, more: !!last && !stalled && !reachedStart };
}
