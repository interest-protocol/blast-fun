import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { rules } from "../../../../test/fixtures/css-cascade.ts";
import { HistoryWallet } from "./WalletAddress.tsx";
import { CompactTradeRow } from "./CompactTradeList";

const WALLET = `0x${"a".repeat(64)}`;

test("an opened trade links to the trader's page: a profile, or else the wallet", () => {
  const receipt = (profile: Readonly<{ callsign: string; avatarUrl: null }> | null) => renderToStaticMarkup(
    <CompactTradeRow figures={{ value: "$12", worth: "MC", at: "$18K" }} side="buy" trader="trader" profile={profile} wallet={WALLET} timestampMs={0} tokens="10" quote={null} digest={null} explorer={null} entering={false} leaving={false} />,
  ).split("<dl")[1]!;
  assert.match(receipt({ callsign: "kido", avatarUrl: null }), /href="\/@kido"/);
  assert.match(receipt(null), new RegExp(`href="/wallet/${WALLET}"`));
});

test("wherever a row drops the trader's face, the opened trade shows the link to their page", () => {
  const sheet = rules(readFileSync(new URL("./Activity.module.css", import.meta.url), "utf8"));
  const where = (part: RegExp, display: string) => sheet
    .filter((rule) => part.test(rule.selector) && new RegExp(`display: ${display}`).test(rule.body) && rule.media)
    .map((rule) => rule.media);
  const dropped = where(/\.traderFace/, "none");
  assert.ok(dropped.length > 0);
  assert.deepEqual(where(/\.traderPage/, "flex"), dropped);
  assert.ok(sheet.some((rule) => !rule.media && /\.traderPage$/.test(rule.selector) && /display: none/.test(rule.body)), "a row that keeps the face shows no second link");
});

test("gross and settled history keep address and settlement in one trader cell", () => {
  for (const gross of [false, true]) {
    const cell = renderToStaticMarkup(<HistoryWallet address={WALLET} gross={gross} />);
    assert.match(cell, /^<span[^>]*data-wallet-only/);
    assert.match(cell, /Copy wallet address/);
    assert.equal(cell.includes("Gross"), gross);
    if (gross) assert.match(cell, /Gross<\/small><\/span>$/);
  }
});
