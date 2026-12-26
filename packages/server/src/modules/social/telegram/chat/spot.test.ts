import assert from "node:assert/strict";
import test from "node:test";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { clearCoinCatalog, installCoinCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { LISTED_COIN_ROWS } from "../../../../../../core/test/fixtures/modules/social/listed-coins.ts";
import { shortcut } from "./commands.ts";
import { spotCard, spotRequest } from "./spot.ts";

const denied = async (): Promise<never> => assert.fail("Unexpected tool call");

test("exact Sui spot requests bind the canonical asset and use verified decimal precision", async () => {
  const parsed = spotRequest("Can you quote 1 SUI of $USDC via Aftermath?");
  assert.deepEqual(parsed, { query: "USDC", amount: "1" });
  assert.deepEqual(spotRequest("/quote USDC 1"), parsed);
  const card = await spotCard(
    {
      read: denied,
      aftermath: async (coinType, input) => {
        assert.equal(coinType, USDC_COIN_TYPE);
        assert.equal(input, "1");
        return {
          coinType,
          input,
          outputAtoms: "1234567",
          protocols: ["Cetus", "Bluefin"],
          blastPools: [],
        };
      },
    },
    parsed!,
  );
  assert.match(card.text, /1 SUI → 1\.234567 USDC/);
  assert.match(card.text, /Cetus, Bluefin/);
  assert.match(card.text, /No order placed/);
});

test("a quote asked before the coin list is read answers that there is no route", async (t) => {
  clearCoinCatalog();
  t.after(() => installCoinCatalog(LISTED_COIN_ROWS));
  const card = await spotCard({ read: denied, aftermath: denied }, { query: "USDC", amount: "1" });
  assert.match(card.text, /No verified route.*No order placed/);
});

test("unknown tickers, extra terms, unverifiable decimals and wrong-pool routes cannot invent a quote", async () => {
  assert.equal(spotRequest("quote 1 SUI of WAL then buy"), null);
  const unknown = await spotCard(
    { read: denied, aftermath: denied },
    { query: "NOT_A_COIN", amount: "1" },
  );
  assert.match(unknown.text, /full mainnet coin type/);
  const coinType = "0x" + "7".repeat(64) + "::cat::CAT";
  const request = { query: coinType, amount: "1" };
  const route = { coinType, input: "1", outputAtoms: "123", protocols: ["Cetus"], blastPools: [] };
  const raw = await spotCard({ read: denied, aftermath: async () => route }, request);
  assert.match(raw.text, /123 raw units/);
  const wrong = await spotCard(
    { read: denied, aftermath: async () => ({ ...route, coinType: USDC_COIN_TYPE }) },
    request,
  );
  assert.match(wrong.text, /No verified route/);
  const blocked = await spotCard(
    { read: denied, aftermath: async () => ({ ...route, blastPools: ["a", "b"] }) },
    request,
  );
  assert.match(blocked.text, /No verified route/);
});

test("short coin lookups bypass the model without taking over commands or common words", () => {
  for (const text of ["CAT", "$CAT", "How much is $CAT?"])
    assert.deepEqual(shortcut(text, false), { kind: "coin", query: "CAT" });
  for (const text of ["STOP", "SUI", "HELP", "SELL", "YES", "hello"])
    assert.equal(shortcut(text, false), null);
});
