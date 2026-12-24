import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { sellAllRequestSchema, type SellAllBuild, type SellAllRequest } from "@blast/core/modules/social/contracts/sell-all.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/web/contracts/trades.ts";

import { sellAllCoins, type SellAllDependencies, type SellAllInput, type SellAllStep } from "./sell-all-send.ts";
import { readSentSale } from "./sent-sale.ts";

const wallet = (digit: string) => `0x${digit.repeat(64)}`;
const coin = (name: string) => `0x${"a".repeat(64)}::${name}::${name.toUpperCase()}`;
const RESERVATION = "00000000-0000-4000-8000-000000000001";

async function saleBytes(sender: string, amount: number): Promise<Uint8Array> {
  const tx = new Transaction();
  tx.setSender(sender);
  tx.moveCall({ target: "0x2::coin::zero", typeArguments: [SOCIAL_TRADE_BASE_COINS.sui], arguments: [tx.pure.u64(amount)] });
  tx.setGasOwner(wallet("9"));
  tx.setGasPrice(1000);
  tx.setGasBudget(10_000_000);
  tx.setGasPayment([{ objectId: wallet("8"), version: "1", digest: "11111111111111111111111111111111" }]);
  return tx.build();
}

type Answer = Partial<Pick<SellAllBuild, "later" | "kept">> & Readonly<{ sells: readonly string[]; minimum?: string; bytes: Uint8Array }>;

/** A server that answers `answers` in turn, a wallet that signs, and a Sui that pays `gain` for each sale. */
function world(seller: string, answers: readonly Answer[], given: Readonly<{ signs?: () => Promise<string>; lands?: "Transaction" | "FailedTransaction" | "never"; gain?: string }> = {}) {
  const asked: SellAllRequest[] = [];
  const sent: string[] = [];
  const steps: SellAllStep[] = [];
  let signed = 0;
  const fetch = async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url).endsWith("/execute")) {
      sent.push(String(url));
      const digest = TransactionDataBuilder.getDigestFromBytes(answers[sent.length - 1]!.bytes);
      return Response.json({ digest, effects: { status: given.lands === "FailedTransaction" ? "failure" : "success" } });
    }
    const request = sellAllRequestSchema.parse(JSON.parse(String(init?.body)));
    const answer = answers[asked.push(request) - 1]!;
    const sold = request.coins.filter((each) => answer.sells.includes(each.coin_type));
    return Response.json({
      sender: seller, payout_type: SOCIAL_TRADE_BASE_COINS[request.payout], later: answer.later ?? [], kept: answer.kept ?? [],
      sold: sold.map(({ coin_type, amount }) => ({ coin_type, amount, expected_out: "100" })),
      sale: sold.length === 0 ? null : {
        expected_out: "100", minimum_out: answer.minimum ?? sold.reduce((sum, each) => sum + BigInt(each.min_out), 0n).toString(),
        transaction: { payer: "blast", reservation_id: RESERVATION, transaction_bytes: toBase64(answer.bytes), expires_at_ms: Date.now() + 60_000 },
      },
    } satisfies SellAllBuild);
  };
  const transaction = { balanceChanges: [{ address: seller, coinType: SOCIAL_TRADE_BASE_COINS.sui, amount: given.gain ?? "95" }, { address: seller, coinType: coin("one"), amount: "-7" }] };
  const client = { core: {
    waitForTransaction: async () => {
      if (given.lands === "never") throw new Error("not found");
      const kind = given.lands ?? "Transaction";
      return { $kind: kind, [kind]: transaction };
    },
    getTransaction: async () => { throw new Error("not found"); },
  } } as unknown as ClientWithCoreApi;
  const deps: SellAllDependencies = {
    api: { getAccessToken: async () => "token", fetch: fetch as typeof globalThis.fetch },
    client: () => client,
    wallet: async () => ({ address: seller, signer: "privy" }),
    embedded: (address) => ({ fee: "sponsored", address, signTransaction: async () => { signed += 1; return given.signs ? given.signs() : "signature"; } }),
    walletSigner: () => assert.fail("a Privy wallet signs with its own key"),
    moved: () => undefined,
    canSubmit: () => true,
  };
  const input: SellAllInput = {
    payout: "sui", slippage_bps: 100, walletAddress: seller, onStep: (step) => steps.push(step),
    coins: ["one", "two", "three"].map((name) => ({ coin_type: coin(name), amount: "7", min_out: "30" })),
  };
  return { deps, input, asked, sent, steps, signs: () => signed };
}

const types = (request: SellAllRequest | undefined) => request?.coins.map((each) => each.coin_type);

test("one signature sells every coin that fits; only what did not fit is asked for again, once the first sale landed", async () => {
  const seller = wallet("1");
  const [one, two, three] = [coin("one"), coin("two"), coin("three")];
  const run = world(seller, [
    { sells: [one], later: [three], kept: [{ coin_type: two, reason: "no_market" }], bytes: await saleBytes(seller, 1) },
    { sells: [three], bytes: await saleBytes(seller, 2) },
  ]);
  const end = await sellAllCoins(run.deps, run.input);
  assert.deepEqual(end.stopped, null);
  assert.deepEqual(end.sold, [one, three]);
  assert.equal(end.received, 190n, "what the wallet gained, from Sui");
  assert.deepEqual(end.kept, [{ coin_type: two, reason: "no_market" }]);
  assert.deepEqual(run.asked.map(types), [[one, two, three], [three]], "a kept coin never comes back, a sold one is never sent again");
  assert.equal(run.signs(), 2);
  assert.deepEqual(run.steps.map(({ phase, sale, more }) => `${phase} ${sale}${more ? "+" : ""}`),
    ["preparing 1", "signing 1+", "selling 1+", "preparing 2", "signing 2", "selling 2"]);
  assert.equal(readSentSale(seller), null, "nothing is left on the way");
});

test("coins that all stay do not stop the ones that wait behind them", async () => {
  const seller = wallet("5");
  const [one, two, three] = [coin("one"), coin("two"), coin("three")];
  const run = world(seller, [
    { sells: [], later: [three], kept: [{ coin_type: one, reason: "no_market" }, { coin_type: two, reason: "no_market" }], bytes: await saleBytes(seller, 1) },
    { sells: [three], bytes: await saleBytes(seller, 1) },
  ]);
  const end = await sellAllCoins(run.deps, run.input);
  assert.deepEqual([end.sold, end.kept.length, end.stopped], [[three], 2, null]);
  assert.equal(run.signs(), 1, "nothing to sell asks for no signature");
});

const refusals = {
  "sells for less than the screen showed": { minimum: "89" },
  "comes from another wallet": { sender: wallet("7") },
} as const;
for (const [name, wrong] of Object.entries(refusals)) {
  test(`a sale that ${name} is never signed`, async () => {
    const seller = wallet("2");
    const run = world(seller, [{ sells: ["one", "two", "three"].map(coin), bytes: await saleBytes("sender" in wrong ? wrong.sender : seller, 1), ...("minimum" in wrong ? { minimum: wrong.minimum } : {}) }]);
    const end = await sellAllCoins(run.deps, run.input);
    assert.equal(end.stopped?.kind, "failed");
    assert.equal(run.signs() + run.sent.length, 0);
  });
}

test("a no in the wallet sends nothing and says so calmly", async () => {
  const seller = wallet("3");
  const run = world(seller, [{ sells: [coin("one")], bytes: await saleBytes(seller, 1) }], { signs: async () => { throw new Error("User rejected the request"); } });
  const end = await sellAllCoins(run.deps, run.input);
  assert.equal(end.stopped?.kind, "cancelled");
  assert.equal(run.sent.length, 0);
  assert.deepEqual(end.sold, []);
});

test("a sale Sui does not show yet blocks the next one until it settles or can no longer land", async (t: TestContext) => {
  const seller = wallet("4");
  const answer = { sells: [coin("one")], bytes: await saleBytes(seller, 1) };
  const first = world(seller, [answer], { lands: "never" });
  const end = await sellAllCoins(first.deps, first.input);
  assert.equal(end.stopped?.kind, "unsettled");
  assert.deepEqual(end.sold, [], "nobody says it sold");

  const again = world(seller, [answer]);
  assert.equal((await sellAllCoins(again.deps, again.input)).stopped?.kind, "failed");
  assert.equal(again.asked.length, 0, "a second press asks for nothing while the first may land");

  const now = Date.now();
  t.mock.method(Date, "now", () => now + 4 * 60_000);
  assert.deepEqual((await sellAllCoins(again.deps, again.input)).sold, [coin("one")], "it sells once the first can no longer land");
});
