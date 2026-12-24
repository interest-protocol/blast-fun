import type { SmartMoneyPage } from "@blast/core/modules/social/contracts/smart-money.ts";
import { isAccount, ownerId, type Owner } from "./scores";

type Kind = "wins" | "losses";
type Entry = {
  until: number;
  pending: Promise<SmartMoneyPage>;
  page?: SmartMoneyPage;
};
const pages = new Map<string, Entry>();

// One public first page per outcome. Never persist a session, card, or
// sharing permission. Keep the reuse window as short as the public API's.
function key(p: Owner, kind: Kind) {
  return [
    ownerId(p),
    JSON.stringify([p.callsign, p.avatarUrl]),
    p.wins,
    p.losses,
    p.sells,
    p.realizedUsd,
    kind,
  ].join("/");
}

function fresh(id: string) {
  const entry = pages.get(id);
  if (entry && entry.until > Date.now()) return entry;
  pages.delete(id);
}

export function recent(p: Owner, kind: Kind) {
  return fresh(key(p, kind))?.page;
}

/**
 * An account's page, or an empty withdrawn one when it carries no score, an
 * address, or another account's row. The callsign and avatar are the
 * account's own published identity, so they stay.
 */
export function accountPage(
  callsign: string,
  page: SmartMoneyPage,
): SmartMoneyPage {
  const own = (row: { wallet: string | null; callsign: string | null }) =>
    row.wallet === null && row.callsign === callsign;
  return page.wallets.length &&
    page.wallets.every(own) &&
    page.trades.every(own)
    ? page
    : { ...page, wallets: [], trades: [], next: null };
}

function withdraw(p: Owner, page: SmartMoneyPage): SmartMoneyPage {
  for (const id of pages.keys())
    if (id.startsWith(ownerId(p) + "/")) pages.delete(id);
  return { ...page, wallets: [], trades: [], next: null };
}

// Never merge stale pages into a history if portfolio sharing has changed.
// A wallet search publishes its score even when there are no sales on a page.
export function visibleTrades(p: Owner, page: SmartMoneyPage): SmartMoneyPage {
  if (isAccount(p)) {
    const own = accountPage(p.callsign, page);
    return own.wallets.length ? own : withdraw(p, page);
  }
  const score = page.wallets.find((w) => w.wallet === p.wallet);
  if (
    !score ||
    score.callsign !== p.callsign ||
    score.avatarUrl !== p.avatarUrl
  )
    return withdraw(p, page);
  return {
    ...page,
    wallets: [{ ...score, callsign: null, avatarUrl: null }],
    trades: page.trades
      .filter((t) => t.wallet === p.wallet)
      .map((t) => ({ ...t, callsign: null, avatarUrl: null })),
  };
}

export function firstTrades(
  p: Owner,
  kind: Kind,
  load: (signal: AbortSignal) => Promise<SmartMoneyPage>,
) {
  const id = key(p, kind);
  const cached = fresh(id);
  if (cached) return cached.pending;
  // A disclosure can unmount while another consumer still needs this read.
  const pending = load(AbortSignal.timeout(10_000))
    .then((page) => {
      const value = visibleTrades(p, page);
      // A cached server response can be almost ten seconds old already.
      // Older API deployments give no expiry, so only join in-flight reads.
      if (pages.get(id) === entry) {
        entry.until = Math.min(entry.until, page.reuseUntilMs ?? 0);
        if (entry.until <= Date.now()) pages.delete(id);
        else entry.page = value;
      }
      return value;
    })
    .catch((error: unknown) => {
      if (pages.get(id) === entry) pages.delete(id);
      throw error;
    });
  const entry: Entry = { until: Date.now() + 10_000, pending };
  if (pages.size >= 100) pages.delete(pages.keys().next().value!);
  pages.set(id, entry);
  return pending;
}
