import assert from "node:assert/strict";
import test from "node:test";
import { TransactionError, type ClientWithCoreApi } from "@mysten/sui/client";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { findTransaction, publishStopped, sendPublishTransaction } from "./publish-transaction.ts";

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

test("a creator-paid step the chain rejected is read from Sui, never reported as a success", async () => {
  const FAILED = { $kind: "FailedTransaction", FailedTransaction: { digest: DIGEST } };
  const failed = fixture(() => Response.json({}), async () => FAILED, undefined, FAILED);

  assert.deepEqual(await sendPublishTransaction(failed.send(), { bytes: toBase64(BYTES), digest: DIGEST }, failed.options), FAILED);
  assert.deepEqual(failed.calls, [
    "sign",
    "keep",
    `execute ${toBase64(BYTES)} signature`,
    `wait {"digest":"${DIGEST}","include":{"effects":true,"objectTypes":true}}`,
  ]);
});

test("a creator-paid send that answered nothing readable is reconciled by digest, never sent again", async () => {
  const lost = async () => {
    throw new Error("socket hung up");
  };
  const seen = fixture(() => Response.json({}), lost, async () => CONFIRMED);
  assert.deepEqual(await sendPublishTransaction(seen.send(), { bytes: toBase64(BYTES), digest: DIGEST }, seen.options), CONFIRMED);
  assert.deepEqual(seen.calls, ["sign", "keep", `execute ${toBase64(BYTES)} signature`, `read ${DIGEST}`]);

  const unseen = fixture(() => Response.json({}), lost);
  await assert.rejects(
    sendPublishTransaction(unseen.send(), { bytes: toBase64(BYTES), digest: DIGEST }, unseen.options),
    { message: "Not confirmed. Code: execution_unconfirmed." },
  );
  // The step keeps its saved bytes, so a retry finds them by digest instead of sending twice.
  assert.deepEqual(unseen.calls, ["sign", "keep", `execute ${toBase64(BYTES)} signature`, `read ${DIGEST}`]);
});

test("a sponsored flow refuses a saved step that lost its reservation, before the wallet opens", async () => {
  // Create's presale publishing is Blast's to pay: a checkpoint with no
  // reservation must never fall through to the creator's own gas.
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

test("a no in the wallet stops the publish as a calm cancel with no code; a failed signature keeps its code", async () => {
  const flow = fixture(() => Response.json({}));
  const refused = await sendPublishTransaction(
    { ...flow.send(), sign: async () => { throw new Error("User rejected the request."); } },
    { bytes: toBase64(BYTES), digest: DIGEST, reservationId: RESERVATION },
    flow.options,
  ).catch((error: unknown) => error);
  assert.deepEqual(publishStopped(refused, "Publishing could not finish.", "publish_failed"), { cancelled: true, message: "Cancelled in the wallet." });
  const broken = await sendPublishTransaction(
    { ...flow.send(), sign: async () => { throw new Error("internal error"); } },
    { bytes: toBase64(BYTES), digest: DIGEST, reservationId: RESERVATION },
    flow.options,
  ).catch((error: unknown) => error);
  assert.deepEqual(publishStopped(broken, "Publishing could not finish.", "publish_failed"), { cancelled: false, message: "Your wallet could not sign. Reconnect it and retry. Code: sign_failed." });
});
