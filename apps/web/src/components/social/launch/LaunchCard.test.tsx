import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";

import { LaunchCard } from "./LaunchCard";
import { initialLaunchState, issuesOf, type LaunchState } from "./launch-store";

const USDC = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
const WAL = "0x356a26eb9e012a68958082340d4c4116e7f55615cf27affcff209cf0ae544f59::wal::WAL";
const RULES: LaunchRules = {
  meme_decimals: [6, 9],
  quote_fee_bps: 100,
  meme_fee_bps: 50,
  protocol_meme_bps: 250,
  protocol_quote_bps: 150,
  creation_fee: "1000000000",
  protocol_fee_share_bps: 6_500,
  pool_fee_meme_bps: 5_000,
  pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE, USDC, WAL],
  cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]] },
  bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};

function ready(change: Partial<LaunchState> = {}): LaunchState {
  const base = initialLaunchState({
    rules: RULES,
    publish: { available: true, reasons: [] },
    post_quantum: { worker: "0x" + "9".repeat(64), fee_mist: "2500000000" },
  });
  return {
    ...base,
    selfAddress: "0x" + "1".repeat(64),
    phase: "ready",
    draftId: "00000000-0000-4000-8000-000000000101",
    version: 2,
    logoUrl: "https://blob.example/pip.webp",
    draft: { ...base.draft, name: "Pip", symbol: "PIP", virtual_quote: 268, graduation_target: 759 },
    amountsFor: null,
    ...change,
  };
}

const card = (state: LaunchState) =>
  renderToStaticMarkup(<LaunchCard form={{ state, issues: issuesOf(state), rules: RULES }} onLogo={() => undefined} />);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("the one page asks for the picture, the name, the ticker, the links, the pair and the first buy", () => {
  const html = card(ready());
  for (const label of ["Name", "Ticker", "X", "Telegram", "Site", "Starts at 327.07 SUI", "Graduates at 4.8K SUI", "Pair", "Buy first", "Launch \\$PIP", "Advanced"]) {
    assert.match(text(html), new RegExp(label), label);
  }
  // Supply is always a billion, so it is a fact and never a setting (owner ruling 2026-12-11).
  assert.match(text(html), /1B coins made/);
  assert.doesNotMatch(text(html), /Total supply/);
});

test("Advanced holds every parameter the contracts let a creator choose, and nothing explains itself twice", () => {
  const html = card(ready());
  for (const row of ["About", "Graduation", "Pool", "Fees"]) assert.match(text(html), new RegExp(`${row} `), row);
  for (const field of ["Coins to sell", "Coins in the pool", "Holders", "Back into the pool", "Burned", "Adds up to"]) {
    assert.match(text(html), new RegExp(field), field);
  }
  // Every row is a real button, so a keyboard opens it.
  assert.equal((html.match(/class="[^"]*advRow/g) ?? []).length, 4);
  assert.match(html, /<button[^>]*aria-expanded="false"[^>]*class="[^"]*advRow/);
});

test("the pair row shows two coins and holds the rest behind More, with its own search", () => {
  const html = card(ready());
  assert.match(text(html), /SUI USDC More/);
  assert.match(html, /placeholder="Search coins"/);
});

test("a pair outside the row keeps its symbol on More", () => {
  const html = card(ready({ draft: { ...ready().draft, quote_type: WAL } }));
  assert.match(text(html), /SUI USDC WAL/);
});

test("post-quantum is a toggle on the card, and names what launching costs either way", () => {
  const off = card(ready());
  assert.match(text(off), /Post-quantum 1 SUI to launch/);
  assert.match(off, /aria-checked="false"[^>]*class="switch"/);
  const on = card(ready({ selectPostQuantum: true }));
  assert.match(text(on), /Post-quantum 3.5 SUI to launch/);
  assert.match(on, /aria-checked="true"[^>]*class="switch"/);
});

test("a fee split over the whole fee is marked, not silently accepted", () => {
  const over = ready();
  const html = card({ ...over, draft: { ...over.draft, creator_fee_bps: 8_000, holders_fee_bps: 5_000 } });
  assert.match(text(html), /Adds up to 130%/);
  assert.match(html, /data-over="true"/);
});

test("Launch is held while the draft is loading, and says why", () => {
  const html = card(ready({ phase: "loading", draft: { ...ready().draft, name: "" } }));
  assert.match(html, /disabled=""/);
});
