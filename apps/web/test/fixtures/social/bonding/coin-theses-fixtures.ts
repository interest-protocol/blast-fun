import type { CoinThesesPage, CoinThesis, CoinThesisEligibility, CoinThesisReason, CoinThesisSharedStamp, CoinThesisStamp } from "@blast/core/web/contracts/coin-theses.ts";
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

export function thesisRow(id: number, callsign: string, overrides: Partial<CoinThesis> & Readonly<{ name?: string; verified?: boolean; hoursAgo?: number }> = {}): CoinThesis {
  const { name = null, verified = false, hoursAgo = id, ...row } = overrides;
  return {
    thesis_id: `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`,
    author: { type: "account", callsign, display_name: name, avatar_url: null, x_handle: null, path: `/@${callsign}`, verified },
    text: "Fees keep climbing while the price goes nowhere.", created_at_ms: THESES_NOW - hoursAgo * HOUR, earlier_count: 0,
    stamp: thesisStamp(12_400_000), live: { state: "still_holds" }, ...row,
  };
}

/** Every live line and every gap a row can have, under names of every length. */
export const THESES: readonly CoinThesis[] = [
  thesisRow(1, "mika_trades", { name: "Mika", verified: true, hoursAgo: 2, earlier_count: 2 }),
  thesisRow(2, "aleksandra_kwhitfie", { name: "Aleksandra Konstantinopoulou-Whitfield", verified: true, hoursAgo: 5, text: "Volume comes back on every dip and the team shipped staking on time. Holding until the pool doubles, then I take half off.", stamp: thesisStamp(124_000_000), live: { state: "added", change_pct: 38 } }),
  thesisRow(3, "dizzy", { hoursAgo: 9, text: "Great team, quiet month. Trimmed into strength.", stamp: thesisStamp(800_000, { price_usd: null }), live: { state: "sold", change_pct: 40 }, earlier_count: 1 }),
  thesisRow(4, "longest_name_1234567", { hoursAgo: 14, text: "Thesis played out.", stamp: thesisStamp(1_320_000), live: { state: "exited" } }),
  thesisRow(5, "reserved", { name: "Reserved", verified: true, hoursAgo: 26, text: "Not sharing my size on this one.", stamp: PRIVATE_STAMP, live: null }),
  thesisRow(6, "quietly", { name: "Quietly", hoursAgo: 49, text: "Too early to call it. Waiting for the next unlock.", stamp: thesisStamp(24_000_000), live: null }),
  thesisRow(7, "returner", { name: "Returner", verified: true, hoursAgo: 80, text: "Sold too soon last time. Not again.", stamp: thesisStamp(0), live: { state: "back_in" } }),
  thesisRow(8, "onlooker", { name: "Onlooker", hoursAgo: 200, text: "Took profit at the top. I would buy again under $200K.", stamp: thesisStamp(0), live: null }),
];

export function thesesPage(theses: readonly CoinThesis[] = THESES, nextCursor: string | null = null): CoinThesesPage {
  return { coin_type: LISTED_COIN, theses: [...theses], next_cursor: nextCursor, as_of: AS_OF };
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
