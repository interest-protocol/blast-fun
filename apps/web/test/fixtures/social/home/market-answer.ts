/** What the market says of these coins (`GET /api/social/home/coins`), asked by sale or by coin type; `missing` are on no list. */
export function marketAnswer(ids: readonly string[], missing: readonly string[] = []) {
  const now = Date.now();
  const totals = { scope: "pool", window: "24h", from_ms: 0, to_ms: now, participants: 0, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [], latest_ms: null };
  const coins = ids.filter((id) => !missing.includes(id)).map((id) => ({
    ...(id.includes("::") ? { presale_id: null, coin_type: id } : { presale_id: id, coin_type: `${id}::c::C` }),
    symbol: "C", name: "C", icon_url: null, decimals: 9, lifecycle: "migrated", venue: "cetus", tradable: true,
    opened_ms: null, launched_ms: null, launch_id: null, quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 }, sale: null, price_usd: null, price_as_of_ms: null,
    change_24h_bps: null, holders: null, holders_as_of_ms: null, fdv_usd: null, spark: [], activity: { ...totals, preview: [] }, discussion: { posts: 0 },
    rank: { score: 0, why: "No activity" }, top_holders: { holders: [], share_bps: null },
  }));
  return { coins, missing: ids.filter((id) => missing.includes(id)), excluded: [], window: "24h", clock_ms: now, as_of: { checkpoint: 1, timestamp_ms: now, lag_ms: 0 } };
}
