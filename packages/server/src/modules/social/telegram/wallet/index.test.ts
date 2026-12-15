import assert from "node:assert/strict";
import test from "node:test";

import { Ed25519PublicKey } from "@mysten/sui/keypairs/ed25519";

import { createAiWallet, createBotWalletReader, walletReply } from "./index.ts";
import { externalId } from "./provider.ts";

const did = "did:privy:test-user";
const link = {
  accountId: "09027e16-f0fd-4cb7-bd74-f879e02ae327",
  address: "0x" + "12".repeat(32),
  telegramId: "12893",
  grantId: "727a5877-e760-4feb-b64d-89ee2100332e",
  linkedAtMs: 1,
};
const consent = {
  approved: true,
  grantId: link.grantId,
  telegramId: link.telegramId,
} as const;
const publicKey = new Ed25519PublicKey(new Uint8Array(32).fill(3));
const address = publicKey.toSuiAddress();
const main = {
  type: "wallet",
  chain_type: "sui",
  connector_type: "embedded",
  wallet_client_type: "privy",
  recovery_method: "privy-v2",
  imported: false,
  user_can_sign: true,
  id: "main",
  address: link.address,
};
const additional = { ...main, id: "assistant", address, delegated: false };
const identity = externalId(link.accountId);
const lookup = "/v1/wallets/ext_wal_" + identity + "?include_archived=true";

function fixture(enabled = true, depositEnabled = false) {
  const calls: string[] = [];
  const posts: RequestInit[] = [];
  const state = {
    did: did as string | null,
    exists: true,
    wallet: {} as Record<string, unknown>,
    quorum: {} as Record<string, unknown>,
    entries: [main, additional],
    balances: [] as string[],
    beforeBalance: async () => {},
    generation: 0,
    projected: null as string | null,
    balanceDown: false,
    revoked: false,
    offline: false,
    dropped: false,
  };
  const wallet = createAiWallet({
    enabled,
    depositEnabled,
    appId: "test",
    appSecret: "synthetic",
    projection: {
      async begin() {
        const generation = ++state.generation;
        state.projected = null;
        return async (subject, value) => {
          if (subject !== did || generation !== state.generation) return false;
          state.projected = value;
          return true;
        };
      },
    },
    async ownerDid(current) {
      assert.equal(current.accountId, link.accountId);
      return state.did;
    },
    async balance(requested) {
      state.balances.push(requested);
      await state.beforeBalance();
      if (state.revoked) {
        state.did = null;
      }
      if (state.balanceDown) {
        throw new Error("offline");
      }
      return {
        total: "9007199254740993",
        coins: "9007199254740993",
        addressBalance: "0",
        asOf: "fixture",
        checkpoint: "1",
      };
    },
    async transport(input, init) {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://api.privy.io");
      assert.equal(init?.cache, "no-store");
      assert.equal(init?.redirect, "error");
      assert.ok(init?.signal);
      const path = url.pathname + url.search;
      calls.push(path);
      if (state.offline) {
        return new Response("private failure", { status: 503 });
      }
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
        posts.push(init);
        state.exists = true;
        state.entries = [main, additional];
        if (state.dropped) {
          throw new Error("Lost response after creation");
        }
      } else {
        assert.equal(path, lookup);
      }
      if (!state.exists) {
        return new Response(null, { status: 404 });
      }
      return Response.json({
        id: "assistant",
        chain_type: "sui",
        address,
        owner_id: "owner",
        external_id: identity,
        additional_signers: [],
        policy_ids: [],
        archived_at: null,
        imported_at: null,
        public_key: publicKey.toBase64(),
        ...state.wallet,
      });
    },
  });
  return { wallet, calls, state, posts };
}

test("a newer failed check invalidates a read or creation waiting for the balance", async () => {
  for (const create of [false, true]) {
    const { state, wallet } = fixture(true, true);
    assert.ok(wallet);
    if (create) {
      state.exists = false;
      state.entries = [main];
    }
    const waiting = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    state.beforeBalance = () => {
      waiting.resolve();
      return resume.promise;
    };
    const slow = create ? wallet.create(link, consent, did) : wallet.read(link, did);
    await waiting.promise;
    state.offline = true;
    await assert.rejects(wallet.read(link, did));
    resume.resolve();
    await assert.rejects(slow);
    assert.equal(state.projected, null);
    state.offline = false;
    assert.equal((await wallet.read(link, did))?.address, address);
    assert.equal(state.projected, address);
  }
});

test("owner lookup after unlink verifies the exact sole owner and never creates or exports", async () => {
  const { wallet, state, posts } = fixture();
  assert.ok(wallet);
  state.did = null;
  const recover = () => wallet.recover(link.accountId, did, link.address);
  assert.deepEqual(await recover(), { walletId: additional.id, address });
  state.quorum = { user_ids: [did, "did:privy:another"] };
  await assert.rejects(recover);
  state.quorum = {};
  state.entries = [main];
  await assert.rejects(recover);
  state.exists = false;
  assert.equal(await recover(), null);
  assert.deepEqual(posts, []);
  assert.deepEqual(state.balances, []);
});

test("the poller cannot use a main, missing or revoked projection even across a balance read", async () => {
  let bound: string | null = link.address;
  const reads: string[] = [];
  const reader = createBotWalletReader({ address: async () => bound }, async (target) => {
    reads.push(target);
    bound = null;
    throw new Error("offline");
  });
  assert.equal(await reader.read(link), null);
  bound = null;
  assert.equal(await reader.read(link), null);
  bound = address;
  assert.equal(await reader.read(link), null);
  assert.deepEqual(reads, [address]);
});

test("disabled poller only refers to Blast settings and never reads the main wallet", async () => {
  const { wallet, calls } = fixture(false);
  assert.equal(wallet, undefined);
  assert.deepEqual(await walletReply(wallet, link), {
    text: "Open Telegram settings on Blast to view your AI wallet.",
  });
  assert.deepEqual(calls, []);
});

test("status and deposit reads cannot provision or expose private account metadata", async () => {
  const { wallet, state, posts } = fixture(true, true);
  assert.ok(wallet);
  state.exists = false;
  assert.equal(await wallet.read(link, did), null);
  assert.match((await walletReply(wallet, link)).text, /create your separate AI wallet/);
  state.exists = true;
  assert.deepEqual(await wallet.read(link, did), {
    address,
    balanceMist: "9007199254740993",
    network: "sui:mainnet",
    depositEnabled: true,
    tradingEnabled: false,
  });
  const reply = await walletReply(wallet, link);
  assert.ok(reply.text.includes(address));
  assert.ok(reply.text.includes("9007199.254740993 SUI"));
  assert.equal(reply.text.includes(link.address), false);
  assert.deepEqual(state.balances, [address, address]);
  assert.deepEqual(posts, []);
});

test("explicit owner approval creates one user wallet and subsequent links retrieve the same identity", async () => {
  const { wallet, state, posts } = fixture();
  assert.ok(wallet);
  state.exists = false;
  state.entries = [main];
  const created = await wallet.create(link, consent, did);
  assert.equal(created.address, address);
  assert.equal(created.depositEnabled, false);
  assert.equal(created.tradingEnabled, false);
  assert.equal((await walletReply(wallet, link)).text.includes(address), false);
  assert.deepEqual(await wallet.create(link, consent, did), created);
  assert.deepEqual(
    await wallet.read({ ...link, grantId: "replacement", telegramId: "43" }, did),
    created,
  );
  assert.equal(posts.length, 1);
  const post = posts.at(0);
  assert.ok(post);
  assert.equal(new Headers(post.headers).get("privy-idempotency-key"), identity);
  assert.deepEqual(JSON.parse(String(post.body)), {
    chain_type: "sui",
    owner: { user_id: did },
    external_id: identity,
    display_name: "Blast AI",
  });
  assert.match(identity, /^blast_ai_[a-zA-Z0-9_-]{43}$/);
  assert.notEqual(identity, externalId("another"));
});

test("only the owner's AI label can resolve a separate wallet, in either inventory order", async () => {
  const { wallet, state, posts } = fixture();
  assert.ok(wallet);
  const labelled = { ...additional, external_id: identity };
  for (const entries of [[labelled, main], [main, labelled]]) {
    state.entries = entries;
    assert.equal((await wallet.recover(link.accountId, did, main.address))?.address, address);
  }
  const wrong = { ...additional, external_id: externalId("another") };
  const wrongMain = { ...main, external_id: identity };
  for (const entries of [[main, wrong], [wrongMain, additional]]) {
    state.entries = entries;
    await assert.rejects(wallet.recover(link.accountId, did, main.address));
  }
  assert.equal(posts.length, 0);
});

test("wrong grants, senders and ownership fail before provider calls", async () => {
  const { wallet, calls, state } = fixture();
  assert.ok(wallet);
  await assert.rejects(wallet.create(link, { ...consent, grantId: "other" }, did));
  await assert.rejects(wallet.create(link, { ...consent, telegramId: "32" }, did));
  await assert.rejects(wallet.create(link, consent, "did:privy:another"));
  state.did = null;
  await assert.rejects(wallet.read(link));
  await assert.rejects(wallet.create(link, consent, did));
  assert.deepEqual(calls, []);
});

test("refuses the primary address, other owners, delegated or archived wallets and ambiguous identities", async () => {
  const { wallet, state, posts } = fixture();
  assert.ok(wallet);
  for (const patch of [
    { address: link.address },
    { owner_id: null },
    { chain_type: "ethereum" },
    { id: "wrong" },
    { external_id: "other" },
    { public_key: "invalid" },
    { additional_signers: [{}] },
    { archived_at: 1 },
    { policy_ids: ["unknown"] },
    { imported_at: 1 },
  ]) {
    state.wallet = patch;
    await assert.rejects(wallet.create(link, consent, did));
  }
  state.wallet = {};
  for (const patch of [
    { user_ids: ["did:privy:other"] },
    { user_ids: [did, did] },
    { authorization_keys: [{}] },
    { key_quorum_ids: ["another"] },
    { authorization_threshold: 2 },
  ]) {
    state.quorum = patch;
    await assert.rejects(wallet.read(link));
  }
  state.quorum = {};
  for (const entries of [
    [main],
    [additional],
    [main, { ...additional, delegated: true }],
    [main, { ...additional, delegated: undefined }],
    [main, additional, { ...additional, id: "alias" }],
  ]) {
    state.entries = entries;
    await assert.rejects(wallet.read(link));
  }
  assert.deepEqual(state.balances, []);
  assert.deepEqual(posts, []);
});

test("an outage never creates a replacement or presents a missing balance as zero", async () => {
  const { wallet, state, posts } = fixture(true, true);
  assert.ok(wallet);
  state.offline = true;
  await assert.rejects(wallet.create(link, consent, did));
  assert.equal((await walletReply(wallet, link)).text.includes("private failure"), false);
  state.offline = false;
  state.balanceDown = true;
  const status = await wallet.read(link);
  assert.equal(status?.balanceMist, null);
  assert.equal(status?.depositEnabled, false);
  state.revoked = true;
  await assert.rejects(wallet.read(link));
  assert.deepEqual(posts, []);
});

test("an uncertain creation recovers by external ID without a second POST", async () => {
  const { wallet, state, posts } = fixture();
  assert.ok(wallet);
  state.exists = false;
  state.entries = [main];
  state.dropped = true;
  await assert.rejects(wallet.create(link, consent, did));
  assert.equal((await wallet.create(link, consent, did)).address, address);
  assert.equal(posts.length, 1);
});

test("creation refuses a missing primary and a returned address previously tied to another wallet", async () => {
  const { wallet, state, posts } = fixture();
  assert.ok(wallet);
  state.exists = false;
  state.entries = [];
  await assert.rejects(wallet.create(link, consent, did));
  assert.equal(posts.length, 0);
  state.entries = [main, { ...additional, id: "old-wallet", imported: true }];
  await assert.rejects(wallet.create(link, consent, did));
  assert.deepEqual(state.balances, []);
});
