import assert from "node:assert/strict";
import test from "node:test";

import {
  endWalletSession,
  hasWalletSessionHint,
  signInWithWallet,
  type WalletSigner,
} from "./wallet-sign-in-client.ts";

/** Social UI-08: the browser side of Slush sign-in, over a stub wallet and a stub fetch. */

const ADDRESS = `0x${"ab".repeat(32)}`;
const CHALLENGE = { challenge_id: "00000000-0000-4000-8000-000000000001", message: "BLAST.FUN wallet verification\n…", expires_at_ms: 1 };

type Call = Readonly<{ path: string; method: string; credentials: RequestCredentials | undefined; body: unknown }>;

function stubFetch(answers: Readonly<Record<string, Response | (() => Response) | Error>>) {
  const calls: Call[] = [];
  const fetchImpl = (async (path: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    calls.push({ path, method, credentials: init.credentials, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const answer = answers[`${method} ${path}`];
    if (answer instanceof Error) throw answer;
    if (!answer) return new Response(null, { status: 404 });
    return typeof answer === "function" ? answer() : answer;
  }) as typeof fetch;
  return { calls, fetchImpl };
}

function signer(overrides: Partial<WalletSigner> = {}) {
  const events: string[] = [];
  const wallet: WalletSigner = {
    connect: async () => {
      events.push("connect");
      return ADDRESS;
    },
    signPersonalMessage: async (message) => {
      events.push(`sign:${message === CHALLENGE.message}`);
      return "c2lnbmF0dXJl";
    },
    disconnect: async () => {
      events.push("disconnect");
    },
    ...overrides,
  };
  return { wallet, events };
}

const json = (status: number, body: unknown) => () => Response.json(body, { status });

test("UI-08: Slush sign-in connects, signs the server's challenge and proves it, same-origin, and keeps the connection for trades", async () => {
  const { calls, fetchImpl } = stubFetch({
    "POST /api/social/sign-in/challenge": json(200, CHALLENGE),
    "POST /api/social/sign-in/session": json(201, { expires_at_ms: 2 }),
  });
  const { wallet, events } = signer();
  assert.equal(await signInWithWallet(wallet, fetchImpl), "signed-in");
  assert.deepEqual(events, ["connect", "sign:true"], "Slush 2026-11-21: the first trade then opens one popup, not two");
  assert.deepEqual(calls, [
    { path: "/api/social/sign-in/challenge", method: "POST", credentials: "same-origin", body: { address: ADDRESS } },
    {
      path: "/api/social/sign-in/session",
      method: "POST",
      credentials: "same-origin",
      body: { challenge_id: CHALLENGE.challenge_id, address: ADDRESS, message: CHALLENGE.message, signature: "c2lnbmF0dXJl" },
    },
  ]);
});

test("a malformed sign-in challenge ends the flow before requesting a signature", async () => {
  const { calls, fetchImpl } = stubFetch({
    "POST /api/social/sign-in/challenge": json(200, { ...CHALLENGE, challenge_id: "invalid" }),
  });
  const { wallet, events } = signer();

  assert.equal(await signInWithWallet(wallet, fetchImpl), "failed");
  assert.deepEqual(events, ["connect", "disconnect"]);
  assert.equal(calls.length, 1);
});

test("UI-08: closing Slush or refusing to sign is a cancel; a refused proof or an outage a failure; 429 a limit", async () => {
  const ok = { "POST /api/social/sign-in/challenge": json(200, CHALLENGE) };
  const rejected = signer({ connect: async () => Promise.reject(new Error("User rejected the request.")) });
  assert.equal(await signInWithWallet(rejected.wallet, stubFetch(ok).fetchImpl), "cancelled");
  assert.deepEqual(rejected.events, [], "nothing to disconnect before a connection");
  assert.equal(await signInWithWallet(signer({ connect: async () => Promise.reject(new Error("boom")) }).wallet, stubFetch(ok).fetchImpl), "failed");

  const declined = signer({ signPersonalMessage: async () => Promise.reject(new Error("Signature declined")) });
  assert.equal(await signInWithWallet(declined.wallet, stubFetch(ok).fetchImpl), "cancelled");
  assert.deepEqual(declined.events, ["connect", "disconnect"]);

  const refused = stubFetch({ ...ok, "POST /api/social/sign-in/session": json(400, { error: { code: "wallet_proof_invalid" } }) });
  const refusedProof = signer();
  assert.equal(await signInWithWallet(refusedProof.wallet, refused.fetchImpl), "failed");
  assert.deepEqual(refusedProof.events, ["connect", "sign:true", "disconnect"], "a failed sign-in keeps no connection");
  assert.equal(await signInWithWallet(signer().wallet, stubFetch({ "POST /api/social/sign-in/challenge": json(429, {}) }).fetchImpl), "rate-limited");
  assert.equal(
    await signInWithWallet(signer().wallet, stubFetch({ ...ok, "POST /api/social/sign-in/session": json(429, {}) }).fetchImpl),
    "rate-limited",
  );
  assert.equal(await signInWithWallet(signer().wallet, stubFetch({ "POST /api/social/sign-in/challenge": new TypeError("offline") }).fetchImpl), "failed");
});

test("UI-08: sign-out deletes the session; an outage reports false, never a throw", async () => {
  const out = stubFetch({ "DELETE /api/social/sign-in/session": json(200, { signed_in: false }) });
  assert.equal(await endWalletSession(out.fetchImpl), true);
  assert.equal(out.calls[0]?.method, "DELETE");
  assert.equal(out.calls[0]?.credentials, "same-origin");
  assert.equal(await endWalletSession(stubFetch({ "DELETE /api/social/sign-in/session": new TypeError("offline") }).fetchImpl), false);
});

test("UI-08: the hint cookie is read exactly", () => {
  assert.equal(hasWalletSessionHint("a=1; __Host-blast_wallet_hint=1; b=2"), true);
  assert.equal(hasWalletSessionHint("__Host-blast_wallet_hint=0"), false);
  assert.equal(hasWalletSessionHint("x__Host-blast_wallet_hint=1"), false);
  assert.equal(hasWalletSessionHint(""), false);
});

test("closing the address change during signature approval preserves the existing session", async () => {
  const { calls, fetchImpl } = stubFetch({ "POST /api/social/sign-in/challenge": json(200, CHALLENGE) });
  const controller = new AbortController();
  const { wallet, events } = signer({ signPersonalMessage: async () => {
    controller.abort();
    return "stale-signature";
  } });
  assert.notEqual(await signInWithWallet(wallet, fetchImpl, controller.signal, true), "signed-in");
  assert.equal(calls.length, 1);
  assert.deepEqual(events, ["connect"]);
});

test("closing the sheet while the gate refreshes never sends the proof again", async () => {
  const { createGateAwareFetch } = await import("../../lib/api-gate-client.ts");
  const controller = new AbortController();
  const calls: string[] = [];
  const network = (async (url: string) => {
    calls.push(url);
    if (url === "/api/social/sign-in/challenge") return Response.json(CHALLENGE);
    if (url !== "/api/gate") return Response.json({ error: "gate_required" }, { status: 401, headers: { "x-blast-gate": "required" } });
    controller.abort();
    return new Response(null, { status: 204 });
  }) as unknown as typeof globalThis.fetch;
  assert.equal(await signInWithWallet(signer().wallet, createGateAwareFetch(network), controller.signal, true), "failed");
  assert.deepEqual(calls, ["/api/social/sign-in/challenge", "/api/social/sign-in/session", "/api/gate"]);
});

test("a withdrawal starting during wallet selection blocks replacing the session", async () => {
  const { duringWithdrawalBroadcast } = await import("../social/coins/withdraw-attempt.ts");
  const { calls, fetchImpl } = stubFetch({ "POST /api/social/sign-in/challenge": json(200, CHALLENGE) });
  const pending = Promise.withResolvers<void>();
  let broadcast: Promise<void> | undefined;
  const { wallet } = signer({ signPersonalMessage: async () => {
    broadcast = duringWithdrawalBroadcast(() => pending.promise);
    return "signature";
  } });
  try {
    assert.equal(await signInWithWallet(wallet, fetchImpl, undefined, true), "failed");
    assert.equal(calls.length, 1);
  } finally {
    pending.resolve();
    await broadcast;
  }
});
