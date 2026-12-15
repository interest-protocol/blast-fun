import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Pool } from "pg";

import { migrateDatabase } from "@blast/core/modules/database/migrations.ts";
import { createTelegramHandler } from "@blast/server/modules/social/telegram/bot.ts";
import { createTelegramStore } from "@blast/server/modules/social/telegram/store.ts";
import { privateBackendRelay } from "@blast/server/private/relay.ts";
import { parseRelayConfig } from "@blast/server/private/relay-config.ts";
import { privyTokenFixture } from "../../../packages/core/test/fixtures/lib/privy-adapter/token.ts";
import { syntheticWalletRecord } from "../../../packages/core/test/fixtures/lib/privy-adapter/fixtures.ts";
import { RUNTIME_TEST_ENVIRONMENT } from "../../../packages/server/test/fixtures/config/runtime-config.ts";
import { capacityFixture } from "./capacity-fixture.ts";
import { freePort, waitForHealth } from "./kit.ts";
import { partnerVerifierFixture, runtimeRoleFixture } from "./partner-verifier-fixture.ts";

const site = "https://frontend.test";
const clientId = "1234567890";
const botUsername = "TelegramFixtureBot";
const sender = 123456789;
const did = "did:privy:telegram-owner";
const otherDid = "did:privy:telegram-other";
const address = "0x" + "1".repeat(64);
const otherAddress = "0x" + "2".repeat(64);

test(
  "signed Privy relay → one-time private Telegram code → private bot balance → owner revocation",
  { timeout: 90000 },
  async (t) => {
    const database = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
    const redis = process.env.BLAST_TEST_REDIS_URL;
    assert.ok(database && redis, "Disposable PostgreSQL and Redis are required");
    for (const url of [database, redis]) {
      assert.equal(new URL(url).hostname, "127.0.0.1");
    }
    const admin = new Pool({ connectionString: database });
    t.after(() => admin.end());
    await migrateDatabase(admin);
    const ownerAccountId = randomUUID();
    await admin.query(
      "INSERT INTO social_accounts(account_id, privy_did, callsign) VALUES($1,$2,'test_owner'), ($3,$4,'test_other')",
      [ownerAccountId, did, randomUUID(), otherDid],
    );
    await admin.query(
      "INSERT INTO presale_embedded_wallets(privy_did,address) VALUES($1,$2),($3,$4)",
      [did, address, otherDid, otherAddress],
    );

    const privy = await privyTokenFixture();
    const cwd = await mkdtemp(join(tmpdir(), "blast-telegram-"));
    t.after(() => rm(cwd, { recursive: true, force: true }));

    // Stub only Privy's user and wallet reads. The real access-token verifier and wallet
    // ownership checks run inside the API, with every non-loopback fetch denied.
    const user = (id: string, address: string, walletId: string) => ({
      id,
      linked_accounts: [
        {
          type: "wallet",
          chain_type: "sui",
          connector_type: "embedded",
          wallet_client_type: "privy",
          imported: false,
          user_can_sign: true,
          id: walletId,
          address,
        },
      ],
    });
    const fixtures = {
      ["https://api.privy.io/v1/users/" + encodeURIComponent(did)]: user(
        did,
        address,
        "test-wallet",
      ),
      "https://api.privy.io/v1/wallets/test-wallet": syntheticWalletRecord("test-wallet", address),
      "https://api.privy.io/v1/wallets/other-wallet": syntheticWalletRecord(
        "other-wallet",
        otherAddress,
      ),
      ["https://api.privy.io/v1/users/" + encodeURIComponent(otherDid)]: user(
        otherDid,
        otherAddress,
        "other-wallet",
      ),
    };
    const preload = join(cwd, "provider-fixtures.mjs");
    await writeFile(
      preload,
      `
    const fixtures = ${JSON.stringify(fixtures)};
    const loopback = globalThis.fetch;
    globalThis.fetch = Object.assign((input, init) => {
      const request = new Request(input, init);
      if (request.method === "GET" && Object.hasOwn(fixtures, request.url)) {
        return Promise.resolve(Response.json(fixtures[request.url]));
      }
      return loopback(input, init);
    },loopback);
  `,
    );
    const env = {
      ...RUNTIME_TEST_ENVIRONMENT,
      NODE_ENV: "test",
      PATH: process.env.PATH,
      DATABASE_URL: await runtimeRoleFixture(database, t, "blast_web"),
      DATABASE_REPLICA_URL: await runtimeRoleFixture(database, t, "blast_replica"),
      PARTNER_VERIFIER_DATABASE_URL: await partnerVerifierFixture(database, t),
      BLAST_QUOTA_REDIS_URL: redis,
      BLAST_REDIS_NAMESPACE: "private-telegram:" + randomUUID(),
      BLAST_PARTNER_CAPACITY_CONFIG: capacityFixture(["private-fixture"]),
      BLAST_BACKEND_GATEWAY_SECRET: "synthetic-private-gateway-secret-01234567890123456789",
      BLAST_BACKEND_INGRESS_MODE: "direct",
      BLAST_BACKEND_LISTEN_HOST: "127.0.0.1",
      NEXT_PUBLIC_SITE_URL: site,
      PRIVY_JWT_VERIFICATION_KEY: privy.verificationKey,
      BLAST_DEPLOYMENT_TARGET: "preview",
      BLAST_DEPLOYMENT_BRANCH: "private-local-fixture",
      BLAST_TELEGRAM_OWNER_ACCOUNT_ID: ownerAccountId,
      BLAST_TELEGRAM_OWNER_DID: did,
      BLAST_TELEGRAM_BOT_USERNAME: botUsername,
      BLAST_TELEGRAM_CLIENT_ID: clientId,
    };
    const logs: string[] = [];

    async function start(enabled: boolean) {
      const port = await freePort();
      const child = spawn(
        process.execPath,
        [
          "--no-env-file",
          "--preload",
          new URL("./loopback-fetch-only.ts", import.meta.url).pathname,
          "--preload",
          preload,
          new URL("../src/main.ts", import.meta.url).pathname,
        ],
        {
          cwd,
          env: { ...env, PORT: String(port), BLAST_TELEGRAM_ENABLED: String(enabled) },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      for (const output of [child.stdout, child.stderr]) {
        output.on("data", (chunk) => logs.push(chunk.toString()));
      }
      t.after(async () => {
        if (child.exitCode !== null || child.signalCode !== null) {
          return;
        }
        const closed = once(child, "exit");
        child.kill("SIGTERM");
        const timeout = setTimeout(() => child.kill("SIGKILL"), 5000);
        await closed;
        clearTimeout(timeout);
      });
      const origin = await waitForHealth(child, "http://127.0.0.1:" + port, 40000);
      const relay = privateBackendRelay(
        parseRelayConfig({ ...env, BLAST_BACKEND_API_ORIGIN: origin }),
        { clientAddress: () => "192.0.2.1" },
      );
      return async (token: string, status: number, body?: object) => {
        const result = await relay(
          new Request(site + "/api/social/telegram", {
            method: body ? "POST" : "GET",
            headers: {
              origin: site,
              "content-type": "application/json",
              "sec-fetch-site": "same-origin",
              authorization: "Bearer " + token,
            },
            body: JSON.stringify(body),
          }),
        );
        const value = await result.json();
        assert.equal(
          result.status,
          status,
          JSON.stringify({ value, logs: logs.join("").slice(-1600) }),
        );
        assert.equal(result.headers.get("cache-control"), "private, no-store");
        return value;
      };
    }

    const accessToken = (subject: string) => privy.sign(subject, env.PRIVY_APP_ID);
    const owner = await accessToken(did);
    const other = await accessToken(otherDid);
    const disabled = await start(false);
    await disabled(owner, 404);
    await disabled(owner, 404, { action: "start", address });
    const api = await start(true);
    await api("invalid", 401);
    await api(await accessToken("did:privy:unregistered"), 409);
    const initial = { address, clientId, botUsername, grantId: null, linked: false };
    assert.deepEqual(await api(owner, 200), initial);
    await api(other, 404, { action: "start", address });
    const webPool = new Pool({ connectionString: env.DATABASE_URL });
    t.after(() => webPool.end());
    const store = createTelegramStore(webPool, clientId);
    const reads: string[] = [];
    const sends: { id: string; text: string }[] = [];
    const handle = createTelegramHandler({
      store,
      send: async (id, text) => {
        sends.push({ id, text });
      },
      balance: async (wallet) => {
        reads.push(wallet);
        return {
          total: "1250000000",
          coins: "1000000000",
          addressBalance: "250000000",
          checkpoint: "123",
          asOf: "2026-12-14T11:00:00Z",
        };
      },
    });
    const command = (update_id: number, text: string, id = sender) =>
      handle({
        update_id,
        message: {
          text,
          from: { id, is_bot: false },
          chat: { id, type: "private" },
          date: Math.floor(Date.now() / 1000),
        },
      });
    const codePattern = /Blast code: ([a-f0-9]{16})\b/;
    const requestCode = async (updateId: number) => {
      const { challenge } = await api(owner, 200, { action: "start", address });
      assert.equal(typeof challenge, "string");
      await command(updateId, "/start " + challenge);
      const reply = sends.at(-1);
      assert.equal(reply?.id, String(sender));
      const code = codePattern.exec(reply?.text ?? "")?.[1];
      assert.ok(code);
      return { action: "confirm", approved: true, challenge, code };
    };

    const pending = await requestCode(1);
    const cancel = { action: "cancel", challenge: pending.challenge };
    await api(other, 400, cancel);
    assert.deepEqual(await api(owner, 200, cancel), { ok: true });
    await api(owner, 400, cancel);
    await api(owner, 400, pending);

    const confirm = await requestCode(2);
    const { challenge, code } = confirm;
    await command(3, "/start " + challenge, sender + 1);
    await command(4, "/start " + challenge);
    assert.equal(sends.filter(({ text }) => codePattern.test(text)).length, 2);
    await command(5, "/balance");
    assert.deepEqual(reads, []);
    assert.deepEqual(await api(owner, 200), initial);
    await api(other, 404, confirm);
    await api(owner, 400, { ...confirm, approved: false });
    await api(owner, 400, { ...confirm, code: "fake" });
    const wrongCode = (code.startsWith("0") ? "1" : "0") + code.slice(1);
    await api(owner, 400, { ...confirm, code: wrongCode });
    assert.equal(await store.bySender(String(sender)), null);
    assert.deepEqual(await api(owner, 200, confirm), { ok: true });
    await api(owner, 400, confirm);
    assert.equal(await store.bySender(String(sender + 1)), null);
    const link = await store.bySender(String(sender));
    assert.ok(link);
    assert.deepEqual(await api(owner, 200), {
      ...initial,
      grantId: link.grantId,
      linked: true,
      telegramId: String(sender),
    });
    await api(other, 404);
    const revoke = { action: "disconnect", grantId: link.grantId };
    await api(other, 400, revoke);
    await command(6, "/balance");
    await command(6, "/balance");
    assert.deepEqual(reads, [address]);
    assert.equal(sends.at(-1)?.id, String(sender));
    assert.match(sends.at(-1)?.text ?? "", /1\.25 SUI/);
    assert.deepEqual(await api(owner, 200, revoke), { ok: true });
    assert.deepEqual(await api(owner, 200), initial);
    await command(7, "/start " + challenge);
    await command(8, "/balance");
    assert.equal(sends.filter(({ text }) => codePattern.test(text)).length, 2);
    assert.equal(await store.bySender(String(sender)), null);
    assert.deepEqual(reads, [address]);
    assert.equal(sends.filter(({ text }) => text.includes("1.25 SUI")).length, 1);
    assert.equal(
      (await admin.query("SELECT count(*)::int AS n FROM social_accounts")).rows[0].n,
      2,
    );
    for (const secret of [owner, other, pending.challenge, pending.code, challenge, code]) {
      assert.equal(logs.join("").includes(secret), false);
    }
  },
);
