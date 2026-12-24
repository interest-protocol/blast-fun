import assert from "node:assert/strict";
import test from "node:test";

import { toBase58 } from "@mysten/sui/utils";

import { createProvider, externalId, solanaExternalId } from "./provider.ts";

const did = "did:privy:test-user";
const accountId = "09027e16-f0fd-4cb7-bd74-f879e02ae327";
const mainAddress = "0x" + "12".repeat(32);
const key = new Uint8Array(32).fill(7);
const address = toBase58(key);
const identity = solanaExternalId(accountId);
const embedded = {
  type: "wallet",
  connector_type: "embedded",
  wallet_client_type: "privy",
  recovery_method: "privy-v2",
  imported: false,
  user_can_sign: true,
};
const main = { ...embedded, chain_type: "sui", id: "main", address: mainAddress };
const listed = { ...embedded, chain_type: "solana", id: "sol", address, delegated: false };

function fixture() {
  const posts: unknown[] = [];
  const state = {
    exists: true,
    entries: [main, listed] as unknown[],
    wallet: {} as Record<string, unknown>,
    quorum: {} as Record<string, unknown>,
  };
  const provider = createProvider({
    appId: "test",
    appSecret: "synthetic",
    async transport(input, init) {
      const url = new URL(String(input));
      const path = url.pathname + url.search;
      if (path === "/v1/users/" + encodeURIComponent(did)) {
        return Response.json({ id: did, linked_accounts: state.entries });
      }
      if (path === "/v1/key_quorums/owner") {
        return Response.json({
          id: "owner",
          user_ids: [did],
          authorization_keys: [],
          authorization_threshold: 1,
          ...state.quorum,
        });
      }
      if (init?.method === "POST") {
        assert.equal(path, "/v1/wallets");
        assert.equal(new Headers(init.headers).get("privy-idempotency-key"), identity);
        posts.push(JSON.parse(String(init.body)));
        state.exists = true;
      } else {
        assert.equal(path, "/v1/wallets/ext_wal_" + identity + "?include_archived=true");
      }
      if (!state.exists) {
        return new Response(null, { status: 404 });
      }
      return Response.json({
        id: "sol",
        chain_type: "solana",
        address,
        owner_id: "owner",
        external_id: identity,
        additional_signers: [],
        policy_ids: [],
        archived_at: null,
        imported_at: null,
        public_key: Buffer.from(key).toString("hex"),
        ...state.wallet,
      });
    },
  });
  return { provider, state, posts };
}

test("the Solana AI wallet id is separate from the Sui one and stays in the AI namespace", () => {
  assert.notEqual(identity, externalId(accountId));
  assert.match(identity, /^blast_ai_sol_[A-Za-z0-9_-]{43}$/);
  assert.equal(solanaExternalId(accountId), identity);
});

test("reads and creates the user's own Solana wallet", async () => {
  const { provider, state, posts } = fixture();
  assert.deepEqual(await provider.resolveSolana(identity, did, mainAddress), {
    address,
    walletId: "sol",
  });

  state.exists = false;
  assert.equal(await provider.resolveSolana(identity, did, mainAddress), null);
  assert.deepEqual(await provider.createSolana(identity, did, mainAddress), {
    address,
    walletId: "sol",
  });
  assert.deepEqual(posts, [
    {
      chain_type: "solana",
      owner: { user_id: did },
      external_id: identity,
      display_name: "Blast AI",
    },
  ]);
});

test("refuses a Solana wallet that anyone else could control or that doesn't match", async () => {
  const cases: [string, (state: ReturnType<typeof fixture>["state"]) => void][] = [
    ["extra signer", (s) => (s.wallet = { additional_signers: [{ signer_id: "x" }] })],
    ["policy", (s) => (s.wallet = { policy_ids: ["p"] })],
    ["other external id", (s) => (s.wallet = { external_id: externalId(accountId) })],
    ["sui chain", (s) => (s.wallet = { chain_type: "sui" })],
    ["key mismatch", (s) => (s.wallet = { public_key: "ab".repeat(32) })],
    ["unreadable key", (s) => (s.wallet = { public_key: Buffer.from(key).toString("base64") })],
    ["bad address", (s) => (s.wallet = { address: "0x" + "12".repeat(32) })],
    ["archived", (s) => (s.wallet = { archived_at: 1 })],
    ["shared owner", (s) => (s.quorum = { user_ids: [did, "did:privy:other"] })],
    ["owner key", (s) => (s.quorum = { authorization_keys: [{ public_key: "k" }] })],
    ["not listed", (s) => (s.entries = [main])],
    ["delegated", (s) => (s.entries = [main, { ...listed, delegated: true }])],
    ["listed twice", (s) => (s.entries = [main, listed, listed])],
    ["listed elsewhere", (s) => (s.entries = [main, { ...listed, address: toBase58(new Uint8Array(32).fill(9)) }])],
    ["no main", (s) => (s.entries = [listed])],
  ];
  for (const [name, change] of cases) {
    const { provider, state } = fixture();
    change(state);
    await assert.rejects(provider.resolveSolana(identity, did, mainAddress), name);
  }
  const base58 = fixture();
  base58.state.wallet = { public_key: address };
  assert.equal((await base58.provider.resolveSolana(identity, did, mainAddress))?.address, address);
  const absent = fixture();
  absent.state.wallet = { public_key: undefined };
  assert.equal((await absent.provider.resolveSolana(identity, did, mainAddress))?.address, address);

  const { provider } = fixture();
  await assert.rejects(provider.resolveSolana(externalId(accountId), did, mainAddress), "Sui id");
  await assert.rejects(provider.createSolana(identity, "not-a-did", mainAddress), "did");
});
