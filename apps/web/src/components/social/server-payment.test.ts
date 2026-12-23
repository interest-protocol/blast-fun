import assert from "node:assert/strict";
import test from "node:test";

import { Transaction } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { buyCoinName } from "./coin-names/coin-name-flow.ts";
import { buyPromotion } from "./promotions/promotion-flow.ts";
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
const executed = (status = "success") => Response.json({ digest: "11111111111111111111111111111111", effects: { status } });

const boosting = { address: buyer, coinKey, offer, shownEndMs: null, onStep: () => undefined };

test("the order is kept before its payment goes out, and a payment that failed on Sui is no payment", async () => {
  const kept: unknown[] = [];
  const { asked, api } = server({ order: () => Response.json(boost), execute: refused, settle: refused });
  const onSend: Parameters<typeof buyPromotion>[0]["onSend"] = ({ promotion_id, price_mist, hours }) => {
    kept.push([promotion_id, price_mist, hours]);
    assert.deepEqual(asked, ["order"]);
  };
  assert.deepEqual(await buyPromotion({ ...boosting, api, signer: signs, onSend }), { sent: id }, "a lost answer may still be a payment");
  assert.deepEqual(kept, [[id, offer.price_mist, offer.hours]]);

  const failing = server({ order: () => Response.json(boost), execute: () => executed("failure"), settle: refused });
  const outcome = await buyPromotion({ ...boosting, api: failing.api, signer: signs, onSend: () => undefined });
  assert.ok("error" in outcome && outcome.error.includes("You weren’t charged"));
});

test("switching account while the wallet asks sends nothing", async () => {
  const account = new AbortController();
  const { asked, api } = server({ order: () => Response.json(boost), execute: executed, settle: refused });
  const switched = signer(async () => { account.abort(); return "signature"; });
  const outcome = await buyPromotion({ ...boosting, api: { ...api, signal: account.signal }, signer: switched, onSend: () => assert.fail("nothing goes out") });
  assert.ok("error" in outcome && outcome.error.includes("Nothing was sent"));
  assert.deepEqual(asked, ["order"]);
});

const naming = { address: buyer, signer: never, coinKey, name: "x69", symbol: "X69", offer: { price_mist: "50000000000", days: 365 }, onStep: () => undefined };

test("an order that charges or lasts differently from the screen is refused before signing", async () => {
  const order = { status: "ready", order_id: id, name: "x69", ...naming.offer, price_version: "test", sponsorship };
  for (const change of [{ price_mist: "60000000000" }, { days: 30 }]) {
    const { asked, api } = server({ order: () => Response.json({ ...order, ...change }), execute: refused, settle: refused });
    const outcome = await buyCoinName({ ...naming, api });
    assert.ok("error" in outcome && outcome.error.includes("coin_name_price_changed"));
    assert.deepEqual(asked, ["order"]);
  }
});

test("a name is asked for in SUI, and an order from a server that still charges USDC is never signed", async () => {
  const { days } = naming.offer;
  const sent: unknown[] = [];
  const usdc = { status: "ready", order_id: id, name: "x69", price_units: naming.offer.price_mist, days, price_version: "test", sponsorship };
  const { asked, api } = server({ order: () => Response.json(usdc), execute: refused, settle: refused });
  const fetch = (input: RequestInfo | URL, init?: RequestInit) => { sent.push(JSON.parse(String(init?.body))); return api.fetch(input); };
  const outcome = await buyCoinName({ ...naming, api: { ...api, fetch } });
  assert.ok("error" in outcome);
  assert.deepEqual(asked, ["order"]);
  assert.deepEqual(sent, [{ coin_key: coinKey, name: "x69", currency: "SUI" }]);
});
