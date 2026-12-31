import type { CoinThesisEligibility, CoinThesisReason, CoinThesisSharedStamp, CoinThesisStamp, ThesisCard, ThesisFeed, ThesisHoldings } from "@blast/core/web/contracts/coin-theses.ts";
import type { HomeHolderPosition, HomeHoldersPage } from "@blast/core/web/contracts/coin-market.ts";

export const LISTED_COIN = `0x${"c4".repeat(32)}::manifest::MANIFEST`;
export const THESES_NOW = Date.UTC(2026, 11, 18, 14, 5, 12);
const HOUR = 3_600_000;
const AS_OF = { checkpoint: 326_274_009, timestamp_ms: THESES_NOW, lag_ms: 0 };

/** 1B supply at $0.000347 a token: 1% is $3.5K. */
export function thesisStamp(tokens: number, overrides: Partial<CoinThesisSharedStamp> = {}): CoinThesisSharedStamp {
  return {
    position: "shared", eligibility: tokens > 0 ? "holds" : "traded", as_of_checkpoint: 326_200_000, as_of_ms: THESES_NOW - 2 * HOUR,
    balance_atoms: (BigInt(tokens) * 10n ** 9n).toString(), decimals: 9, supply_atoms: (10n ** 18n).toString(), price_usd: "0.000347",
    basis_complete: false, avg_entry_usd: null, bought_usd: null, sold_usd: null, realized_usd: null, ...overrides,
  };
}

/** A stamp with no figures. */
export const PRIVATE_STAMP: CoinThesisStamp = { position: "private" };

export function thesisCard(id: number, callsign: string, { name = null, verified = false, hoursAgo = id, ...card }: Partial<ThesisCard> & Readonly<{ name?: string | null; verified?: boolean; hoursAgo?: number }> = {}): ThesisCard {
  return {
    thesis_id: `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`,
    author: { type: "account", callsign, display_name: name, avatar_url: null, x_handle: null, path: `/@${callsign}`, verified },
    text: "Fees keep climbing while the price goes nowhere.", created_at_ms: THESES_NOW - hoursAgo * HOUR,
    coin: { coin_type: LISTED_COIN, presale_id: null, symbol: "MANIFEST", name: "Manifest", icon_url: null, decimals: 9, price_usd: "0.000286", market_cap_usd: "286000" },
    posted: { price_usd: "0.000084", market_cap_usd: "84000" }, likes: 0, position: { state: "holds" }, ...card,
  };
}

/** A win and a loss, a kept and a private position, short and long words. */
export const THESES: readonly ThesisCard[] = [
  thesisCard(1, "mika_trades", { name: "Mika", verified: true, hoursAgo: 2, likes: 12 }),
  thesisCard(2, "aleksandra_kwhitfie", { name: "Aleksandra Konstantinopoulou-Whitfield", verified: true, hoursAgo: 5, text: "Volume comes back on every dip and the team shipped staking on time. Holding until the pool doubles, then I take half off.", position: { state: "added", pct: 38 } }),
  thesisCard(3, "dizzy", { hoursAgo: 9, text: "Great team, quiet month.", posted: { price_usd: "0.00057", market_cap_usd: "570000" }, position: { state: "sold", sold_at_ms: THESES_NOW - 7 * HOUR, sold_price_usd: "0.000684" } }),
  thesisCard(4, "reserved", { name: "Reserved", hoursAgo: 26, text: "Not sharing my size on this one.", position: null }),
];

/** A list that says nobody's position: a page takes them from the private read. */
export function thesisFeed(theses: readonly ThesisCard[] = THESES, nextCursor: string | null = null): ThesisFeed {
  return { theses: theses.map((card) => ({ ...card, position: null })), next_cursor: nextCursor };
}

/** What the private read says of those theses. */
export function thesisHoldings(theses: readonly ThesisCard[] = THESES, holdings: ThesisHoldings["holdings"] = {}): ThesisHoldings {
  return { positions: Object.fromEntries(theses.flatMap(({ thesis_id, position }) => position ? [[thesis_id, position]] : [])), holdings };
}

export function thesisEligibility(reason: CoinThesisReason, stamp: CoinThesisStamp | null = reason === "holds" ? thesisStamp(12_400_000) : reason === "traded" ? thesisStamp(0) : null): CoinThesisEligibility {
  return { coin_type: LISTED_COIN, eligible: stamp !== null, reason, stamp };
}

function holder(callsign: string, name: string, figures: Partial<HomeHolderPosition>): HomeHolderPosition {
  return {
    actor: { type: "account", callsign, display_name: name, avatar_url: null, x_handle: null, path: `/@${callsign}`, verified: false },
    balance: "1000", share_bps: 120, value_usd: "1480.00", average_buy_usd: null, average_entry_usd: null, basis_usd: null, basis_complete: false,
    pnl_usd: null, pnl_multiple: null, why: null, why_entry_id: null, why_at_ms: null, why_rockets: null, ...figures,
  };
}

/** The holders read today: two of them wrote a thesis on a trade. */
export const HOLDERS: HomeHoldersPage = {
  coin_type: LISTED_COIN, presale_id: null, decimals: 9, price_usd: "0.000347", price_as_of_ms: THESES_NOW,
  holders: [
    holder("dizzy_b", "Dizzy B", { share_bps: 310 }),
    holder("kaito", "Kaito", { why: "Volume keeps coming back on every dip.", why_entry_id: `${"a".repeat(43)}:1:0:0:0`, why_at_ms: THESES_NOW - 30 * HOUR, why_rockets: 12 }),
    holder("lumen", "Lumen", { share_bps: 8, value_usd: "14.30", why: "Lock in.", why_entry_id: `${"b".repeat(43)}:1:0:0:0`, why_at_ms: THESES_NOW - 400 * HOUR, why_rockets: 0 }),
  ],
  as_of: AS_OF,
};
