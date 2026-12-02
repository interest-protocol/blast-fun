import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import type { HomeTrader, HomeParticipant, HomeEvent } from "@blast/core/modules/social/contracts/home.ts";
import { recentEvents } from "./home-model";

const actor = { type: "account", callsign: "reader", display_name: "Reader", avatar_url: null, x_handle: null, verified: false, path: "/@reader" } as const;
const base: HomeTrader = { key: "reader", actor, followers: null, buys: null, sells: null, commits: null, claims: null, latest_ms: 1, latest_kind: "trade_buy", events_total: 1, coins: [], coins_total: 0, portfolio: { public: true, value_usd: "10.00", pnl_usd: "0.00" }, rank: 1, holdings: [{ presale_id: "coin", symbol: "TOKEN", icon_url: null, decimals: 9, balance: "1000000000", value_usd: "10.00", share_bps: 10000, pnl_usd: "0.00" }] };

test("Home activity is five newest actual events, across participants, with no aggregate pseudo-events", () => {
  const event = (n: number): HomeEvent => ({ activity_id: String(n), entry_id: String(n), kind: "trade_buy", occurred_at_ms: n, digest: null, quote: null, tokens: "1", refund: null, has_why: false });
  const participant = (events?: HomeEvent[]): HomeParticipant => ({ ...base, events });
  const rows = recentEvents([participant([event(1), event(3), event(6)]), participant([event(2), event(4), event(5), event(7)]), participant()]);
  assert.deepEqual(rows.map(({ event }) => event.activity_id), ["7", "6", "5", "4", "3"]);
  assert.deepEqual(recentEvents([participant()]), []);
});

test("missing metrics stay visually quiet and keep an accessible explanation", async () => {
  const { Unknown } = await import("./MetricHelp");
  const html = renderToStaticMarkup(<Unknown why="Price unavailable" />);
  const document = new JSDOM(html).window.document;
  assert.equal(document.querySelector('[aria-hidden="true"]')?.textContent, "—");
  assert.equal(document.querySelector(".sr-only")?.textContent, "Price unavailable");
  assert.doesNotMatch(html, /<button/);
});
