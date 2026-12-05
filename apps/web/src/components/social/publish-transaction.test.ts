import assert from "node:assert/strict";
import test from "node:test";
import { TransactionError, type ClientWithCoreApi } from "@mysten/sui/client";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { z } from "zod";

import { findTransaction, readPublishProgress, savedTransactionFields, sendPublishTransaction } from "./publish-transaction.ts";

const BYTES = new Uint8Array([1, 2, 3, 4]);
const DIGEST = TransactionDataBuilder.getDigestFromBytes(BYTES);
const RESERVATION = "5b0c2a52-8d4b-4c3e-9a51-0b1f4f0b8d11";
const DETAILS = { effects: true, objectTypes: true };
const CONFIRMED = { $kind: "Transaction", Transaction: { digest: DIGEST } };

function fixture(sponsorAnswer: () => Response, execute: () => Promise<unknown> = async () => CONFIRMED, getTransaction?: () => Promise<unknown>, waited: unknown = CONFIRMED) {
  const calls: string[] = [];
  const client = {
    core: {
      async waitForTransaction(request: unknown) {
        calls.push(`wait ${JSON.stringify(request)}`);
        return waited;
      },
      async executeTransaction(request: { transaction: Uint8Array; signatures: string[] }) {
        calls.push(`execute ${toBase64(request.transaction)} ${request.signatures.join(",")}`);
        return execute();
      },
      async getTransaction({ digest }: { digest: string }) {
        calls.push(`read ${digest}`);
        if (!getTransaction) throw new TransactionError("notFound", digest);
        return getTransaction();
      },
    },
  } as unknown as ClientWithCoreApi;
  const fetch: typeof globalThis.fetch = async (url) => {
    calls.push(`fetch ${String(url)}`);
    return sponsorAnswer();
  };
  const options = {
    cancelled: "Cancelled in the wallet.",
    unconfirmed: "Not confirmed.",
    keep: () => calls.push("keep"),
    drop: () => calls.push("drop"),
    fee: "wallet" as const,
  };
  const send = () => ({
    api: { getAccessToken: async () => "token", fetch },
    client,
    async sign(bytes: Uint8Array) {
      calls.push("sign");
      return { bytes: toBase64(bytes), signature: "signature" };
    },
  });

  return { calls, options, send };
}

test("an expired sponsor reservation drops the saved step and stops", async () => {
  const flow = fixture(() => Response.json({ error: { code: "reservation_expired" } }, { status: 410 }));

  await assert.rejects(
    sendPublishTransaction(flow.send(), { bytes: toBase64(BYTES), digest: DIGEST, reservationId: RESERVATION }, flow.options),
    { message: "Not confirmed. Code: reservation_expired." },
  );
  assert.deepEqual(flow.calls, ["sign", "keep", `fetch /api/presale/sponsor/${RESERVATION}/execute`, "drop"]);
});

test("a sponsor that executed another digest stops before waiting for it", async () => {
  const flow = fixture(() => Response.json({ digest: "another-digest", effects: { status: "success" } }));

  await assert.rejects(
    sendPublishTransaction(flow.send(), { bytes: toBase64(BYTES), digest: DIGEST, reservationId: RESERVATION }, flow.options),
    { message: "The sponsor returned a different transaction digest. Keep this draft and contact support. Code: request_failed." },
  );
  assert.deepEqual(flow.calls, ["sign", "keep", `fetch /api/presale/sponsor/${RESERVATION}/execute`]);
});

test("a step the creator pays for is submitted by the browser, with no sponsor call", async () => {
  const flow = fixture(() => Response.json({}));

  const result = await sendPublishTransaction(flow.send(), { bytes: toBase64(BYTES), digest: DIGEST }, flow.options);

  assert.deepEqual(result, CONFIRMED);
  assert.deepEqual(flow.calls, [
    "sign",
    "keep",
    `execute ${toBase64(BYTES)} signature`,
    `wait {"digest":"${DIGEST}","include":{"effects":true,"objectTypes":true}}`,
  ]);
});

test("a creator-paid step the chain rejected is waited for, so its failure is read from Sui", async () => {
  const rejected = async () => ({ $kind: "FailedTransaction", FailedTransaction: { digest: DIGEST } });
  const flow = fixture(() => Response.json({}), rejected);

  assert.deepEqual(await sendPublishTransaction(flow.send(), { bytes: toBase64(BYTES), digest: DIGEST }, flow.options), CONFIRMED);
  assert.deepEqual(flow.calls, [
    "sign",
    "keep",
    `execute ${toBase64(BYTES)} signature`,
    `wait {"digest":"${DIGEST}","include":{"effects":true,"objectTypes":true}}`,
  ]);

  // Whatever the wait reports is what the caller gets: a step the chain refused
  // must not come back as a success because the send was discarded.
  const FAILED = { $kind: "FailedTransaction", FailedTransaction: { digest: DIGEST } };
  const failed = fixture(() => Response.json({}), rejected, undefined, FAILED);
  assert.deepEqual(await sendPublishTransaction(failed.send(), { bytes: toBase64(BYTES), digest: DIGEST }, failed.options), FAILED);
});

test("a creator-paid send that answered nothing readable is reconciled by digest, never sent again", async () => {
  const seen = fixture(() => Response.json({}), async () => {
    throw new Error("socket hung up");
  }, async () => CONFIRMED);

  assert.deepEqual(await sendPublishTransaction(seen.send(), { bytes: toBase64(BYTES), digest: DIGEST }, seen.options), CONFIRMED);
  assert.deepEqual(seen.calls, ["sign", "keep", `execute ${toBase64(BYTES)} signature`, `read ${DIGEST}`]);

  const unseen = fixture(() => Response.json({}), async () => {
    throw new Error("socket hung up");
  });

  await assert.rejects(
    sendPublishTransaction(unseen.send(), { bytes: toBase64(BYTES), digest: DIGEST }, unseen.options),
    { message: "Not confirmed. Code: execution_unconfirmed." },
  );
  // Nothing is dropped: the step keeps its saved bytes, and only the server
  // deciding this plan failed swaps them, so nothing can be sent twice.
  assert.deepEqual(unseen.calls, ["sign", "keep", `execute ${toBase64(BYTES)} signature`, `read ${DIGEST}`]);

  // A lost reply for a step the chain refused reconciles to that refusal, not to
  // "not confirmed": losing the reply must not hide an answer Sui already has.
  const FAILED = { $kind: "FailedTransaction", FailedTransaction: { digest: DIGEST } };
  const refused = fixture(() => Response.json({}), async () => {
    throw new Error("socket hung up");
  }, async () => FAILED);

  assert.deepEqual(await sendPublishTransaction(refused.send(), { bytes: toBase64(BYTES), digest: DIGEST }, refused.options), FAILED);
  assert.deepEqual(refused.calls, ["sign", "keep", `execute ${toBase64(BYTES)} signature`, `read ${DIGEST}`]);
});

test("a sponsored flow refuses a saved step that lost its reservation, before the wallet opens", async () => {
  // Create's presale publishing is Blast's to pay. A checkpoint with no
  // reservation must not quietly fall through to the creator's own gas, so it
  // never reaches the wallet: nothing is signed, kept or sent.
  const flow = fixture(() => Response.json({}));

  await assert.rejects(
    sendPublishTransaction(flow.send(), { bytes: toBase64(BYTES), digest: DIGEST }, { ...flow.options, fee: "sponsored" }),
    { message: "Saved progress uses wallet gas. Keep this draft and contact support. Code: publish_progress_invalid." },
  );
  assert.deepEqual(flow.calls, []);
});

test("a publish cancelled while the wallet signs is neither kept nor sent", async () => {
  const flow = fixture(() => Response.json({}));
  const cancel = new AbortController();
  const send = flow.send();

  await assert.rejects(
    sendPublishTransaction(
      {
        ...send,
        api: { ...send.api, signal: cancel.signal },
        async sign(bytes: Uint8Array) {
          cancel.abort();
          return send.sign(bytes);
        },
      },
      { bytes: toBase64(BYTES), digest: DIGEST, reservationId: RESERVATION },
      flow.options,
    ),
    { name: "AbortError" },
  );
  assert.deepEqual(flow.calls, ["sign"]);
});

test("a sponsored step waits for the digest it saved, with its effects and object types", async () => {
  const flow = fixture(() => Response.json({ digest: DIGEST, effects: { status: "success" } }));

  const result = await sendPublishTransaction(flow.send(), { bytes: toBase64(BYTES), digest: DIGEST, reservationId: RESERVATION }, flow.options);

  assert.deepEqual(result, CONFIRMED);
  assert.deepEqual(flow.calls, [
    "sign",
    "keep",
    `fetch /api/presale/sponsor/${RESERVATION}/execute`,
    `wait {"digest":"${DIGEST}","include":{"effects":true,"objectTypes":true}}`,
  ]);
});

test("a transaction Sui has not seen is absent, and any other read failure stops", async () => {
  const unseen = {
    core: {
      async getTransaction({ digest, include }: { digest: string; include: unknown }) {
        assert.deepEqual(include, DETAILS);
        throw new TransactionError("notFound", digest);
      },
    },
  } as unknown as ClientWithCoreApi;
  const unavailable = {
    core: {
      async getTransaction() {
        throw new Error("fullnode unavailable");
      },
    },
  } as unknown as ClientWithCoreApi;

  assert.equal(await findTransaction(unseen, DIGEST), null);
  await assert.rejects(findTransaction(unavailable, DIGEST), { message: "fullnode unavailable" });
});

test("progress saved before a lowered first buy carries its steps to the new version", () => {
  const schema = z.object({
    version: z.number(),
    transactions: z.record(z.string(), z.object(savedTransactionFields).optional()),
  });
  const words = { invalid: "Saved progress is invalid.", changed: "This draft changed." };
  const saved = { bytes: toBase64(BYTES), digest: DIGEST, reservationId: RESERVATION };
  const raw = JSON.stringify({ version: 3, transactions: { publish_coin: saved, register_currency: saved, create_launch: saved } });

  // Named steps carry over to the version the draft moved on to, marked as
  // carried, and an unnamed one is dropped. A carried step is only ever looked
  // up on chain: one that landed is the transaction that counts, whatever
  // version asked for it, and one that did not is rebuilt for the draft now.
  const carried = { ...saved, carried: true };
  assert.deepEqual(
    readPublishProgress(raw, schema, 4, words, ["publish_coin", "register_currency", "create_launch"]),
    { version: 4, transactions: { publish_coin: carried, register_currency: carried, create_launch: carried } },
  );
  assert.deepEqual(
    readPublishProgress(raw, schema, 4, words, ["publish_coin"]),
    { version: 4, transactions: { publish_coin: carried } },
  );

  // Without that allowance an older version is still refused outright, which
  // is what every other flow does.
  assert.throws(() => readPublishProgress(raw, schema, 4, words), { message: `${words.changed} Code: request_failed.` });

  // The same version is read whole, and bytes that do not match their digest
  // are still invalid.
  assert.deepEqual(readPublishProgress(raw, schema, 3, words, ["publish_coin"]).transactions.create_launch, saved);
  const tampered = JSON.stringify({ version: 3, transactions: { publish_coin: { ...saved, digest: "0xdead" } } });
  assert.throws(() => readPublishProgress(tampered, schema, 4, words, ["publish_coin"]), { message: `${words.invalid} Code: publish_progress_invalid.` });
});
