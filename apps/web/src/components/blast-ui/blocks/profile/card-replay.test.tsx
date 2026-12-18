import assert from "node:assert/strict";
import test from "node:test";
import { PROFILE_PNL } from "../../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { cardReplay, replayScope } from "./card-replay.ts";
import { replayFrame } from "./pnl-replay.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { PnlReplayArt } from "./PnlReplayCard.tsx";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const asset = PROFILE_PNL.assets[0]!;
const trade = (at_ms: number, side: "buy" | "sell", usd: number) => ({ at_ms, side, coin_type: asset.coin_type, symbol: asset.symbol, icon_url: null, usd });

test("a coin card replays its market cap with the trades and lands on the exact figures", () => {
  const card = { callsign: "nova", figures: asset, asset, period: "Since launch" as const, returnText: "+33.3%" };
  assert.deepEqual(replayScope(card), { coin: asset.coin_type });
  const replay = cardReplay(card, {
    replay: "coin", range: null, coin_type: asset.coin_type, start_ms: NOW - 2 * DAY, end_ms: NOW,
    points: [{ at_ms: NOW - 2 * DAY, value_usd: 10_000 }, { at_ms: NOW - DAY, value_usd: null }, { at_ms: NOW, value_usd: 30_000 }],
    trades: [trade(NOW - 2 * DAY, "buy", 240)],
  }, NOW)!;
  assert.equal(replay.kind, "trade");
  assert.equal(replay.status, "Open");
  assert.deepEqual(replay.facts.slice(0, 2), [["Invested", "$240"], ["Avg entry", "$10K"]]);
  assert.equal(replay.marks.length, 1);
  const end = replayFrame(replay, 1);
  assert.equal(end.pnl, "+$80.00");
  assert.equal(end.pct, "+33.3%");
  assert.equal(end.tag, "$30K");
});

test("a range card replays the server line, and falls back to its daily marks without the read", () => {
  const card = { callsign: "nova", days: 7 as const, figures: PROFILE_PNL.totals, values: [0, -50, -170], returnText: "−12%" };
  assert.deepEqual(replayScope(card), { range: "1w" });
  const fallback = cardReplay(card, null, NOW)!;
  assert.deepEqual(fallback.line.map(p => [p.at, p.pnl]), [[NOW - 2 * DAY, 0], [NOW - DAY, -50], [NOW, -170]]);
  const read = cardReplay(card, {
    replay: "portfolio", range: "1w", coin_type: null, start_ms: NOW - 7 * DAY, end_ms: NOW,
    points: [{ at_ms: NOW - 7 * DAY, value_usd: 0 }, { at_ms: NOW, value_usd: -169.5 }],
    trades: [trade(NOW - DAY, "sell", 10)],
  }, NOW)!;
  assert.equal(read.line.at(-1)!.pnl, -170);
  assert.deepEqual(read.facts.at(-1), ["Trades", "1"]);
  assert.equal(read.status, "7 days");
  assert.equal(cardReplay({ callsign: "nova", figures: PROFILE_PNL.totals }, null, NOW), null, "all time needs the read");
  assert.equal(replayScope({ callsign: "nova", figures: PROFILE_PNL.totals, wallet: true }), null);
});

test("an approximate total replays as the record reads it, ≈ and the skipped coins on the card, its video and PNG", () => {
  const card = { callsign: "nova", figures: PROFILE_PNL.totals, note: "Skips BCAT, NPCS and 4 more" };
  const replay = cardReplay(card, {
    replay: "portfolio", range: "all", coin_type: null, start_ms: NOW - 7 * DAY, end_ms: NOW,
    points: [{ at_ms: NOW - 7 * DAY, value_usd: 0 }, { at_ms: NOW, value_usd: -160 }], trades: [],
  }, NOW)!;
  assert.equal(replay.approximate, true);
  assert.equal(replay.note, "Skips BCAT, NPCS and 4 more");
  assert.equal(replayFrame(replay, 1).pnl, "≈\u00a0−$170.00", "the same total the profile shows");
  const art = renderToStaticMarkup(<PnlReplayArt replay={replay} progress={1} />);
  assert.match(art, />Skips BCAT, NPCS and 4 more<\/text>/);
  assert.match(art, /aria-label="[^"]*≈\u00a0−\$170\.00\. Skips BCAT, NPCS and 4 more"/);
  const exact = cardReplay({ callsign: "nova", figures: PROFILE_PNL.totals, values: [0, -170] }, null, NOW)!;
  assert.equal(exact.approximate, undefined);
  assert.doesNotMatch(renderToStaticMarkup(<PnlReplayArt replay={exact} progress={1} />), /Skips/);
});
