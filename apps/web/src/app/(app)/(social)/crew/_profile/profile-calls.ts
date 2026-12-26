import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import { postPath } from "@blast/core/web/contracts/item-routes.ts";
import type { FeedItem } from "@blast/core/web/contracts/items.ts";
import type { ProfileCall } from "@blast/core/web/contracts/profile-page.ts";
import { px } from "@blast/core/web/format.ts";
import { STATUS_LABELS } from "#web/components/blast-ui/blocks/profile/presale-row-model.ts";

/** One coin they called: what they said, when, and how it went since. */
export type Call = Readonly<{
  id: string;
  coin: Readonly<{ presaleId: string; type: string | null; symbol: string; name: string; icon: string | null; verified: boolean }>;
  at: number;
  why: string | null;
  /** The price now over the price they came in at. */
  times: number | null;
  under: string | null;
  status: string;
  href: string;
}>;

const LIFE: Readonly<Record<string, string>> = { pending: "Upcoming", open: "Open", funded: "Funded", cancelled: "Cancelled", migrated: "Trading" };

function backed({ presale, multiple: times, entry_price_usd: entry, price_usd: price, last_commit_ms, why }: ProfileCall): Call {
  return {
    id: presale.presale_id, at: last_commit_ms, why: why?.trim() || null, times: times === null ? null : Number(times),
    under: entry !== null && price !== null ? px(Number(entry)) + " → " + px(Number(price)) : null,
    status: STATUS_LABELS[presale.status], href: presalePath(presale.presale_id),
    coin: { presaleId: presale.presale_id, type: presale.coin_type ?? null, symbol: presale.symbol, name: presale.name, icon: presale.icon_url, verified: presale.verified_team === true },
  };
}

/** What they wrote, as a row that opens the post. */
function written(item: FeedItem): Call[] {
  const { presale, why } = item;
  if (!presale || !why) return [];
  const { market } = presale;
  return [{
    id: item.entry_id, at: item.occurred_at_ms, why: why.text.trim(), times: market?.multiple == null ? null : Number(market.multiple),
    under: null, status: LIFE[presale.lifecycle] ?? "Presale", href: postPath(item.entry_id),
    coin: { presaleId: presale.presale_id, type: presale.coin_type ?? null, symbol: presale.symbol, name: presale.name, icon: presale.icon_url, verified: presale.verified_team === true },
  }];
}

/** A coin they backed and wrote about is one call: the money's row, opening the words when there are any. */
export function mergedCalls(calls: readonly ProfileCall[], items: readonly FeedItem[]): Call[] {
  const posts = items.flatMap(written);
  const said = new Map(posts.map(post => [post.coin.presaleId, post]));
  const money = calls.map(backed);
  const covered = new Set(money.map(call => call.coin.presaleId));
  return [
    ...money.map(call => {
      const post = said.get(call.coin.presaleId);
      return post ? { ...call, why: call.why ?? post.why, href: post.href } : call;
    }),
    ...posts.filter(post => !covered.has(post.coin.presaleId)),
  ].sort((a, b) => b.at - a.at);
}
