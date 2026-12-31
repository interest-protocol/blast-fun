import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test, { after, beforeEach, type TestContext } from "node:test";

import { addresses, type Quote } from "@mayanfinance/swap-sdk";
import { PublicKey, Transaction } from "@solana/web3.js";
import { FetchRequest, Interface, toUtf8Bytes, toUtf8String } from "ethers";

import { guardQuote, type BridgeRequest } from "./bridge-guard.ts";
import { previewBridgeOut } from "./bridge-out-client.ts";
import { bridgeDestinations, CHAINS, type SourceToken } from "./bridge-model.ts";
import type { EvmWallet, QuoteInput } from "./bridge-sdk.ts";
import { evmSubmission, readEvmSubmission, recordingProvider, withEvmSubmissionLock } from "./evm-submission.ts";
import { mayanSdk, solanaSigner } from "./mayan-sdk.ts";
import { isSendRecordUnavailable } from "./send-record.ts";
import { readSolanaSubmission, rememberSolanaSubmission } from "./solana-submission.ts";

// The real Mayan SDK against a price API and a chain RPC faked on this machine: no network, nothing signed.

/** Live Mayan answers captured 2026-11-28 with placeholder addresses: Fast MCTP, then MCTP. */
const live = (pair: string) => JSON.parse(readFileSync(new URL(`../../../../test/fixtures/social/bridge/all-routes-${pair}.json`, import.meta.url), "utf8")) as [Quote, Quote];
const BLINK = (JSON.parse(readFileSync(new URL("../../../../test/fixtures/social/bridge/blink-quotes.json", import.meta.url), "utf8")) as Record<"baseUsdcToSui", Quote>).baseUsdcToSui;
const [FAST, MCTP] = live("base-usdc-sui");

const BLAST = `0x${"ab".repeat(32)}`;
const SOURCE = `0x${"11".repeat(20)}`;
const REQUEST: BridgeRequest = { chain: "base", token: CHAINS.base.tokens[1], to: bridgeDestinations().SUI, amountIn64: "20000000", blastAddress: BLAST, sourceAddress: SOURCE };
const SIGNED_OUT: QuoteInput = { chain: "base", token: REQUEST.token, to: REQUEST.to, amountIn64: REQUEST.amountIn64 };

/** `deadline64` moved past the real clock, which the adapter reads. */
const fresh = (quote: Quote): Quote => ({ ...quote, deadline64: String(Math.floor(Date.now() / 1000) + 3600) });

async function fakeMayan(t: TestContext, quotes: readonly Quote[], next = quotes) {
  const bodies: Array<Record<string, unknown>> = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      bodies.push(JSON.parse(body) as Record<string, unknown>);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ quotes: bodies.length === 1 ? quotes : next, minimumSdkVersion: [1, 0, 0] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const real = addresses.PRICE_URL;
  addresses.PRICE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(() => {
    addresses.PRICE_URL = real;
    server.close();
  });
  return bodies;
}

/** The browser storage the EVM send record is kept in, emptied for each test. */
const records = new Map<string, string>();
const storage = {
  getItem: (key: string) => records.get(key) ?? null,
  setItem: (key: string, value: string) => { records.set(key, value); },
  removeItem: (key: string) => { records.delete(key); },
};
Object.defineProperty(globalThis, "window", { configurable: true, value: Object.assign(new EventTarget(), { localStorage: storage }) });
beforeEach(() => records.clear());

const HASH = `0x${"fe".repeat(32)}`;
const word = (value: bigint) => `0x${value.toString(16).padStart(64, "0")}`;

/** Every ethers request in this file: an allowance already set, and each transaction mined at once. */
let chainId = 8453;
const receipt = () => ({
  transactionHash: HASH, blockHash: HASH, blockNumber: "0x10", transactionIndex: "0x0", from: SOURCE, to: SOURCE, contractAddress: null,
  logs: [], logsBloom: `0x${"00".repeat(256)}`, status: "0x1", cumulativeGasUsed: "0x1", gasUsed: "0x1", effectiveGasPrice: "0x1", type: "0x2",
});
function rpcResult(method: string): unknown {
  if (method === "eth_chainId") return `0x${chainId.toString(16)}`;
  if (method === "eth_blockNumber") return "0x10";
  if (method === "eth_call") return word(5n);
  if (method === "eth_getTransactionReceipt") return receipt();
  throw new Error(`Unexpected RPC call ${method}`);
}
FetchRequest.registerGetUrl(async (request) => {
  const sent = JSON.parse(toUtf8String(request.body!)) as { id: number; method: string } | Array<{ id: number; method: string }>;
  const answer = ({ id, method }: { id: number; method: string }) => ({ jsonrpc: "2.0", id, result: rpcResult(method) });
  const body = toUtf8Bytes(JSON.stringify(Array.isArray(sent) ? sent.map(answer) : answer(sent)));
  return { statusCode: 200, statusMessage: "OK", headers: { "content-type": "application/json" }, body };
});
after(() => FetchRequest.registerGetUrl(FetchRequest.createGetUrlFunc()));

type Sent = { to: string; data: string; from: string };

/** A wallet that records what it is asked to sign. */
function recordingWallet(sent: Sent[], answer: () => string = () => HASH): EvmWallet {
  return {
    kind: "evm",
    address: SOURCE,
    chainId,
    switchChain: async () => undefined,
    provider: async () => ({
      request: async ({ method, params }: { method: string; params?: unknown }) => {
        if (method === "eth_chainId") return `0x${chainId.toString(16)}`;
        if (method === "eth_accounts") return [SOURCE];
        if (method === "eth_estimateGas") return "0x30000";
        if (method === "eth_sendTransaction") {
          sent.push((params as [Sent])[0]);
          return answer();
        }
        throw new Error(`Unexpected wallet call ${method}`);
      },
    }),
  };
}

test("outbound preview cancels both a stale caller and a stalled Mayan response without newer abort APIs", async (t) => {
  t.mock.method(AbortSignal, "any", () => assert.fail("quotes must work without AbortSignal.any"));
  t.mock.method(AbortSignal, "timeout", () => assert.fail("quotes must work without AbortSignal.timeout"));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init.signal!;
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }));
  const ask = { from: "USDC", chain: "base", to: "USDC", amountIn64: "20000000" } as const;
  const changed = new AbortController();
  const cancelled = previewBridgeOut(ask, BLAST, SOURCE, changed.signal);
  changed.abort();
  await assert.rejects(cancelled, { name: "AbortError" });

  const stalled = previewBridgeOut(ask, BLAST, SOURCE, new AbortController().signal);
  t.mock.timers.tick(8_000);
  await assert.rejects(stalled, { name: "TimeoutError" });
});

const flags = (body: Record<string, unknown>) => Object.fromEntries(["blink", "fastMctp", "mctp", "swift", "wormhole", "shuttle", "monoChain", "gasless", "fullList"].map((key) => [key, body[key]]));

test("preview uses the first valid Mayan offer even when Fast MCTP is also available", async (t) => {
  const bodies = await fakeMayan(t, [BLINK, fresh(MCTP), fresh(FAST)]);
  assert.equal((await mayanSdk().quote(SIGNED_OUT)).type, "BLINK");
  assert.equal(bodies.length, 1);
  assert.deepEqual(flags(bodies[0]!), { blink: true, fastMctp: true, mctp: true, swift: false, wormhole: false, shuttle: false, monoChain: false, gasless: false, fullList: true });
  assert.equal("swapperAddress" in bodies[0]!, false);
  assert.equal("destinationAddress" in bodies[0]!, false);
});

const highAuto = { ...BLINK, slippageBps: 599 };

test("a wallet-bound request keeps Mayan’s order and skips only ineligible offers", async (t) => {
  const bodies = await fakeMayan(t, [highAuto, fresh(MCTP), fresh(FAST)]);
  const quote = await mayanSdk().quote({ ...SIGNED_OUT, swapper: SOURCE, destination: BLAST });
  assert.equal(quote.type, "MCTP");
  assert.equal(bodies.length, 1);
});

test("a wallet skips an expired Blink order for the next eligible route", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-26T08:42:00Z") });
  assert.deepEqual(guardQuote(BLINK, REQUEST, Date.now()), { ok: false, reason: "expired" });
  const bodies = await fakeMayan(t, [BLINK, fresh(FAST)]);
  const result = await mayanSdk().quote({ ...SIGNED_OUT, swapper: SOURCE, destination: BLAST });
  assert.equal(result.type, "FAST_MCTP");
  assert.equal(bodies.length, 1);
});

test("a capped wallet retry skips a Blink order bound to another recipient", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-26T08:40:00Z") });
  const bodies = await fakeMayan(t, [highAuto], [BLINK, fresh(MCTP)]);
  const result = await mayanSdk().quote({ ...SIGNED_OUT, swapper: SOURCE, destination: `0x${"cd".repeat(32)}` });
  assert.equal(result.type, "MCTP");
  assert.deepEqual(bodies.map((body) => body.slippageBps), ["auto", 500]);
});

test("a high automatic Blink quote gets one fresh quote at the cap for the same wallets and amount", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-26T08:40:00Z") });
  const capped = structuredClone({ ...BLINK, slippageBps: 500 });
  const order = capped.blinkQuote as { crossChain: { slippageBps: number } };
  order.crossChain.slippageBps = 500;
  const bodies = await fakeMayan(t, [highAuto], [capped, fresh(FAST)]);
  const result = await mayanSdk().quote({ ...SIGNED_OUT, swapper: SOURCE, destination: BLAST });
  assert.equal(result.type, "BLINK");
  assert.equal(result.slippageBps, 500);
  assert.deepEqual(guardQuote(result, REQUEST, Date.now()), { ok: true });
  assert.equal(bodies[0]!.swapperAddress, SOURCE);
  assert.equal(bodies[0]!.destinationAddress, BLAST);
  assert.deepEqual(bodies.map((body) => body.slippageBps), ["auto", 500]);
  assert.deepEqual(bodies[1], { ...bodies[0], slippageBps: 500 });
});

test("a second excessive quote stays blocked, even for an anonymous preview", async (t) => {
  const bodies = await fakeMayan(t, [highAuto]);
  await assert.rejects(mayanSdk().quote(SIGNED_OUT), { code: "BRIDGE_SLIPPAGE_LIMIT" });
  assert.deepEqual(bodies.map((body) => body.slippageBps), ["auto", 500]);
  assert.ok(bodies.every((body) => !("swapperAddress" in body || "destinationAddress" in body)));
});

test("a replacement still has to match the amount", async (t) => {
  const bodies = await fakeMayan(t, [highAuto], [{ ...BLINK, effectiveAmountIn64: "1" }]);
  await assert.rejects(mayanSdk().quote(SIGNED_OUT));
  assert.equal(bodies.length, 2);
});

test("a usable alternative wins without asking again", async (t) => {
  const bodies = await fakeMayan(t, [highAuto, fresh(MCTP)]);
  assert.equal((await mayanSdk().quote(SIGNED_OUT)).type, "MCTP");
  assert.equal(bodies.length, 1);
});

test("a mismatched quote or malformed slippage cannot trigger a second request", async (t) => {
  const bodies = await fakeMayan(t, [{ ...highAuto, effectiveAmountIn64: "1" }, { ...BLINK, slippageBps: 501.5 }]);
  await assert.rejects(mayanSdk().quote(SIGNED_OUT));
  assert.equal(bodies.length, 1);
});

for (const only of [FAST, MCTP]) {
  test(`a ${only.type} answer alone is built by the SDK for the Blast address and sent once`, async (t) => {
    await fakeMayan(t, [fresh(only)]);
    const sdk = mayanSdk();
    const quote = await sdk.quote({ ...SIGNED_OUT, swapper: SOURCE, destination: BLAST });
    assert.equal(quote.type, only.type);
    const sent: Sent[] = [];
    const signed: string[] = [];
    assert.equal(await sdk.send(quote, REQUEST, recordingWallet(sent), (hash) => signed.push(hash), new AbortController().signal), HASH);
    assert.deepEqual(signed, [HASH]);
    assert.equal(sent.length, 1);
    assert.equal(readEvmSubmission(SOURCE), null, "a hash from the wallet leaves the next send free");
    assert.ok(sent[0]!.data.includes(BLAST.slice(2)), "the Blast address is in the call");
  });
}

test("inbound send switches the source connector before asking it to sign", async (t) => {
  await fakeMayan(t, [fresh(FAST)]);
  const sdk = mayanSdk();
  const quote = await sdk.quote({ ...SIGNED_OUT, swapper: SOURCE, destination: BLAST });
  const sent: Sent[] = [];
  const base = recordingWallet(sent);
  const order: string[] = [];
  let active = 10;
  const wallet: EvmWallet = {
    ...base,
    switchChain: async (next) => { order.push(`switch:${next}`); active = next; },
    provider: async () => {
      const provider = await base.provider();
      return { request: async (args) => {
        if (args.method === "eth_chainId") return `0x${active.toString(16)}`;
        if (args.method === "eth_sendTransaction") order.push(`sign:${active}`);
        return provider.request(args);
      } };
    },
  };
  const hash = await sdk.send(quote, REQUEST, wallet, () => undefined, new AbortController().signal);
  assert.equal(hash, HASH);
  assert.deepEqual(order, ["switch:8453", "sign:8453"]);
});

test("an inbound network change during gas estimation prevents signing and never holds the next send", async (t) => {
  await fakeMayan(t, [fresh(FAST)]);
  const sdk = mayanSdk();
  const quote = await sdk.quote({ ...SIGNED_OUT, swapper: SOURCE, destination: BLAST });
  const sent: Sent[] = [];
  const base = recordingWallet(sent);
  let active = 8453;
  const wallet: EvmWallet = {
    ...base,
    provider: async () => {
      const provider = await base.provider();
      return { request: async (args) => {
        if (args.method === "eth_chainId") return `0x${active.toString(16)}`;
        if (args.method === "eth_estimateGas") active = 10;
        return provider.request(args);
      } };
    },
  };
  await assert.rejects(sdk.send(quote, REQUEST, wallet, () => assert.fail("no signature"), new AbortController().signal));
  assert.deepEqual(sent, []);
  assert.equal(readEvmSubmission(SOURCE), null);
});

test("a press that ends on the last read before the wallet opens no prompt and holds nothing", async (t) => {
  await fakeMayan(t, [fresh(FAST)]);
  const sdk = mayanSdk();
  const quote = await sdk.quote({ ...SIGNED_OUT, swapper: SOURCE, destination: BLAST });
  const sent: Sent[] = [];
  const base = recordingWallet(sent);
  let ended = false;
  let estimated = false;
  const wallet: EvmWallet = {
    ...base,
    provider: async () => {
      const provider = await base.provider();
      return { request: async (args) => {
        if (args.method === "eth_estimateGas") estimated = true;
        if (args.method === "eth_chainId" && estimated) ended = true;
        return provider.request(args);
      } };
    },
  };
  const press = { get aborted() { return ended; }, throwIfAborted() { if (ended) throw new Error("ended"); } };
  await assert.rejects(sdk.send(quote, REQUEST, wallet, () => assert.fail("no signature"), press));
  assert.equal(ended, true, "the press ended only after the gas estimate");
  assert.deepEqual(sent, []);
  assert.equal(readEvmSubmission(SOURCE), null);
});

test("Solana is asked only while the press still counts", async () => {
  const address = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
  const transaction = new Transaction({ recentBlockhash: address, feePayer: new PublicKey(address) });
  const press = new AbortController();
  let asked = 0;
  const sign = solanaSigner({ kind: "solana", address, signTransaction: async (bytes) => { asked += 1; return bytes; } }, press.signal, () => undefined, () => undefined, (work) => work());
  await sign(transaction);
  assert.equal(asked, 1);
  press.abort();
  await assert.rejects(sign(transaction), { name: "AbortError" });
  assert.equal(asked, 1);
});

test("a quote expiring during wallet setup never opens a signing prompt or saves a send record", async (t) => {
  const start = Date.now();
  const quote = fresh(FAST);
  const sent: Sent[] = [];
  const wallet = recordingWallet(sent);
  const sdk = mayanSdk();
  let time = start;
  t.mock.method(Date, "now", () => time);
  const lateWallet: EvmWallet = { ...wallet, provider: async () => {
    time = Number(quote.deadline64) * 1000;
    return wallet.provider();
  } };
  await assert.rejects(
    sdk.send(quote, REQUEST, lateWallet, () => assert.fail("no signature"), new AbortController().signal),
    /Bridge quote refused before signing: expired/,
  );
  assert.deepEqual(sent, []);
  assert.equal(readEvmSubmission(SOURCE), null);
});

test("a wallet that sends and then answers with an error is not asked to send again", async (t) => {
  await fakeMayan(t, [fresh(FAST)]);
  const sdk = mayanSdk();
  const quote = await sdk.quote({ ...SIGNED_OUT, swapper: SOURCE, destination: BLAST });
  const sent: Sent[] = [];
  const wallet = recordingWallet(sent, () => { throw new Error("Transaction rejected by the node"); });
  const send = () => sdk.send(quote, REQUEST, wallet, () => undefined, new AbortController().signal);
  await assert.rejects(send());
  await assert.rejects(send(), { message: "An earlier transfer from this wallet has no clear answer" });
  assert.equal(sent.length, 1);
});

test("a send the person rejects in the wallet leaves the next one free", async (t) => {
  await fakeMayan(t, [fresh(FAST)]);
  const sdk = mayanSdk();
  const quote = await sdk.quote({ ...SIGNED_OUT, swapper: SOURCE, destination: BLAST });
  const sent: Sent[] = [];
  const wallet = recordingWallet(sent, () => { throw Object.assign(new Error("Request denied"), { code: 4001 }); });
  const send = () => sdk.send(quote, REQUEST, wallet, () => undefined, new AbortController().signal);
  await assert.rejects(send());
  await assert.rejects(send());
  assert.equal(sent.length, 2);
});

test("a wallet that words the person's no without EIP-1193's code also leaves the next send free", async () => {
  const provider = recordingProvider({ request: async () => { throw new Error("User denied transaction signature."); } }, SOURCE, "base");
  await assert.rejects(provider.request({ method: "eth_sendTransaction", params: [] }));
  assert.equal(readEvmSubmission(SOURCE), null);
  const oneL = recordingProvider({ request: async () => { throw new Error("User canceled the request."); } }, SOURCE, "base");
  await assert.rejects(oneL.request({ method: "eth_sendTransaction", params: [] }));
  assert.equal(readEvmSubmission(SOURCE), null);
});

test("an answer that is not a transaction hash holds the wallet, however its address is written", async () => {
  const mixedCase = `0x${"aB".repeat(20)}`;
  // Longer than a hash, as a signature is.
  const signature = recordingProvider({ request: async () => `0x${"a".repeat(130)}` }, mixedCase, "arbitrum");
  await assert.rejects(signature.request({ method: "eth_sendTransaction", params: [] }), { message: "The wallet returned no transaction hash" });
  assert.equal(evmSubmission(readEvmSubmission(mixedCase.toLowerCase()))?.chain, "arbitrum");
  records.clear();
  // Words that only end in a hash are no hash either.
  const words = recordingProvider({ request: async () => `failed ${HASH}` }, mixedCase, "arbitrum");
  await assert.rejects(words.request({ method: "eth_sendTransaction", params: [] }), { message: "The wallet returned no transaction hash" });
  assert.match(readEvmSubmission(mixedCase.toLowerCase()) ?? "", /^arbitrum:\d+$/);
});

test("a wallet is not asked to send when the browser cannot keep the record", async (t) => {
  await fakeMayan(t, [fresh(FAST)]);
  const sdk = mayanSdk();
  const quote = await sdk.quote({ ...SIGNED_OUT, swapper: SOURCE, destination: BLAST });
  const sent: Sent[] = [];
  t.mock.method(storage, "setItem", () => { throw new Error("QuotaExceededError"); });
  // The card tells the person to close other tabs and reload, so the code must come through ethers.
  await assert.rejects(sdk.send(quote, REQUEST, recordingWallet(sent), () => undefined, new AbortController().signal), isSendRecordUnavailable);
  assert.equal(sent.length, 0);
});

test("a wallet held by one send refuses a second at once, never queuing it", async () => {
  const release = Promise.withResolvers<void>();
  const first = withEvmSubmissionLock(SOURCE, () => release.promise);
  let secondRan = false;
  const second = assert.rejects(withEvmSubmissionLock(SOURCE, async () => { secondRan = true; }), isSendRecordUnavailable);
  // The first send finishes and frees the wallet: a send waiting in line would run now.
  release.resolve();
  await first;
  await second;
  assert.equal(secondRan, false);
});

test("a browser without Web Locks starts no send", async (t) => {
  Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  t.after(() => { Reflect.deleteProperty(navigator, "locks"); });
  let ran = false;
  await assert.rejects(async () => withEvmSubmissionLock(SOURCE, async () => { ran = true; }), isSendRecordUnavailable);
  assert.equal(ran, false);
});

test("a Solana wallet with an unsettled send is not asked to sign another", async () => {
  const address = "11111111111111111111111111111111";
  rememberSolanaSubmission(address, "signature", { slot: 1, blockhash: "hash", lastValidBlockHeight: 10 });
  const wallet = { kind: "solana" as const, address, signTransaction: async () => assert.fail("the wallet was asked") };
  await assert.rejects(mayanSdk().send(fresh(MCTP), { ...REQUEST, chain: "solana" }, wallet, () => undefined, new AbortController().signal), /awaiting confirmation/);
});

test("closing a stalled Solana status check keeps the signature and frees the wallet for another check", async (t) => {
  const address = "11111111111111111111111111111111";
  rememberSolanaSubmission(address, "signature", { slot: 1, blockhash: "hash", lastValidBlockHeight: 10 });
  const saved = readSolanaSubmission(address);
  const started = Promise.withResolvers<void>();
  const check = new AbortController();
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    started.resolve();
    await new Promise<void>((_done, reject) => init.signal!.addEventListener("abort", () => reject(new Error("status read cancelled")), { once: true }));
  });
  const sdk = mayanSdk();
  const first = assert.rejects(sdk.checkSolanaSubmission(address, check.signal), /status read cancelled/);
  await started.promise;
  check.abort();
  await first;
  assert.equal(readSolanaSubmission(address), saved);
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    const { id } = JSON.parse(String(init.body));
    return Response.json({ id, jsonrpc: "2.0", result: { context: { slot: 2 }, value: [{ slot: 2, confirmations: null, confirmationStatus: "finalized", err: null }] } });
  });
  assert.deepEqual(await sdk.checkSolanaSubmission(address, new AbortController().signal), { signature: "signature", state: "confirmed" });
  assert.equal(readSolanaSubmission(address), null);
});

test("an old Ethereum USDT allowance is set to zero before the new one", async () => {
  chainId = 1;
  try {
    const usdt: SourceToken = { symbol: "USDT", decimals: 6, mayan: "0xdAC17F958D2ee523a2206206994597C13D831ec7", native: false, reserve: 0n, logo: null };
    const quote = { ...fresh(MCTP), fromChain: "ethereum", fromToken: { ...MCTP.fromToken, chainId: 1, wChainId: 2, contract: usdt.mayan, symbol: "USDT" } } as Quote;
    const sent: Sent[] = [];
    await mayanSdk().approve(quote, { ...REQUEST, chain: "ethereum", token: usdt }, recordingWallet(sent), new AbortController().signal);
    const erc20 = new Interface(["function approve(address spender, uint256 value)"]);
    const approvals = sent.map(({ to, data }) => [to.toLowerCase(), erc20.decodeFunctionData("approve", data)[1] as bigint]);
    assert.deepEqual(approvals, [[usdt.mayan.toLowerCase(), 0n], [usdt.mayan.toLowerCase(), 20_000_000n]]);
  } finally {
    chainId = 8453;
  }
});
