import assert from "node:assert/strict";
import test from "node:test";

import { Transaction } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { buyCoinName } from "./coin-names/coin-name-flow.ts";
import { buyPromotion, confirmPromotion } from "./promotions/promotion-flow.ts";
import type { SponsoredSigner } from "./sponsored-transaction.ts";

const buyer = `0x${"a".repeat(64)}`;
const sponsor = `0x${"b".repeat(64)}`;
const id = "00000000-0000-4000-8000-000000000001";
const coinKey = `0x${"4".repeat(64)}::x69::X69`;
const offer = { price_mist: "25000000000", hours: 24 };

const tx = new Transaction();
tx.setSender(buyer);
tx.setGasOwner(sponsor);
tx.setGasPrice(1_000);
tx.setGasBudget(1_000_000);
tx.setGasPayment([{ objectId: `0x${"1".repeat(64)}`, version: "1", digest: "11111111111111111111111111111111" }]);
const sponsorship = { reservation_id: id, transaction_bytes: toBase64(await tx.build()), sponsor_signature: "sponsor", expires_at_ms: Date.now() + 60_000, gas_budget: "1000000" };
const boost = { status: "ready", promotion_id: id, ...offer, price_version: "test", sponsorship };
const refused = () => Response.json({ error: { code: "service_unavailable" } }, { status: 503 });

/** Answers each route in turn and keeps what was asked. */
function server(answers: Readonly<Record<"order" | "execute" | "settle", () => Response>>) {
  const asked: string[] = [];
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = String(input);
    const route = url.endsWith("/execute") ? "execute" : url.endsWith("/settle") ? "settle" : "order";
    asked.push(route);
    return answers[route]();
  };
  return { asked, api: { getAccessToken: async () => "token", fetch } };
}

const signer = (signTransaction: () => Promise<string>) => ({ fee: "sponsored", signTransaction }) as unknown as SponsoredSigner;
const signs = signer(async () => "signature");
const never = signer(async () => assert.fail("nothing to sign"));
const executed = () => Response.json({ digest: "11111111111111111111111111111111", effects: { status: "success" } });
const onStep = () => undefined;

test("a payment whose result was lost is only ever checked, on the order it paid", async () => {
  const { asked, api } = server({ order: () => Response.json(boost), execute: executed, settle: refused });
  const lost = await buyPromotion({ api, address: buyer, signer: signs, coinKey, offer, shownEndMs: null, onStep });
  assert.ok("error" in lost && lost.unconfirmed === id && lost.error.includes("won’t pay twice"));
  const again = await confirmPromotion(api, id);
  assert.ok("error" in again && again.unconfirmed === id);
  assert.deepEqual(asked, ["order", "execute", "settle", "settle"], "one order, one payment");
});

test("switching account while the wallet asks sends nothing", async () => {
  const account = new AbortController();
  const { asked, api } = server({ order: () => Response.json(boost), execute: executed, settle: refused });
  const switched = signer(async () => { account.abort(); return "signature"; });
  const outcome = await buyPromotion({ api: { ...api, signal: account.signal }, address: buyer, signer: switched, coinKey, offer, shownEndMs: null, onStep });
  assert.ok("error" in outcome && !outcome.unconfirmed && outcome.error.includes("Nothing was sent"));
  assert.deepEqual(asked, ["order"]);
});

test("an order that charges or lasts differently from the screen is refused before signing", async () => {
  const shown = { price_units: "50000000", days: 365 };
  const order = { status: "ready", order_id: id, name: "x69", ...shown, price_version: "test", sponsorship };
  for (const change of [{ price_units: "60000000" }, { days: 30 }]) {
    const { asked, api } = server({ order: () => Response.json({ ...order, ...change }), execute: executed, settle: refused });
    const outcome = await buyCoinName({ api, address: buyer, signer: never, coinKey, name: "x69", symbol: "X69", offer: shown, onStep });
    assert.ok("error" in outcome && outcome.error.includes("coin_name_price_changed"));
    assert.deepEqual(asked, ["order"]);
  }
});
