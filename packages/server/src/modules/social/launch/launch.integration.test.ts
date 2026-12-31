import { recoverPrepayments, renewPayment, settlePrepayment } from "./prepayment.ts";
import { deploymentIdentity, sweepSupersededPlans } from "./superseded.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import test, { type TestContext } from "node:test";

import { defineBlastDeployment, deploymentFingerprint, launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { encodeCreatorClaimMessage, launchpadEventBcs, type LaunchState } from "@interest-protocol/blast-sdk/launchpad";
import { bcs } from "@mysten/sui/bcs";
import { SimulationError, TransactionError, type ClientWithCoreApi } from "@mysten/sui/client";
import { Ed25519Keypair, Ed25519PublicKey } from "@mysten/sui/keypairs/ed25519";
import { buildMemePackageBytecode } from "@interest-protocol/blast-sdk/launchpad/template";
import { Transaction } from "@mysten/sui/transactions";
import { normalizeStructTag, toBase58, toBase64, toHex } from "@mysten/sui/utils";
import { SUI_FEE_RESERVE_ATOMS } from "@blast/core/lib/sui/coin-types.ts";
import type { Pool } from "pg";

import { createPrivyTokenVerifier } from "@blast/core/lib/privy-adapter/token-verifier.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader, withTransaction, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { createQuotes, CREATE_QUOTE_TYPE, CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { CREATOR_CAPS_PATH, CREATOR_COMMITMENT_PATH, type CreatorCapsClaim, type CreatorCapsEligibility } from "@blast/core/modules/social/contracts/creator-claims.ts";
import { LAUNCH_CATALOG_QUOTES_CAPABILITY, launchDraftResponseSchema, LAUNCH_COIN_PUBLISHED_CAPABILITY, LAUNCH_DRAFT_GENERATION_CAPABILITY, LAUNCH_DRAFT_RECOVERY_CAPABILITY, LAUNCH_FEE_CAPABILITY, LAUNCH_PROGRESS_CAPABILITY, LAUNCH_RECIPIENT_CAPABILITY, LAUNCH_RECOVERY_CAPABILITY, type LaunchDraftList, type LaunchDraftResponse, type LaunchPublishPlan } from "@blast/core/modules/social/contracts/launch.ts";
import { blankLaunchDraft, LAUNCH_DEAD_ADDRESS, type LaunchDraft, type LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { createCreatorClaimRoutes } from "@blast/server/modules/social/creator-claims/route.ts";
import { creatorClaimSigner } from "@blast/server/modules/social/creator-claims/signer.ts";
import { creatorXLookup } from "@blast/server/modules/social/launch/creator-x.ts";
import { createSocialDataClient } from "@blast/server/modules/social/social-data/client.ts";
import { readPublishedLaunch, resolveSupersededPlan, type LandedPlan, type LandedPlanRead, type ReadPublishedLaunch, type SupersededVerdict } from "@blast/server/modules/social/launch/reconcile.ts";
import { creatorCommitmentOf } from "@blast/server/modules/social/creator-claims/commitment.ts";
import type { LaunchAssetRemover, LaunchAssetStore } from "@blast/server/modules/launch-assets/store.ts";
import { launchMemeTemplate, type MemeTemplate } from "@blast/server/modules/social/launch/meme-template.ts";
import { drainRetiredLaunchMedia } from "@blast/server/modules/social/launch/media.ts";
import { createSocialLaunchRoutes, type SocialLaunchRoutesDependencies } from "@blast/server/modules/social/launch/route.ts";
import { readLaunchDetails } from "@blast/server/modules/social/launch/details.ts";
import { publicationDraftId, readCreatorLinks, writeCreatorBanner } from "@blast/server/modules/social/creator-claims/links.ts";
import { abandonLaunchDraft, claimSupersededPlans, pruneSupersededPlans, recordLaunchPublished, recordSupersededPlan, saveLaunchPublication, saveWorkerHandoff, SUPERSEDED_DUE_SQL, type SupersededPlanRow } from "@blast/server/modules/social/launch/store.ts";
import { PostgresSponsorExecutions } from "@blast/server/modules/sponsor/executions.ts";
import { expireUnsubmittedCreation, PostgresSponsorReservations, sponsorClaimWindow } from "@blast/server/modules/sponsor/reservations.ts";
import { migrationManifest } from "../../../../../core/test/fixtures/modules/launch-migration/fixtures.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { uuid } from "../../../../../core/test/kit.ts";
import { sealTradeQuote, tradeQuoteKey } from "@blast/server/modules/social/trades/quote-token.ts";
import { balanceKey, replayRouter, TEST_BLAST_FEE } from "../../../../test/fixtures/modules/social/trades/fixtures.ts";
import { launchTradeChain, routedQuote } from "../../../../test/fixtures/modules/social/launch/routed-fixtures.ts";

/**
 * `/launch`'s draft routes over migration 0148 as the web runtime role
 * `blast_web`, with a real Privy token verifier and the Postgres rate
 * limiter. Publishing builds every step with the SDK's meme template and
 * a fixture deployment that includes both venues. No transactions are broadcast.
 */

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const skip = databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const APP_ID = "social-launch-app";
const NOW = Math.floor(Date.now() / 1_000);
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const verificationKey = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
const POOL_SETTINGS = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 8, statementTimeoutMs: 5_000 };
const DEPLOYMENT = defineBlastDeployment(migrationManifest());

const wallet = (tag: string) => `0x${tag.padStart(64, "0")}`;
const KAI = { id: uuid(0xc1), did: "did:privy:launch-kai", callsign: "launch_kai", wallet: wallet("c1") };
const MIRA = { id: uuid(0xc2), did: "did:privy:launch-mira", callsign: "launch_mira", wallet: wallet("c2") };
const COIN = `${wallet("abc")}::pip::PIP`;
const OBJECT = (tag: string) => wallet(tag);
const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const SEALED_TREASURY_CAP = { object_id: OBJECT("7b"), version: "12", digest: DIGEST };

/** The mainnet rules as read on 2026-10-29. */
const RULES: LaunchRules = {
  meme_decimals: [6, 9],
  quote_fee_bps: 100,
  meme_fee_bps: 50,
  protocol_meme_bps: 250,
  protocol_quote_bps: 150,
  creation_fee: "0",
  protocol_fee_share_bps: 6_500,
  pool_fee_meme_bps: 5_000,
  pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE],
  cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]] },
  bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};

/** The SDK's template, in the test's own thread. */
const TEMPLATE: MemeTemplate = {
  async bytecode(input) {
    return toBase64(await buildMemePackageBytecode({ ...input, sellBurnBps: BigInt(input.sellBurnBps), creatorRecipient: input.creatorRecipient }, { originalPackageId: input.launchpadOriginalPackageId, core: { originalPackageId: input.coreOriginalPackageId } }));
  },
};

function token(did: string): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "ES256", typ: "JWT" });
  const payload = encode({ aud: APP_ID, exp: NOW + 3_600, iat: NOW - 60, iss: "privy.io", sid: "s-1", sub: did });
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), { dsaEncoding: "ieee-p1363", key: keys.privateKey });
  return `${header}.${payload}.${signature.toString("base64url")}`;
}

const path = (id = "", tail = "", supportsRecipient = true) =>
  `${ORIGIN}/api/social/me/launches${id ? `/${id}` : ""}${tail}${supportsRecipient ? `?${LAUNCH_RECIPIENT_CAPABILITY}=1&${LAUNCH_DRAFT_GENERATION_CAPABILITY}=1` : ""}`;

function request(did: string, url: string, init: RequestInit & { json?: unknown; duplex?: "half" } = {}): Request {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${token(did)}`);
  if (init.json !== undefined) headers.set("content-type", "application/json");
  return new Request(url, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
}

async function ok<T>(response: Response, status = 200): Promise<T> {
  const body: unknown = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  return body as T;
}

async function refusal(response: Response, status: number, code: string): Promise<Record<string, unknown>> {
  const body = (await response.json()) as { error: Record<string, unknown> };
  assert.equal(response.status, status, JSON.stringify(body));
  assert.equal(body.error.code, code);
  return body.error;
}

type Routes = ReturnType<typeof createSocialLaunchRoutes>;
type Fixture = Readonly<{
  admin: Pool;
  /** The web runtime's own pool (`blast_web`), for store calls a route does not reach. */
  web: Pool;
  database: () => ReadableDatabase;
  kit: ReturnType<typeof createSocialRouteKit>;
  routes: (overrides?: Partial<SocialLaunchRoutesDependencies>) => Routes;
  logos: Map<string, Buffer>;
  png: Buffer;
}>;

async function withDatabase(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const { url } = database;
  const admin = createPool(url, { max: 4 });
  const web = createRuntimePool(urlAs(url, "blast_web"), POOL_SETTINGS, "social-launch-test");
  try {
    for (const account of [KAI, MIRA]) {
      await admin.query(
        `INSERT INTO social_accounts (account_id, privy_did, callsign, onboarding_shown_at, onboarded_at, privacy, sharing_since)
         VALUES ($1, $2, $3, now(), now(), 'public', now())`,
        [account.id, account.did, account.callsign],
      );
      await admin.query("INSERT INTO social_account_wallets (address, account_id, kind, verified_at) VALUES ($1, $2, 'external', now())", [account.wallet, account.id]);
    }
    const { default: sharp } = await import("sharp");
    const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 255, g: 181, b: 71 } } }).png().toBuffer();
    const accounts = new PostgresSocialAccounts(() => web);
    const kit = createSocialRouteKit({
      tradingVisible: () => true,
      expectedOrigin: ORIGIN,
      verifyAccessToken: createPrivyTokenVerifier({ appId: APP_ID, verificationKey }),
      limiter: new PostgresRateLimitEnforcer({ pool: web, subjectPepper: "social-launch-fixture-pepper-0123456789" }),
      accounts,
      primary: () => web,
    });
    const logos = new Map<string, Buffer>();
    const logoStore: LaunchAssetStore & LaunchAssetRemover = {
      async write(pathname, bytes) {
        logos.set(pathname, bytes);
        return { url: `https://blob.example/${pathname}` };
      },
      async remove(url) { logos.delete(new URL(url).pathname.slice(1)); },
    };
    const readDatabase = () => autocommitReader(web, "social", { label: "social.launch-test" });
    const routes = (overrides: Partial<SocialLaunchRoutesDependencies> = {}) => createSocialLaunchRoutes({
      kit,
      rules: async () => RULES,
      deployment: () => DEPLOYMENT,
      canPublish: async () => true,
      logoStore: () => logoStore,
      coverStore: () => null,
      template: TEMPLATE,
      wallets: async (accountId) => (await accounts.wallets(accountId)).map((row) => row.address),
      commitment: (context, accountId) => context.transaction((social) => creatorCommitmentOf(social, accountId), { label: "test.commitment" }),
      readPublishedLaunch: async () => null,
      resolveCreatorX: async () => null,
      canAssignCreatorX: async () => false,
      launchMemeType: async (launchId) => (launchId === OBJECT("1a") ? COIN : null),
      stepShown: async () => {},
      // The chain builder is real; this fixture retains balance intents without making RPC calls.
      preparePublication: async (transaction) => ({ transaction: await transaction.toJSON({ supportedIntents: ["CoinWithBalance"] }), digest: DIGEST }),
      publicationStatus: async () => "pending",
      publicationCoin: async () => ({ coin_type: COIN, sealed_treasury_cap: SEALED_TREASURY_CAP, ticket: { object_id: OBJECT("7c"), version: "12", digest: DIGEST }, currency: { object_id: OBJECT("cc"), version: "12", digest: DIGEST } }),
      findBlockedTerm: async (text) => (text.toLowerCase().includes("rugpull") ? "rugpull" : null),
      database: readDatabase,
      ...overrides,
    });
    await run({ admin, web, database: readDatabase, kit, routes, logos, png });
  } finally {
    await web.end();
    await admin.end();
    await database.drop();
  }
}

// Pinned to Cetus: these tests assert the Cetus adapter calls, whatever the default venue is.
const named = (change: Partial<LaunchDraft> = {}): LaunchDraft => ({ ...blankLaunchDraft(CREATE_SUI_QUOTE_TYPE), venue: "cetus", virtual_quote: 1_694, graduation_target: 4_800, name: "Pip", symbol: "PIP", description: "The smallest seed on Sui.", first_buy: 100, ...change });

/** Creates Kai's draft with a logo; answers its id and version. */
async function finishedDraft(routes: Routes, png: Buffer, id: string, draft = named(), query = ""): Promise<LaunchDraftResponse> {
  await ok<LaunchDraftResponse>(await routes.draft.PUT(request(KAI.did, path(id) + query, { method: "PUT", json: { version: 0, draft } }), testClient()), 201);
  return ok<LaunchDraftResponse>(await routes.logo.PUT(request(KAI.did, path(id, "/logo") + query, { method: "PUT", body: Uint8Array.from(png), headers: { "content-type": "image/png" } }), testClient()));
}

const commands = (plan: LaunchPublishPlan) => Transaction.from(plan.steps[0].transaction).getData();

/** Stands in for `@protobuf-ts`'s `RpcError`, of which the route reads only `code`. */
function rpcError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { name: "RpcError", code });
}

test("catalog quotes save and reopen on Bluefin at launch scale", { skip }, () =>
  withDatabase(async ({ routes: make, png }) => {
    const quotes = createQuotes().filter(({ symbol }) => ["LEAF", "CENT", "OLDIE", "SOLO"].includes(symbol));
    assert.equal(quotes.length, 4);
    const routes = make({ rules: async () => ({ ...RULES, quotes: [CREATE_SUI_QUOTE_TYPE, ...quotes.map((coin) => coin.quote_type)] }) });
    const query = `&${LAUNCH_CATALOG_QUOTES_CAPABILITY}=1`;
    const legacy = await finishedDraft(routes, png, uuid(0x500));
    assert.deepEqual(legacy.rules.quotes, [CREATE_SUI_QUOTE_TYPE]);
    for (const [index, quote] of quotes.entries()) {
      const id = uuid(0x501 + index);
      const target = quote.symbol === "CENT" ? 1_100_000_000_000 : 10_000_000;
      const draft = named({ quote_type: quote.quote_type, venue: "bluefin", virtual_quote: target / 4, graduation_target: target });
      const saved = launchDraftResponseSchema.parse(await finishedDraft(routes, png, id, draft, query));
      assert.deepEqual(saved.issues, [], quote.symbol);
      await refusal(await routes.draft.GET(request(KAI.did, path(id)), testClient()), 404, "not_found");
      await refusal(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version: saved.version, draft: named() } }), testClient()), 404, "not_found");
      const url = path(id) + query;
      const opened = launchDraftResponseSchema.parse(await ok(await routes.draft.GET(request(KAI.did, url), testClient())));
      assert.ok(opened.rules.quotes.includes(quote.quote_type));
      assert.deepEqual(opened.draft, draft);
    }
    const list = async (suffix: string) => (await ok<LaunchDraftList>(await routes.list.GET(request(KAI.did, path() + suffix), testClient()))).drafts;
    assert.deepEqual((await list("")).map((draft) => draft.draft_id), [legacy.draft_id]);
    assert.equal((await list(query)).length, 5);
  }));

test("drafts save, resume and answer their issues against the deployed rules", { skip }, () =>
  withDatabase(async ({ admin, routes: make, logos, png }) => {
    const routes = make();
    const id = uuid(0x101);
    const created = await ok<LaunchDraftResponse>(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version: 0, draft: blankLaunchDraft(CREATE_SUI_QUOTE_TYPE) } }), testClient()), 201);
    assert.equal(created.version, 1);
    assert.deepEqual(created.issues.map((issue) => issue.path), ["logo", "name", "symbol", "virtual_quote", "graduation_target"]);
    assert.deepEqual(created.rules, RULES);

    const saved = await ok<LaunchDraftResponse>(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version: 1, draft: named() } }), testClient()));
    assert.equal(saved.version, 2);
    // A stale version is a conflict carrying the stored draft; a retry of the same body is harmless.
    const conflict = await refusal(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version: 1, draft: named({ name: "Other" }) } }), testClient()), 409, "draft_conflict");
    assert.equal((conflict.draft as LaunchDraftResponse).draft.name, "Pip");
    await ok(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version: 1, draft: named() } }), testClient()));

    const logo = await ok<LaunchDraftResponse>(await routes.logo.PUT(request(KAI.did, path(id, "/logo"), { method: "PUT", body: Uint8Array.from(png), headers: { "content-type": "image/png" } }), testClient()));
    assert.match(logo.logo_url ?? "", /^https:\/\/blob\.example\/create-logos\//);
    assert.equal(logos.size, 1);
    assert.deepEqual(logo.issues, []);

    await admin.query("UPDATE social_launch_drafts SET body=body - 'pool_bps' WHERE draft_id=$1", [id]);
    const resumed = await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, path(id)), testClient()));
    assert.equal(resumed.draft.pool_bps, 1_556);
    assert.deepEqual(resumed.issues, []);

    const list = await ok<{ drafts: { draft_id: string }[] }>(await routes.list.GET(request(KAI.did, path()), testClient()));
    assert.deepEqual(list.drafts.map((draft) => draft.draft_id), [id]);
    // Another account reaches none of it.
    await refusal(await routes.draft.GET(request(MIRA.did, path(id)), testClient()), 404, "not_found");
    assert.deepEqual((await ok<{ drafts: unknown[] }>(await routes.list.GET(request(MIRA.did, path()), testClient()))).drafts, []);
  }));

async function coverForm(background: string): Promise<FormData> {
  const { default: sharp } = await import("sharp");
  const cover = await sharp({ create: { width: 384, height: 128, channels: 3, background } }).png().toBuffer();
  const form = new FormData();
  form.set("cover", new Blob([Uint8Array.from(cover)], { type: "image/png" }), "cover.png");
  return form;
}

test("draft reset saves detached images and Undo reattaches only that draft's images", { skip }, () =>
  withDatabase(async ({ admin, routes: make, logos, png }) => {
    const covers = new Set<string>();
    const routes = make({
      coverStore: () => ({
        async write(key) {
          const url = `https://blob.example/${key}`;
          covers.add(url);
          return { url };
        },
        async remove(url) { covers.delete(url); },
      }),
    });
    const id = uuid(0x10f);
    const logo = await finishedDraft(routes, png, id);
    const original = await ok<LaunchDraftResponse>(await routes.cover.POST(request(KAI.did, `${path(id, "/cover")}&version=${logo.version}`, {
      method: "POST", body: await coverForm("#ffa500"),
    }), testClient()));
    assert.ok(original.logo_url && original.cover);

    const save = (did: string, version: number, draft: LaunchDraft, showImages?: { logo: boolean; cover: boolean }, recovery?: { reset_receipt?: string; after_reset?: string }) =>
      routes.draft.PUT(request(did, path(id), {
        method: "PUT", json: { version, draft, ...(showImages ? { show_images: showImages, creation_stamp: original.creation_stamp } : {}), ...recovery },
      }), testClient());
    const blank = named({ name: "", symbol: "", description: "" });
    const hide = { logo: false, cover: false };
    const show = { logo: true, cover: true };
    const receipt = uuid(0x10f1);
    const reset = await ok<LaunchDraftResponse>(await save(KAI.did, original.version, blank, hide, { reset_receipt: receipt }));
    assert.equal(reset.version, original.version + 1);
    const reloaded = await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, path(id)), testClient()));
    assert.equal(reloaded.draft.name, "");
    assert.equal(reloaded.logo_url, null);
    assert.equal(reloaded.cover, null);
    assert.ok(reloaded.issues.some((issue) => issue.path === "logo"));
    assert.equal(logos.size, 1, "Undo still has the original logo file");
    assert.ok(covers.has(original.cover.url), "Undo still has the original cover file");
    assert.equal((await save(MIRA.did, reset.version, original.draft, { logo: true, cover: true })).status, 404);
    assert.equal((await save(KAI.did, original.version, blank, { logo: true, cover: true })).status, 409);
    assert.equal((await save(KAI.did, original.version, original.draft, show, { after_reset: uuid(0x10f2) })).status, 409);
    const recovered = await ok<LaunchDraftResponse>(await save(KAI.did, original.version, original.draft, show, { after_reset: receipt }));
    assert.equal(recovered.version, reset.version + 1);
    assert.deepEqual(recovered.draft, original.draft);
    assert.deepEqual([recovered.logo_url, recovered.cover], [original.logo_url, original.cover]);

    const secondReset = await ok<LaunchDraftResponse>(await save(KAI.did, recovered.version, blank, hide));
    const autosaved = await ok<LaunchDraftResponse>(await save(KAI.did, secondReset.version, { ...blank, virtual_quote: 2_000 }));
    assert.equal(autosaved.logo_url, null);
    assert.equal(autosaved.cover, null);
    const undone = await ok<LaunchDraftResponse>(await save(KAI.did, autosaved.version, original.draft, { logo: true, cover: true }));
    assert.deepEqual(undone.draft, original.draft);
    assert.equal(undone.logo_url, original.logo_url);
    assert.deepEqual(undone.cover, original.cover);

    const detached = await ok<LaunchDraftResponse>(await save(KAI.did, undone.version, blank, hide));
    const uploadLogo = (version: number, bytes: Buffer) => routes.logo.PUT(request(KAI.did, `${path(id, "/logo")}&version=${version}`, {
      method: "PUT", body: Uint8Array.from(bytes), headers: { "content-type": "image/png" },
    }), testClient());
    const reused = await ok<LaunchDraftResponse>(await uploadLogo(detached.version, png));
    assert.equal(reused.logo_url, original.logo_url, "reuploading the same detached image reuses its file");
    assert.equal(logos.size, 1);
    const detachedAgain = await ok<LaunchDraftResponse>(await save(KAI.did, reused.version, blank, hide));
    const { default: sharp } = await import("sharp");
    const newLogo = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#663399" } }).png().toBuffer();
    const replacedLogo = await ok<LaunchDraftResponse>(await uploadLogo(detachedAgain.version, newLogo));
    assert.notEqual(replacedLogo.logo_url, original.logo_url);
    assert.equal(logos.size, 1, "an obsolete draft-owned detached logo is removed");

    // The pre-reset backend's successful cover DELETE increments version
    // without touching the detached copy. A return to the new backend cannot revive it.
    await admin.query(`UPDATE social_launch_drafts SET cover_key = NULL, cover_url = NULL, cover_width = NULL, cover_height = NULL,
      cover_source_width = NULL, cover_source_height = NULL, version = version + 1 WHERE draft_id = $1`, [id]);
    const afterRollback = await ok<LaunchDraftResponse>(await save(KAI.did, replacedLogo.version + 1, blank));
    await refusal(await save(KAI.did, afterRollback.version, original.draft, show), 409, "draft_conflict");
    const notRevived = await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, path(id)), testClient()));
    assert.equal(notRevived.version, afterRollback.version);
    assert.deepEqual(notRevived.draft, blank);
    assert.equal(notRevived.logo_url, replacedLogo.logo_url);
    assert.equal(notRevived.cover, null);
    const replaced = await ok<LaunchDraftResponse>(await routes.cover.POST(request(KAI.did, `${path(id, "/cover")}&version=${notRevived.version}`, {
      method: "POST", body: await coverForm("#663399"),
    }), testClient()));
    assert.ok(replaced.cover);
    assert.notEqual(replaced.cover.url, original.cover.url);
    assert.equal(covers.has(original.cover.url), false, "replacing a detached cover retires its obsolete file");
    assert.ok(covers.has(replaced.cover.url));
  }));

test("motion logos keep both files through reuse and retire both when the loop changes", { skip }, () =>
  withDatabase(async ({ routes: make, logos, png }) => {
    const routes = make({});
    const id = uuid(0x10fc);
    const original = await finishedDraft(routes, png, id);
    const { default: sharp } = await import("sharp");
    const loop = (last: number) => sharp(Buffer.concat([Buffer.alloc(64 * 64 * 3), Buffer.alloc(64 * 64 * 3, last)]),
      { raw: { width: 64, height: 128, channels: 3, pageHeight: 64 } }).webp({ delay: [50, 90] }).toBuffer();
    const upload = async (version: number, image: Buffer) => ok<LaunchDraftResponse>(await routes.logo.PUT(
      request(KAI.did, `${path(id, "/logo")}&version=${version}`, {
        method: "PUT", body: Uint8Array.from(image), headers: { "content-type": "image/webp" },
      }), testClient()));
    const first = await upload(original.version, await loop(255));
    const key = new URL(first.logo_url!).pathname.slice(1);
    assert.ok(key.startsWith(`create-logos/${id}/`));
    assert.match(key, /[a-f0-9]{64}\.poster\.webp$/);
    const motion = key.replace(".poster.", ".motion.");
    assert.equal((await sharp(logos.get(motion), { animated: true }).metadata()).pages, 2);
    assert.equal(logos.size, 2);
    const same = await upload(first.version, await loop(255));
    assert.equal(same.logo_url, first.logo_url);
    const different = await upload(same.version, await loop(120));
    assert.notEqual(different.logo_url, first.logo_url);
    assert.equal(logos.has(key) || logos.has(motion), false);
    assert.equal(logos.size, 2);
  }));

test("replaced attached logos survive a cleanup outage in the retirement queue until Blob confirms deletion", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const assets = new Set<string>();
    let task: (() => Promise<unknown>) | undefined;
    let offline = true;
    const routes = make({
      reserveMediaCleanup: () => ({ attach: (next) => { task = next; }, release() {} }),
      logoStore: () => ({
        async write(key) {
          const url = `https://blob.example/${key}`;
          assets.add(url);
          return { url };
        },
        async remove(url) {
          if (offline) throw new Error("Blob is offline");
          assets.delete(url);
        },
      }),
    });
    const id = uuid(0x10fb);
    const original = await finishedDraft(routes, png, id);
    const upload = async (version: number, image: Buffer) => ok<LaunchDraftResponse>(await routes.logo.PUT(
      request(KAI.did, `${path(id, "/logo")}&version=${version}`, {
        method: "PUT", body: Uint8Array.from(image), headers: { "content-type": "image/png" },
      }), testClient()));
    const { default: sharp } = await import("sharp");
    const blue = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#663399" } }).png().toBuffer();
    const replacement = await upload(original.version, blue);
    assert.notEqual(replacement.logo_url, original.logo_url);
    const queue = () => admin.query("SELECT url FROM social_launch_retired_media WHERE draft_id = $1", [id]);
    assert.deepEqual((await queue()).rows, [{ url: original.logo_url }], "the update commits the queue before background work starts");
    assert.ok(task);
    await task();
    assert.equal(assets.size, 2);
    assert.deepEqual((await queue()).rows, [{ url: original.logo_url }], "a failed deletion retains a retryable record");
    offline = false;
    await admin.query("UPDATE social_launch_retired_media SET retry_after = '-infinity' WHERE draft_id = $1", [id]);
    const reused = await upload(replacement.version, blue);
    assert.equal(reused.logo_url, replacement.logo_url);
    await task();
    assert.deepEqual([...assets], [replacement.logo_url]);
    assert.deepEqual((await queue()).rows, []);
  }));

test("a publication written under rollback still retires detached files without touching published media", { skip }, () =>
  withDatabase(async ({ admin, routes: make, logos, png }) => {
    const covers = new Set<string>();
    const routes = make({
      coverStore: () => ({
        async write(key) {
          const url = `https://blob.example/${key}`;
          covers.add(url);
          return { url };
        },
        async remove(url) { covers.delete(url); },
      }),
    });
    const id = uuid(0x10fc);
    const draft = await finishedDraft(routes, png, id);
    const covered = await ok<LaunchDraftResponse>(await routes.cover.POST(request(KAI.did, `${path(id, "/cover")}&version=${draft.version}`, {
      method: "POST", body: await coverForm("#663399"),
    }), testClient()));
    await ok(await routes.draft.PUT(request(KAI.did, path(id), {
      method: "PUT", json: { version: covered.version, draft: draft.draft, creation_stamp: draft.creation_stamp, show_images: { logo: true, cover: false } },
    }), testClient()));
    const launchId = OBJECT("1a");
    await admin.query("UPDATE social_launch_drafts SET coin_type = $2, published_launch_id = $3, published_at = clock_timestamp() WHERE draft_id = $1",
      [id, COIN, launchId]);
    assert.equal(covers.size, 1);
    assert.deepEqual((await admin.query("SELECT url FROM social_launch_retired_media WHERE draft_id = $1", [id])).rows,
      [{ url: covered.cover!.url }]);
    const published = await ok<LaunchDraftResponse>(await routes.published.POST(request(KAI.did, path(id, "/published"), {
      method: "POST", json: { launch_id: launchId },
    }), testClient()));
    assert.equal(published.published_launch_id, launchId);
    assert.equal(published.logo_url, draft.logo_url);
    assert.equal(covers.size, 0);
    assert.equal(logos.size, 1);
    const down = await readFile(new URL("../../../../../core/src/modules/database/migrations/0178_launch_media_retirement.down.sql", import.meta.url), "utf8");
    const connection = await admin.connect();
    try {
      await connection.query("BEGIN");
      await connection.query(down);
      assert.equal((await connection.query("SELECT to_regclass('social_launch_retired_media') AS journal")).rows[0].journal, null);
    } finally {
      await connection.query("ROLLBACK");
      connection.release();
    }
  }));

test("the cleanup sweep protects attached, detached and published images even with untrusted journal rows", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const removed: string[] = [];
    const store = {
      async write(key: string) { return { url: `https://blob.example/${key}` }; },
      async remove(url: string) { removed.push(url); },
    };
    const routes = make({ logoStore: () => store, coverStore: () => store, reserveMediaCleanup: () => null });
    const id = uuid(0x10fe);
    const draft = await finishedDraft(routes, png, id);
    const covered = await ok<LaunchDraftResponse>(await routes.cover.POST(request(KAI.did, `${path(id, "/cover")}&version=${draft.version}`, {
      method: "POST", body: await coverForm("#663399"),
    }), testClient()));
    assert.ok(covered.cover && covered.logo_url);
    const { cover, logo_url: logo } = covered;
    const alias = logo.replace("blob.example", "other.example");
    const wrongPath = logo.replace("/create-logos/", "/ignored/../create-logos/");
    await admin.query(`INSERT INTO social_launch_retired_media (draft_id, kind, url)
      VALUES ($1,'cover',$2),($1,'logo',$3),($1,'logo',$4),($1,'logo',$5)`,
      [id, cover.url, logo, alias, wrongPath]);
    const sweep = () => drainRetiredLaunchMedia({
      transaction: (run, options) => withTransaction(admin, (tx) => run(tx.forModule("social"), tx), options),
    }, store, store);
    await sweep();
    assert.deepEqual(removed, []);
    assert.equal((await admin.query("SELECT count(*)::int AS count FROM social_launch_retired_media")).rows[0].count, 3,
      "only the malformed entry was dropped");

    await ok(await routes.draft.PUT(request(KAI.did, path(id), {
      method: "PUT", json: { version: covered.version, draft: draft.draft, creation_stamp: draft.creation_stamp, show_images: { logo: true, cover: false } },
    }), testClient()));
    await sweep();
    assert.deepEqual(removed, [], "the detached cover is still held for Undo");

    await admin.query(`UPDATE social_launch_drafts SET coin_type = $2, published_launch_id = $3,
      published_at = clock_timestamp() WHERE draft_id = $1`, [id, COIN, OBJECT("1a")]);
    await sweep();
    assert.deepEqual(removed, [cover.url], "the abandoned cover can retire without another API request");
    assert.deepEqual((await admin.query("SELECT url FROM social_launch_retired_media ORDER BY url")).rows.map((row) => row.url),
      [logo, alias].sort(), "the published logo remains protected even through a journal alias");
  }));

test("a stale autosave, Reset or Undo cannot change a replacement draft at the same version", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const routes = make();
    const id = uuid(0x10f5);
    const first = await finishedDraft(routes, png, id);
    const receipt = uuid(0x10f51);
    const hide = { logo: false, cover: false };
    const saveImages = (version: number, draft: LaunchDraft, show_images: typeof hide, receiptFields: Record<string, string> = {}) =>
      routes.draft.PUT(request(KAI.did, path(id), {
        method: "PUT", json: { version, draft, show_images, creation_stamp: first.creation_stamp, ...receiptFields },
      }), testClient());
    const blank = blankLaunchDraft(CREATE_SUI_QUOTE_TYPE);
    assert.ok(first.creation_stamp);
    await refusal(await routes.draft.PUT(request(KAI.did, path(id), {
      method: "PUT", json: { version: first.version, draft: blank, show_images: hide },
    }), testClient()), 400, "invalid_request");
    const reset = await ok<LaunchDraftResponse>(await saveImages(first.version, blank, hide, { reset_receipt: receipt }));
    assert.equal(reset.logo_url, null);
    const connection = await admin.connect();
    try {
      for (const [file, error] of [
        ["0178_launch_media_retirement.down.sql", /while retired media is pending or a draft holds launch-only covers or a detached logo/],
        ["0176_social_launch_reset_media.down.sql", /Restore or retire detached draft images/],
      ] as const) {
        const sql = await readFile(new URL(`../../../../../core/src/modules/database/migrations/${file}`, import.meta.url), "utf8");
        await connection.query("BEGIN");
        try {
          await assert.rejects(connection.query(sql), error);
        } finally {
          await connection.query("ROLLBACK");
        }
      }
    } finally {
      connection.release();
    }
    assert.equal((await routes.draft.DELETE(request(KAI.did, path(id), { method: "DELETE" }), testClient())).status, 204);
    const replacement = await finishedDraft(routes, png, id, named({ name: "Replacement" }));
    assert.equal(replacement.version, first.version);
    assert.notEqual(replacement.creation_stamp, first.creation_stamp);
    assert.notEqual(replacement.logo_url, first.logo_url);
    assert.equal((await ok<LaunchDraftResponse>(await routes.draft.GET(
      request(KAI.did, path(id, "", false)), testClient(),
    ))).creation_stamp, undefined, "older strict clients don't see the extra field");
    await refusal(await saveImages(first.version, blank, hide, { reset_receipt: receipt }), 409, "draft_conflict");
    for (const draft of [first.draft, replacement.draft]) {
      await refusal(await routes.draft.PUT(request(KAI.did, path(id), {
        method: "PUT", json: { version: first.version, draft, creation_stamp: first.creation_stamp },
      }), testClient()), 409, "draft_conflict");
    }
    const edit = { ...replacement.draft, tagline: "Keep me" };
    const saveEdit = () => routes.draft.PUT(request(KAI.did, path(id), {
      method: "PUT", json: { version: replacement.version, draft: edit, creation_stamp: replacement.creation_stamp },
    }), testClient());
    const advanced = await ok<LaunchDraftResponse>(await saveEdit());
    assert.equal(advanced.version, reset.version);
    assert.equal((await ok<LaunchDraftResponse>(await saveEdit())).version, advanced.version, "the right generation can confirm an earlier save");
    const show = { logo: true, cover: false };
    await refusal(await saveImages(reset.version, first.draft, show), 409, "draft_conflict");
    await refusal(await saveImages(first.version, first.draft, show, { after_reset: receipt }), 409, "draft_conflict");
    const saved = await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, path(id)), testClient()));
    assert.deepEqual(saved.draft, edit);
    assert.equal(saved.logo_url, replacement.logo_url);
    assert.equal(saved.version, advanced.version);
  }));

test("a reset receipt only authorizes its own version and never creates a row while restoring", { skip }, () =>
  withDatabase(async ({ admin, routes: make }) => {
    const routes = make();
    const id = uuid(0x10f6);
    const receipt = uuid(0x10f7);
    const blank = blankLaunchDraft(CREATE_SUI_QUOTE_TYPE);
    const save = (did: string, version: number, draft: LaunchDraft, recovery?: { reset_receipt?: string; after_reset?: string; creation_stamp?: string }) =>
      routes.draft.PUT(request(did, path(id), { method: "PUT", json: { version, draft, ...recovery } }), testClient());
    await refusal(await save(KAI.did, 0, named(), { after_reset: receipt }), 404, "not_found");
    await ok(await save(KAI.did, 0, blank, { reset_receipt: receipt }), 201);
    await refusal(await save(MIRA.did, 0, named(), { after_reset: receipt }), 404, "not_found");
    const restored = await ok<LaunchDraftResponse>(await save(KAI.did, 0, named(), { after_reset: receipt }));
    assert.equal(restored.version, 2);
    const reset = await ok<LaunchDraftResponse>(await save(KAI.did, restored.version, blank, { reset_receipt: receipt, creation_stamp: restored.creation_stamp }));
    // An older writer advances the draft without clearing the receipt.
    await admin.query("UPDATE social_launch_drafts SET version = version + 1 WHERE draft_id = $1", [id]);
    await refusal(await save(KAI.did, reset.version, named(), { after_reset: receipt, creation_stamp: restored.creation_stamp }), 409, "draft_conflict");
  }));

test("when a pre-reset writer left two references, new writers retire only exclusive draft media", { skip }, () =>
  withDatabase(async ({ admin, routes: make, logos, png }) => {
    const objects = new Set<string>();
    const routes = make({ coverStore: () => ({
      async write(key) {
        const url = `https://blob.example/${key}`;
        objects.add(url);
        return { url };
      },
      async remove(url) { objects.delete(url); },
    }) });
    const id = uuid(0x10f9);
    const draft = await finishedDraft(routes, png, id);
    const uploadCover = async (version: number, color: string) => ok<LaunchDraftResponse>(await routes.cover.POST(request(KAI.did, `${path(id, "/cover")}&version=${version}`, {
      method: "POST", body: await coverForm(color),
    }), testClient()));
    const hide = (version: number) => routes.draft.PUT(request(KAI.did, path(id), {
      method: "PUT", json: { version, draft: draft.draft, creation_stamp: draft.creation_stamp, show_images: { logo: false, cover: false } },
    }), testClient()).then((response) => ok<LaunchDraftResponse>(response));
    const first = await uploadCover(draft.version, "#ff9900");
    const detached = await hide(first.version);
    const legacyLogo = `https://blob.example/create-logos/${"e".repeat(64)}.webp`;
    const legacyCover = async (character: string, logo: string | null) => {
      const key = `draft-covers/${id}/${character.repeat(64)}.webp`;
      const url = `https://blob.example/${key}`;
      objects.add(url);
      await admin.query(`UPDATE social_launch_drafts SET logo_url = $2, cover_key = $3, cover_url = $4, cover_width = 1536,
        cover_height = 512, version = version + 1 WHERE draft_id = $1`, [id, logo, key, url]);
      return url;
    };
    const second = await legacyCover("a", legacyLogo);
    const detachedAgain = await hide(detached.version + 1);
    assert.deepEqual([...objects], [second], "Reset retires the superseded detached cover, not the legacy writer's new cover");
    assert.equal(logos.size, 0, "Reset retires the superseded draft-owned logo");
    const third = await legacyCover("b", legacyLogo);
    const replaced = await uploadCover(detachedAgain.version + 1, "#663399");
    assert.deepEqual([...objects], [second, third, replaced.cover!.url], "legacy covers use the same namespace as Create and are never queued");
  }));

test("deleting an older Launch draft cannot queue a deterministic cover that Create can reuse", { skip }, () =>
  withDatabase(async ({ admin, routes: make }) => {
    let task: (() => Promise<unknown>) | undefined;
    const removed: string[] = [];
    const routes = make({
      reserveMediaCleanup: () => ({ attach: (next) => { task = next; }, release() {} }),
      coverStore: () => ({
        async write() { throw new Error("this fixture reuses a stored deterministic cover"); },
        async remove(url) { removed.push(url); },
      }),
    });
    const id = uuid(0x10fd);
    await ok(await routes.draft.PUT(request(KAI.did, path(id), {
      method: "PUT", json: { version: 0, draft: named() },
    }), testClient()), 201);
    const key = `draft-covers/${id}/${"a".repeat(64)}.webp`;
    const url = `https://blob.example/${key}`;
    await admin.query("UPDATE social_launch_drafts SET cover_key = $2, cover_url = $3, cover_width = 1536, cover_height = 512 WHERE draft_id = $1", [id, key, url]);
    assert.equal((await routes.draft.DELETE(request(KAI.did, path(id), { method: "DELETE" }), testClient())).status, 204);
    await admin.query(`INSERT INTO social_presale_drafts (draft_id, account_id, version, body, cover_key, cover_url, cover_width, cover_height)
      VALUES ($1, $2, 1, '{}'::jsonb, $3, $4, 1536, 512)`, [id, KAI.id, key, url]);
    assert.ok(task);
    await task();
    assert.deepEqual(removed, []);
    assert.equal((await admin.query("SELECT cover_url FROM social_presale_drafts WHERE draft_id = $1", [id])).rows[0]?.cover_url, url);
  }));

for (const media of ["cover", "logo"] as const) {
  test(`a delayed ${media} upload is rejected and remains retryable through a Blob outage`, { skip }, () =>
    withDatabase(async ({ admin, routes: make, png }) => {
      const storageStarted = Promise.withResolvers<void>();
      const finishStorage = Promise.withResolvers<void>();
      const coverObjects = new Set<string>();
      const logoObjects = new Set<string>();
      let deferStorage = false;
      let cleanupOffline = false;
      const write = async (key: string) => {
        if (deferStorage) {
          storageStarted.resolve();
          await finishStorage.promise;
        }
        return { url: `https://blob.example/${key}` };
      };
      const routes = make({
        coverStore: () => ({
          async write(key) {
            const result = await write(key);
            coverObjects.add(result.url);
            return result;
          },
          async remove(url) {
            if (cleanupOffline) throw new Error("Blob is offline");
            coverObjects.delete(url);
          },
        }),
        logoStore: () => ({
          async write(key) {
            const result = await write(key);
            logoObjects.add(result.url);
            return result;
          },
          async remove(url) {
            if (cleanupOffline) throw new Error("Blob is offline");
            logoObjects.delete(url);
          },
        }),
      });
      const id = uuid(0x10a);
      const created = await ok<LaunchDraftResponse>(await routes.draft.PUT(
        request(KAI.did, path(id), { method: "PUT", json: { version: 0, draft: named() } }), testClient(),
      ), 201);

      const coverPath = path(id, "/cover");
      const uploadCover = async (version: number, background: string) => routes.cover.POST(
        request(KAI.did, `${coverPath}&version=${version}`, { method: "POST", body: await coverForm(background) }), testClient(),
      );
      const removeCover = (version: number) => routes.cover.DELETE(
        request(KAI.did, `${coverPath}&version=${version}`, { method: "DELETE" }), testClient(),
      );
      const original = await ok<LaunchDraftResponse>(await uploadCover(created.version, "#ffa500"));
      assert.ok(original.cover);

      let retainedLogoUrl: string | null = null;
      if (media === "logo") {
        const secondDraft = await finishedDraft(routes, png, uuid(0x10c));
        retainedLogoUrl = secondDraft.logo_url;
        assert.ok(retainedLogoUrl);
      }
      deferStorage = true;
      // The cover case sends an explicit version. The legacy logo client relies on the server's initial read.
      const upload = media === "cover"
        ? uploadCover(original.version, "#05a7ff")
        : routes.logo.PUT(request(KAI.did, path(id, "/logo"), { method: "PUT", body: Uint8Array.from(png), headers: { "content-type": "image/png" } }), testClient());

      try {
        await Promise.race([
          storageStarted.promise,
          upload.then((response) => assert.fail(`Upload finished before storage with status ${response.status}`)),
        ]);
        const reopened = await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, path(id)), testClient()));
        assert.deepEqual(reopened.cover, original.cover);
        const removed = await ok<LaunchDraftResponse>(await removeCover(reopened.version));
        assert.equal(removed.version, original.version + 1);
        assert.equal(removed.cover, null);
      } finally {
        cleanupOffline = true;
        finishStorage.resolve();
        await upload;
      }
      const expired = await refusal(await upload, 409, "draft_conflict");
      assert.equal((expired.draft as LaunchDraftResponse).version, original.version + 1);
      const staleRemoval = await refusal(await removeCover(original.version), 409, "draft_conflict");
      assert.equal((staleRemoval.draft as LaunchDraftResponse).version, original.version + 1);
      const saved = await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, path(id)), testClient()));
      assert.equal(saved.version, original.version + 1);
      assert.equal(saved.cover, null);
      assert.equal(saved.logo_url, null);
      const queued = await admin.query("SELECT kind, url FROM social_launch_retired_media WHERE draft_id = $1", [id]);
      assert.equal(queued.rowCount, 1, "the only remaining object is the refused upload");
      assert.equal(queued.rows[0]?.kind, media);
      assert.ok((media === "cover" ? coverObjects : logoObjects).has(queued.rows[0]?.url));
      cleanupOffline = false;
      await admin.query("UPDATE social_launch_retired_media SET retry_after = '-infinity' WHERE draft_id = $1", [id]);
      await ok(await removeCover(saved.version));
      assert.equal(coverObjects.size, 0);
      assert.deepEqual([...logoObjects], retainedLogoUrl ? [retainedLogoUrl] : [], "a retry removes only the refused upload");
    }));
}

test("delayed cleanup cannot delete a re-upload of the same cover", { skip }, () =>
  withDatabase(async ({ routes: make }) => {
    const removing = Promise.withResolvers<void>();
    const finishRemoval = Promise.withResolvers<void>();
    const objects = new Set<string>();
    let cleanupCalls = 0;
    let delayCleanup = false;
    const routes = make({ coverStore: () => ({
      async write(key) {
        const url = `https://blob.example/${key}`;
        objects.add(url);
        return { url };
      },
      async remove(url) {
        cleanupCalls++;
        if (delayCleanup) {
          removing.resolve();
          await finishRemoval.promise;
        }
        objects.delete(url);
      },
    }) });
    const id = uuid(0x10b);
    const created = await ok<LaunchDraftResponse>(await routes.draft.PUT(
      request(KAI.did, path(id), { method: "PUT", json: { version: 0, draft: named() } }), testClient(),
    ), 201);
    const coverPath = path(id, "/cover");
    const upload = async (version: number) => ok<LaunchDraftResponse>(await routes.cover.POST(
      request(KAI.did, `${coverPath}&version=${version}`, { method: "POST", body: await coverForm("#ffa500") }), testClient(),
    ));
    const original = await upload(created.version);
    assert.ok(original.cover);
    const sameImage = await upload(original.version);
    assert.deepEqual(sameImage.cover, original.cover, "no second key when these pixels are still attached");
    assert.equal(sameImage.version, original.version + 1);
    assert.deepEqual([...objects], [original.cover.url]);
    assert.equal(cleanupCalls, 0);
    delayCleanup = true;
    const removal = routes.cover.DELETE(
      request(KAI.did, `${coverPath}&version=${sameImage.version}`, { method: "DELETE" }), testClient(),
    );
    let replacement: LaunchDraftResponse;
    try {
      await Promise.race([
        removing.promise,
        removal.then((response) => assert.fail(`Removal finished before storage cleanup with status ${response.status}`)),
      ]);
      const reopened = await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, path(id)), testClient()));
      assert.equal(reopened.cover, null);
      replacement = await upload(reopened.version);
      assert.ok(replacement.cover);
    } finally {
      finishRemoval.resolve();
      await removal;
    }
    await ok<LaunchDraftResponse>(await removal);
    const saved = await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, path(id)), testClient()));
    assert.deepEqual(saved.cover, replacement.cover);
    assert.notEqual(saved.cover?.url, original.cover.url);
    assert.deepEqual([...objects], [saved.cover?.url]);
  }));

for (const [media, source] of [["logo", "reuse"], ["logo", "upload"], ["cover", "reuse"], ["cover", "upload"]] as const) {
  test(`delayed ${media} ${source} cannot change a recreated draft at the same version`, { skip }, () =>
    withDatabase(async ({ routes: make, png }) => {
      const objects = new Set<string>();
      const store: LaunchAssetStore & LaunchAssetRemover = {
        async write(key) {
          const url = `https://blob.example/${key}`;
          objects.add(url);
          return { url };
        },
        async remove(url) { objects.delete(url); },
      };
      const routes = make({ logoStore: () => store, coverStore: () => store });
      const id = uuid(0x10b1);
      const draftPath = path(id);
      const submit = (version: number, draft = named()) => routes.draft.PUT(
        request(KAI.did, draftPath, { method: "PUT", json: { version, draft } }), testClient(),
      );
      const buildBody = async (color?: string) => {
        if (media === "cover") return new Response(await coverForm(color ?? "#ffa500"));
        const { default: sharp } = await import("sharp");
        const bytes = color
          ? await sharp({ create: { width: 64, height: 64, channels: 3, background: color } }).png().toBuffer()
          : png;
        return new Response(Uint8Array.from(bytes), { headers: { "content-type": "image/png" } });
      };
      const send = (version: number, body: Response, stream = body.body) => {
        const method = media === "logo" ? "PUT" : "POST";
        const upload = request(KAI.did, `${path(id, `/${media}`)}&version=${version}`, {
          method, headers: body.headers, body: stream, duplex: "half",
        });
        return media === "logo" ? routes.logo.PUT(upload, testClient()) : routes.cover.POST(upload, testClient());
      };
      const urlOf = (draft: LaunchDraftResponse) => media === "logo" ? draft.logo_url : draft.cover?.url ?? null;

      const created = await ok<LaunchDraftResponse>(await submit(0), 201);
      const original = await ok<LaunchDraftResponse>(await send(created.version, await buildBody()));
      const reused = await ok<LaunchDraftResponse>(await send(original.version, await buildBody()));
      const url = urlOf(original);
      assert.ok(url);
      assert.equal(urlOf(reused), url, "the current row can reuse the same file");
      assert.deepEqual([...objects], [url]);

      const paused = Promise.withResolvers<void>();
      const resume = Promise.withResolvers<void>();
      const body = await buildBody(source === "upload" ? "#663399" : undefined);
      const bytes = new Uint8Array(await body.arrayBuffer());
      const delayed = send(reused.version, body, new ReadableStream({
        async pull(controller) {
          paused.resolve();
          await resume.promise;
          controller.enqueue(bytes);
          controller.close();
        },
      }, { highWaterMark: 0 }));
      let replacementUrl: string | null;
      try {
        await Promise.race([
          paused.promise,
          delayed.then((response) => assert.fail(`Upload did not pause before status ${response.status}`)),
        ]);
        assert.equal((await routes.draft.DELETE(request(KAI.did, draftPath, { method: "DELETE" }), testClient())).status, 204);
        assert.equal(objects.size, 0);
        const replacement = await ok<LaunchDraftResponse>(await submit(0, named({ name: "Recreated" })), 201);
        const withImage = await ok<LaunchDraftResponse>(await send(replacement.version, await buildBody("#224488")));
        replacementUrl = urlOf(withImage);
        assert.ok(replacementUrl);
        const recreated = await ok<LaunchDraftResponse>(await submit(withImage.version, named({ name: "Recreated", tagline: "Different draft" })));
        assert.equal(recreated.version, reused.version);
      } finally {
        resume.resolve();
        await delayed;
      }
      await refusal(await delayed, 409, "draft_conflict");
      const saved = await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, draftPath), testClient()));
      assert.equal(saved.version, reused.version);
      assert.equal(urlOf(saved), replacementUrl);
      assert.deepEqual([...objects], [replacementUrl]);
    }));
}

test("an unknown key or an out-of-bound value is refused before anything is stored", { skip }, () =>
  withDatabase(async ({ routes: make }) => {
    const routes = make();
    const id = uuid(0x102);
    const bad = await refusal(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version: 0, draft: { ...named(), sell_burn_bps: 9_000 } } }), testClient()), 400, "invalid_request");
    assert.equal(bad.field, "sell_burn_bps");
    await refusal(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version: 0, draft: { ...named(), opening_round: 1 } } }), testClient()), 400, "invalid_request");
    await refusal(await routes.draft.GET(request(KAI.did, path(id)), testClient()), 404, "not_found");
  }));

test("the older launch client can resume a compatible draft without seeing or changing the newer recipient", { skip }, () =>
  withDatabase(async ({ routes: make }) => {
    const routes = make();
    const legacy = uuid(0x111);
    const current = uuid(0x112);
    for (const [id, draft] of [[legacy, named()], [current, named({ creator_fee_recipient: MIRA.wallet })]] as const) {
      await ok(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version: 0, draft } }), testClient()), 201);
    }
    const list = async (supportsRecipient: boolean) =>
      (await ok<{ drafts: { draft_id: string }[] }>(await routes.list.GET(request(KAI.did, path("", "", supportsRecipient)), testClient()))).drafts.map((draft) => draft.draft_id);
    assert.deepEqual(await list(true), [current, legacy]);
    assert.deepEqual(await list(false), [legacy]);
    await refusal(await routes.draft.GET(request(KAI.did, path(current, "", false)), testClient()), 404, "not_found");
    await refusal(await routes.draft.PUT(request(KAI.did, path(current, "", false), { method: "PUT", json: { version: 1, draft: named() } }), testClient()), 404, "not_found");
    await refusal(await routes.publish.POST(request(KAI.did, path(current, "/publish", false), {
      method: "POST", json: { version: 1, step: "publish_coin", creator: KAI.wallet },
    }), testClient()), 404, "not_found");
    assert.equal((await routes.draft.DELETE(request(KAI.did, path(current, "", false), { method: "DELETE" }), testClient())).status, 204);
    const retained = await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, path(current)), testClient()));
    assert.equal(retained.draft.creator_fee_recipient, MIRA.wallet);
    assert.equal(retained.version, 1);
  }));

test("wallet fee recipients are pinned in the coin package without changing the publisher", { skip }, () =>
  withDatabase(async ({ routes: make, png }) => {
    const routes = make({
      async commitment() { assert.fail("A wallet assignment needs no account commitment"); },
      async resolveCreatorX() { assert.fail("A wallet assignment needs no X lookup"); },
      template: {
        async bytecode(input) {
          const selected = await launchMemeTemplate.bytecode(input);
          const { creatorRecipient } = input;
          assert.equal(creatorRecipient.kind, "address");
          assert.equal(selected, await TEMPLATE.bytecode(input));
          return selected;
        },
      },
    });
    for (const [index, input, address] of [
      [0x109, "", KAI.wallet],
      [0x110, MIRA.wallet.toUpperCase(), MIRA.wallet],
    ] as const) {
      const id = uuid(index);
      const draft = await finishedDraft(routes, png, id, named({ creator_fee_recipient: input }));
      const publish = () => routes.publish.POST(request(KAI.did, path(id, "/publish"), {
        method: "POST", json: { version: draft.version, step: "publish_coin", creator: KAI.wallet },
      }), testClient());
      const plan = await ok<LaunchPublishPlan>(await publish());
      assert.ok(plan.core_original_package_id);
      const transaction = commands(plan);
      assert.equal(transaction.sender, KAI.wallet);
      const expected = await TEMPLATE.bytecode({
        decimals: draft.draft.decimals,
        symbol: draft.draft.symbol,
        name: draft.draft.name,
        description: draft.draft.description,
        iconUrl: draft.logo_url!,
        burnable: draft.draft.burnable,
        sellBurnBps: String(draft.draft.sell_burn_bps),
        launchpadOriginalPackageId: plan.launchpad_original_package_id,
        coreOriginalPackageId: plan.core_original_package_id,
        creatorRecipient: { kind: "address", address },
      });
      assert.deepEqual(transaction.commands[0]?.Publish?.modules, [expected]);
      assert.deepEqual(await ok(await publish()), plan);
    }
  }));

test("another device can find what a draft already signed, only when it asks and until the launch is recorded", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const routes = make({});
    const id = uuid(0x146);
    const draft = await finishedDraft(routes, png, id);
    const progress = async (asks = true) => (await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, `${path(id)}${asks ? `&${LAUNCH_PROGRESS_CAPABILITY}=1` : ""}`), testClient()))).launch_progress;
    assert.equal(await progress(), undefined, "nothing prepared yet");
    const plan = await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
      version: draft.version, step: "publish_coin", creator: KAI.wallet,
    } }), testClient()));
    assert.equal(await progress(false), undefined);
    assert.deepEqual(await progress(), {
      creator: KAI.wallet,
      publish_coin: { digest: DIGEST, package: plan.launchpad_original_package_id, corePackage: plan.core_original_package_id },
    });
    await admin.query("UPDATE social_launch_drafts SET coin_type = $2, published_launch_id = $3, published_at = now() WHERE draft_id = $1", [id, COIN, OBJECT("9a")]);
    assert.equal(await progress(), undefined);
  }));

test("reset cannot abandon a draft whose coin is already on chain", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    let status: "pending" | "failed" | "confirmed" = "confirmed";
    const routes = make({ publicationStatus: async () => status });
    const id = uuid(0x142);
    const draft = await finishedDraft(routes, png, id);
    await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
      version: draft.version, step: "publish_coin", creator: KAI.wallet,
    } }), testClient()));
    const abandon = () => routes.draft.PUT(request(KAI.did, path(id), {
      method: "PUT", json: { abandon: true, creation_stamp: draft.creation_stamp },
    }), testClient());
    // Only a client that asks for `coin_published` gets it: an older strict schema rejects unknown fields.
    const read = async (asks: boolean) => (await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, `${path(id)}${asks ? `&${LAUNCH_COIN_PUBLISHED_CAPABILITY}=1` : ""}`), testClient()))).coin_published;
    const abandoned = async () => (await admin.query("SELECT abandoned_at FROM social_launch_drafts WHERE draft_id = $1", [id])).rows[0].abandoned_at;

    // The node confirmed the coin before the client recorded it: the page that finishes the launch stays.
    await refusal(await abandon(), 409, "draft_published");
    assert.equal(await abandoned(), null);
    assert.equal(await read(true), undefined, "nothing recorded yet, so the read makes no chain call");

    // Once the coin is recorded, the read says so and the refusal holds even while the node says pending.
    await admin.query("UPDATE social_launch_drafts SET coin_type = $2 WHERE draft_id = $1", [id, COIN]);
    status = "pending";
    assert.equal(await read(true), true);
    assert.equal(await read(false), undefined);
    await refusal(await abandon(), 409, "draft_published");
    await refusal(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { abandon: true } }), testClient()), 409, "draft_published");
    // A versioned abandon is refused the same way, at the current version or a stale one: the coin comes first.
    for (const version of [draft.version, draft.version + 1]) {
      await refusal(await routes.draft.PUT(request(KAI.did, path(id), {
        method: "PUT", json: { abandon: true, creation_stamp: draft.creation_stamp, version },
      }), testClient()), 409, "draft_published");
    }

    // The database guard alone, as a request that raced the check would meet it: both statements keep the row.
    for (const stamp of [draft.creation_stamp, undefined]) {
      for (const version of [undefined, draft.version]) {
        assert.equal(await withTransaction(admin, (tx) => abandonLaunchDraft(tx.forModule("social"), KAI.id, id, stamp, { recipient: true, hiddenQuotes: [] }, version)), false);
      }
    }
    assert.equal(await abandoned(), null);
  }));

test("reset still abandons a launch whose first wallet step never landed, and revokes a sponsored one first", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const revokes: (boolean | undefined)[] = [];
    let status: "pending" | "failed" | "confirmed" = "pending";
    const routes = make({
      publicationStatus: async (_plan, _creator, _account, revoke) => {
        revokes.push(revoke);
        return status;
      },
      async sponsorCreation({ sender }) {
        const cosigned = new Transaction();
        cosigned.setSender(sender);
        cosigned.setGasOwner(MIRA.wallet);
        cosigned.setGasPrice(1_000);
        cosigned.setGasBudget(1_000_000n);
        cosigned.setGasPayment([{ objectId: OBJECT("f1"), version: "7", digest: DIGEST }]);
        return { reservation_id: uuid(0x7e), transaction_bytes: toBase64(await cosigned.build()) };
      },
    });
    const prepared = async (id: string, fee: "wallet" | "sponsored") => {
      const draft = await finishedDraft(routes, png, id);
      await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
        version: draft.version, step: "publish_coin", creator: KAI.wallet, fee,
      } }), testClient()));
      return () => routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { abandon: true, creation_stamp: draft.creation_stamp } }), testClient());
    };
    const abandoned = async (id: string) => (await admin.query("SELECT abandoned_at FROM social_launch_drafts WHERE draft_id = $1", [id])).rows[0].abandoned_at;

    // A wallet step cannot be revoked; refusing it would strand every creator who never signed.
    const wallet = uuid(0x143);
    await ok(await (await prepared(wallet, "wallet"))());
    assert.notEqual(await abandoned(wallet), null);
    assert.deepEqual(revokes, [false]);

    // A sponsored step is revoked first; one still pending after that is on its way, so the launch stays.
    const sponsored = uuid(0x144);
    const abandonSponsored = await prepared(sponsored, "sponsored");
    await refusal(await abandonSponsored(), 409, "draft_published");
    assert.equal(await abandoned(sponsored), null);
    assert.deepEqual(revokes, [false, true]);
    status = "failed";
    await ok(await abandonSponsored());
    assert.notEqual(await abandoned(sponsored), null);
  }));

test("abandon with the version a tab saw keeps a draft saved since; an older client without one still abandons", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const routes = make();
    const abandon = (id: string, json: Record<string, unknown>) => routes.draft.PUT(request(KAI.did, path(id), {
      method: "PUT", json: { abandon: true, ...json },
    }), testClient());
    const rename = async (seen: LaunchDraftResponse, name: string) => ok<LaunchDraftResponse>(await routes.draft.PUT(request(KAI.did, path(seen.draft_id), {
      method: "PUT", json: { version: seen.version, draft: { ...seen.draft, name } },
    }), testClient()));
    const abandoned = async (id: string) => (await admin.query("SELECT abandoned_at FROM social_launch_drafts WHERE draft_id = $1", [id])).rows[0].abandoned_at;

    // Another tab saved since this one last saw the draft: the newer work stays and comes back with its version.
    const id = uuid(0x145);
    const seen = await finishedDraft(routes, png, id);
    const newer = await rename(seen, "Pip Revised");
    assert.equal(newer.version, seen.version + 1);
    for (const json of [{ creation_stamp: seen.creation_stamp, version: seen.version }, { version: seen.version }]) {
      const error = await refusal(await abandon(id, json), 409, "draft_conflict");
      const kept = error.draft as LaunchDraftResponse;
      assert.equal(kept.version, newer.version);
      assert.equal(kept.draft.name, "Pip Revised");
      assert.equal(await abandoned(id), null, JSON.stringify(json));
    }

    // The version this tab saw is still the current one: abandoned, and a retry still answers abandoned.
    const current = { creation_stamp: newer.creation_stamp, version: newer.version };
    assert.deepEqual(await ok(await abandon(id, current)), { abandoned: true });
    assert.notEqual(await abandoned(id), null);
    assert.deepEqual(await ok(await abandon(id, current)), { abandoned: true });
    await refusal(await routes.draft.GET(request(KAI.did, path(id)), testClient()), 404, "not_found");

    // An older client sends no version: whatever version is current is abandoned, as before.
    const legacy = uuid(0x146);
    const old = await finishedDraft(routes, png, legacy);
    await rename(old, "Pip From Another Tab");
    assert.deepEqual(await ok(await abandon(legacy, { creation_stamp: old.creation_stamp })), { abandoned: true });
    assert.notEqual(await abandoned(legacy), null);

    // A version that cannot be a stored draft's is refused before any write.
    const shapes = uuid(0x147);
    const shaped = await finishedDraft(routes, png, shapes);
    for (const version of [0, -1, 1.5, "2", null, 2_147_483_648]) {
      await refusal(await abandon(shapes, { creation_stamp: shaped.creation_stamp, version }), 400, "invalid_request");
    }
    await refusal(await abandon(shapes, { creation_stamp: shaped.creation_stamp, version: shaped.version, draft: shaped.draft }), 400, "invalid_request");
    assert.equal(await abandoned(shapes), null);
  }));

test("a failed first wallet step can return a reloaded bonding draft to editing", { skip }, () =>
  withDatabase(async ({ routes: make, png }) => {
    let status: "pending" | "failed" | "confirmed" = "pending";
    const routes = make({ publicationStatus: async () => status });
    const id = uuid(0x109);
    const draft = await finishedDraft(routes, png, id, named({ creator_fee_recipient: MIRA.wallet }));
    const publish = () => routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
      version: draft.version, step: "publish_coin", creator: KAI.wallet,
    } }), testClient());
    await ok<LaunchPublishPlan>(await publish());
    const legacy = await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, path(id)), testClient()));
    assert.equal(legacy.can_request_edit, undefined);
    const recover = `${path(id)}&${LAUNCH_DRAFT_RECOVERY_CAPABILITY}=1`;
    const reloaded = await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, recover), testClient()));
    assert.equal(reloaded.publishing, true);
    assert.equal(reloaded.can_request_edit, true);
    const edit = (did = KAI.did, creation_stamp = reloaded.creation_stamp) => routes.draft.PUT(request(did, recover, { method: "PUT", json: {
      version: reloaded.version, edit_after_failure: true, creation_stamp,
    } }), testClient());
    await refusal(await edit(MIRA.did), 404, "not_found");
    await refusal(await edit(KAI.did, "1.000000"), 409, "draft_conflict");
    await refusal(await edit(), 409, "draft_published");
    status = "confirmed";
    await refusal(await edit(), 409, "draft_published");
    status = "failed";
    const editable = await ok<LaunchDraftResponse>(await edit());
    assert.equal(editable.publishing, false);
    assert.equal(editable.can_request_edit, undefined);
    assert.equal(editable.version, reloaded.version + 1);
    assert.deepEqual(editable.draft, reloaded.draft);
    assert.equal(editable.logo_url, reloaded.logo_url);
    await refusal(await publish(), 409, "draft_conflict");
    const revised = await ok<LaunchDraftResponse>(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: {
      version: editable.version, draft: { ...editable.draft, name: "Pip Again", creator_fee_recipient: "" },
    } }), testClient()));
    assert.equal(revised.draft.name, "Pip Again");
    assert.equal(revised.draft.creator_fee_recipient, "");
  }));

test("reset hides an interrupted launch and retains the exact prepared transaction", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const routes = make();
    const id = uuid(0x114);
    const draft = await finishedDraft(routes, png, id);
    const publish = () => routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
      version: draft.version, step: "publish_coin", creator: KAI.wallet,
    } }), testClient());
    await ok<LaunchPublishPlan>(await publish());
    const abandon = (did: string, creation_stamp = draft.creation_stamp) => routes.draft.PUT(request(did, path(id), {
      method: "PUT", json: { abandon: true, creation_stamp },
    }), testClient());
    const getDraft = () => routes.draft.GET(request(KAI.did, path(id)), testClient());
    const getList = () => routes.list.GET(request(KAI.did, path()), testClient());
    const stored = () => admin.query("SELECT publication, abandoned_at FROM social_launch_drafts WHERE draft_id = $1", [id]);
    const before = (await stored()).rows[0];
    assert.ok(before.publication.steps.publish_coin.digest);
    await ok(await abandon(MIRA.did));
    await ok(await abandon(KAI.did, "1.000000"));
    await ok(await getDraft());
    assert.deepEqual(await ok(await abandon(KAI.did)), { abandoned: true });
    await ok(await abandon(KAI.did), 200);
    await refusal(await getDraft(), 404, "not_found");
    await refusal(await publish(), 404, "not_found");
    assert.deepEqual((await ok<LaunchDraftList>(await getList())).drafts, []);
    const after = (await stored()).rows[0];
    assert.ok(after.abandoned_at);
    assert.deepEqual(after.publication, before.publication);
    // Reset can reach the database before a first save whose response was lost.
    const delayedId = uuid(0x141);
    await ok(await routes.draft.PUT(request(KAI.did, path(delayedId), { method: "PUT", json: {
      abandon: true,
    } }), testClient()));
    await refusal(await routes.draft.PUT(request(KAI.did, path(delayedId), { method: "PUT", json: {
      version: 0, draft: named({ name: "Late autosave" }),
    } }), testClient()), 404, "not_found");
    await refusal(await routes.draft.GET(request(KAI.did, path(delayedId)), testClient()), 404, "not_found");
    const freshId = uuid(0x140);
    await ok(await routes.draft.PUT(request(KAI.did, path(freshId), { method: "PUT", json: {
      version: 0, draft: named({ name: "A fresh launch" }),
    } }), testClient()), 201);
    assert.deepEqual((await ok<LaunchDraftList>(await getList())).drafts.map((item) => item.draft_id), [freshId]);
  }));

test("a refused build names itself instead of answering 503, and keeps the draft editable", { skip }, () =>
  withDatabase(async ({ routes: make, png }) => {
    const id = uuid(0x111);
    const draft = await finishedDraft(make(), png, id, named({ creator_fee_recipient: MIRA.wallet }));
    const publish = (routes: Routes, fee?: "wallet" | "sponsored") => routes.publish.POST(request(KAI.did, path(id, "/publish"), {
      method: "POST", json: { version: draft.version, step: "publish_coin", creator: KAI.wallet, ...(fee ? { fee } : {}) },
    }), testClient());

    // The creator pays launch gas (owner ruling 2026-12-05): the chain refusing
    // the transaction is its own answer, not an outage. The node's gRPC resolver
    // sets `executionError` only then (`grpc/core.mjs:571-574`).
    const aborting = make({
      preparePublication: async () => {
        throw new SimulationError("Transaction resolution failed: MoveAbort", { executionError: { message: "MoveAbort", $kind: "MoveAbort" } as never });
      },
    });
    await refusal(await publish(aborting), 422, "dry_run_failed");

    // A wallet without the gas, as mainnet answered it on 2026-12-05: no
    // `executionError`, an `RpcError` cause of `INVALID_ARGUMENT`.
    const broke = make({
      preparePublication: async () => {
        throw new SimulationError("Unable to perform gas selection due to insufficient SUI balance (in address balance or coins) for account 0x7e", { cause: rpcError("INVALID_ARGUMENT", "Unable to perform gas selection due to insufficient SUI balance") });
      },
    });
    await refusal(await publish(broke), 409, "insufficient_gas");

    const low = make({
      ownedBalance: async () => 102_000_000_000n,
      preparePublication: async () => {
        throw new SimulationError(`Unable to perform gas selection due to insufficient SUI balance (in address balance or coins) for account ${KAI.wallet} to satisfy required budget 2050000001.`, { cause: rpcError("INVALID_ARGUMENT", "gas selection") });
      },
    });
    const quoted = await refusal(await publish(low), 409, "insufficient_gas");
    assert.deepEqual(quoted.funding, { kind: "gas", balance_mist: "102000000000", launch_mist: "100000000000", gas_mist: "2050000001" });

    // A first buy the chain cannot cover: it ran, and it says so.
    const overBuy = make({
      preparePublication: async () => {
        throw new SimulationError("Transaction resolution failed: InsufficientCoinBalance", { executionError: { message: "InsufficientCoinBalance", $kind: "Unknown" } as never });
      },
    });
    await refusal(await publish(overBuy), 409, "insufficient_gas");

    // The node, not the creator: an outage must stay loud, with its 503 and
    // `Retry-After`, or this fix hides the next one exactly as the last was hidden.
    for (const code of ["UNAVAILABLE", "INTERNAL", "DEADLINE_EXCEEDED"]) {
      const down = make({
        preparePublication: async () => {
          throw new SimulationError("fetch failed", { cause: rpcError(code, "fetch failed") });
        },
      });
      await refusal(await publish(down), 503, "service_unavailable");
    }

    // A malformed transaction is our bug, so it is an outage too, not the creator's fault.
    const malformed = make({
      preparePublication: async () => {
        throw new SimulationError("invalid transaction kind", { cause: rpcError("INVALID_ARGUMENT", "invalid transaction kind") });
      },
    });
    await refusal(await publish(malformed), 503, "service_unavailable");

    // A sponsored step keeps the sponsor's reason rather than flattening it to 503.
    const refused = make({
      sponsorCreation: async () => {
        throw new PresaleRouteError("dry_run_failed", { extra: { move_abort: null, reason: "gas_cap_exceeded" } });
      },
    });
    const body = await refusal(await publish(refused, "sponsored"), 422, "dry_run_failed");
    assert.equal(body.reason, "gas_cap_exceeded");
    assert.equal(body.move_abort, null);

    // So is anything that is not a simulation answer at all.
    const broken = make({
      preparePublication: async () => {
        throw new Error("the creation node is not configured");
      },
    });
    await refusal(await publish(broken), 503, "service_unavailable");

    // None of them saved a publication, so the draft is still the creator's to edit.
    const reloaded = await ok<LaunchDraftResponse>(await make().draft.GET(request(KAI.did, path(id)), testClient()));
    assert.equal(reloaded.publishing, false);
    assert.equal(reloaded.version, draft.version);
  }));

test("a draft part-published while Blast paid keeps its fee, so its creator is not locked out", { skip }, () =>
  withDatabase(async ({ routes: make, png }) => {
    const sponsored: string[] = [];
    const routes = make({
      // Stands in for the sponsor, which resolves the handed commands against a
      // node and co-signs them with Blast's gas. There is no node here, so it
      // answers a gas-only transaction it can build offline: this test is about
      // which fee a part-published draft keeps, not the sponsor's fidelity.
      async sponsorCreation({ sender }) {
        sponsored.push(sender);
        const cosigned = new Transaction();
        cosigned.setSender(sender);
        cosigned.setGasOwner(MIRA.wallet);
        cosigned.setGasPrice(1_000);
        cosigned.setGasBudget(1_000_000n);
        cosigned.setGasPayment([{ objectId: OBJECT("f1"), version: "7", digest: DIGEST }]);
        return { reservation_id: uuid(0x7f), transaction_bytes: toBase64(await cosigned.build()) };
      },
    });
    const id = uuid(0x112);
    const draft = await finishedDraft(routes, png, id, named({ creator_fee_recipient: MIRA.wallet }));
    const publish = (fee: "wallet" | "sponsored", step = "publish_coin", coin?: unknown) => routes.publish.POST(request(KAI.did, path(id, "/publish"), {
      method: "POST", json: { version: draft.version, step, creator: KAI.wallet, fee, ...(coin ? { coin } : {}) },
    }), testClient());

    // Blast paid for the coin, as it did before 2026-12-04.
    const first = await ok<LaunchPublishPlan>(await publish("sponsored"));
    assert.equal(first.steps[0].sponsorship?.reservation_id, uuid(0x7f));
    assert.deepEqual(sponsored, [KAI.wallet]);

    // The browser now always asks for wallet gas. The saved fee wins, so the
    // retained step comes back instead of `draft_published`, and the remaining
    // steps are still sponsored rather than refused.
    assert.deepEqual(await ok<LaunchPublishPlan>(await publish("wallet")), first);
    const next = await ok<LaunchPublishPlan>(await publish("wallet", "register_currency", {
      coin_type: COIN, currency: { object_id: OBJECT("cc"), version: "12", digest: DIGEST },
    }));
    assert.equal(next.steps[0].sponsorship?.reservation_id, uuid(0x7f));
    assert.deepEqual(sponsored, [KAI.wallet, KAI.wallet]);
  }));

test("cancelling a fresh launch reservation prevents submit and leaves an already-submitted reservation intact", { skip }, () =>
  withDatabase(async ({ admin }) => {
    const at = new Date();
    const store = new PostgresSponsorReservations(admin);
    const executions = new PostgresSponsorExecutions(admin);
    async function reserve() {
      const claim = await store.claim({
        privyDid: KAI.did, sender: KAI.wallet, presaleId: null, intent: "create",
        gasBudget: 1_000_000n, ...sponsorClaimWindow(at),
      }, at);
      if (claim.status !== "claimed") assert.fail("The fresh reservation was refused");
      await store.complete(claim.id, { txBytes: new Uint8Array([1]), digest: DIGEST, expiresAt: new Date(at.getTime() + 60_000) }, at);
      return claim.id;
    }
    const revoke = (reservationId: string) => withTransaction(admin, (tx) =>
      expireUnsubmittedCreation(tx.forModule("presale-sponsor"), { reservationId, privyDid: KAI.did, sender: KAI.wallet }, null));

    const cancelled = await reserve();
    assert.equal(await revoke(cancelled), true);
    assert.equal(await executions.submit(cancelled, KAI.did, at), false);
    assert.equal((await executions.find(cancelled, KAI.did))?.state, "expired");
    // A revoked plan still inside its window reads as expired to a later
    // check that does not itself revoke, so a retry never gets back bytes the
    // sponsor will not pay for.
    const readOnly = () => withTransaction(admin, (tx) =>
      expireUnsubmittedCreation(tx.forModule("presale-sponsor"), { reservationId: cancelled, privyDid: KAI.did, sender: KAI.wallet }, at));
    assert.equal(await readOnly(), true);

    const live = await reserve();
    assert.equal(await withTransaction(admin, (tx) =>
      expireUnsubmittedCreation(tx.forModule("presale-sponsor"), { reservationId: live, privyDid: KAI.did, sender: KAI.wallet }, at)), false);
    assert.equal((await executions.find(live, KAI.did))?.state, "reserved");

    const submitted = await reserve();
    assert.equal(await executions.submit(submitted, KAI.did, at), true);
    assert.equal(await revoke(submitted), false);
    assert.equal((await executions.find(submitted, KAI.did))?.state, "submitted");
  }));

test("a publish retry is never handed back a step whose sponsor reservation was revoked", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const store = new PostgresSponsorReservations(admin);
    // A real reservation behind the handed-out bytes, so the route's own
    // status check reads the state the sponsor stored rather than a stub. Each
    // one times itself, so a starved runner cannot age the first one out.
    const reserve = async () => {
      const at = new Date();
      const claim = await store.claim({
        privyDid: KAI.did, sender: KAI.wallet, presaleId: null, intent: "create",
        gasBudget: 1_000_000n, ...sponsorClaimWindow(at),
      }, at);
      if (claim.status !== "claimed") assert.fail("The fresh reservation was refused");
      await store.complete(claim.id, { txBytes: new Uint8Array([1]), digest: DIGEST, expiresAt: new Date(at.getTime() + 60_000) }, at);
      return claim.id;
    };
    const routes = make({
      async sponsorCreation({ sender }) {
        const cosigned = new Transaction();
        cosigned.setSender(sender);
        cosigned.setGasOwner(MIRA.wallet);
        cosigned.setGasPrice(1_000);
        cosigned.setGasBudget(1_000_000n);
        cosigned.setGasPayment([{ objectId: OBJECT("f1"), version: "7", digest: DIGEST }]);
        return { reservation_id: await reserve(), transaction_bytes: toBase64(await cosigned.build()) };
      },
      // The production mapping: an unpublished coin whose reservation expired
      // is a failed step, and any other one is still pending.
      publicationStatus: async (saved, creator, accountKey, revokeUnsubmitted = false) =>
        (await withTransaction(admin, (tx) => expireUnsubmittedCreation(
          tx.forModule("presale-sponsor"),
          { reservationId: saved.plan.steps[0].sponsorship!.reservation_id, privyDid: accountKey!, sender: creator },
          revokeUnsubmitted ? null : new Date(),
        ))) ? "failed" : "pending",
    });
    const id = uuid(0x114);
    const draft = await finishedDraft(routes, png, id, named({ creator_fee_recipient: MIRA.wallet }));
    const publish = () => routes.publish.POST(request(KAI.did, path(id, "/publish"), {
      method: "POST", json: { version: draft.version, step: "publish_coin", creator: KAI.wallet, fee: "sponsored" },
    }), testClient());

    // While the reservation stands, the stored step is the answer every time.
    const first = await ok<LaunchPublishPlan>(await publish());
    const reservationId = first.steps[0].sponsorship!.reservation_id;
    assert.deepEqual(await ok<LaunchPublishPlan>(await publish()), first);

    // A creator-side revoke expires it while the draft keeps the plan: for
    // this step that is edit-after-failure losing its reopen, and the
    // first-buy change does the same to a `create_launch` plan. Either way the
    // sponsor will not pay for those bytes any more.
    assert.equal(await withTransaction(admin, (tx) => expireUnsubmittedCreation(
      tx.forModule("presale-sponsor"), { reservationId, privyDid: KAI.did, sender: KAI.wallet }, null)), true);

    // So the retry is given fresh bytes instead of the revoked ones.
    const retried = await ok<LaunchPublishPlan>(await publish());
    const fresh = retried.steps[0].sponsorship?.reservation_id;
    assert.ok(fresh, "the retry is still sponsored");
    assert.notEqual(fresh, reservationId);
    // And the draft now holds that plan, so the revoked one is gone for good.
    const stored = await admin.query<{ steps: Record<string, { plan: LaunchPublishPlan }> }>(
      "SELECT publication->'steps' AS steps FROM social_launch_drafts WHERE draft_id=$1", [id]);
    assert.equal(stored.rows[0]!.steps.publish_coin!.plan.steps[0].sponsorship?.reservation_id, fresh);
  }));

test("the existing deployment builds the coin, registration and launch with a 0xdead remainder", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const covers = new Set<string>();
    const routes = make({
      coverStore: () => ({
        async write(key) {
          const url = `https://blob.example/${key}`;
          covers.add(url);
          return { url };
        },
        async remove(url) { covers.delete(url); },
      }),
    });
    const id = uuid(0x103);
    const original = await finishedDraft(routes, png, id, named({ curve_bps: 5_000, pool_bps: 2_000, recipients: [{ label: "Treasury", address: MIRA.wallet, bps: 1_000 }] }));
    const withCover = await ok<LaunchDraftResponse>(await routes.cover.POST(request(KAI.did, `${path(id, "/cover")}&version=${original.version}`, {
      method: "POST", body: await coverForm("#663399"),
    }), testClient()));
    const draft = await ok<LaunchDraftResponse>(await routes.draft.PUT(request(KAI.did, path(id), {
      method: "PUT", json: { version: withCover.version, draft: withCover.draft, creation_stamp: withCover.creation_stamp, show_images: { logo: true, cover: false } },
    }), testClient()));
    assert.equal(covers.size, 1, "the detached cover is retained while Undo is possible");
    assert.deepEqual(draft.issues, []);

    // The creating wallet must be the account's own.
    await refusal(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version: draft.version, step: "publish_coin", creator: MIRA.wallet } }), testClient()), 400, "invalid_request");

    const coin = await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version: draft.version, step: "publish_coin", creator: KAI.wallet } }), testClient()));
    assert.equal(coin.launchpad_original_package_id, launchpadDeployment(DEPLOYMENT).originalPackageId);
    const retried = await Promise.all([1, 2].map(() => routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version: draft.version, step: "publish_coin", creator: KAI.wallet } }), testClient()).then((response) => ok<LaunchPublishPlan>(response))));
    assert.deepEqual(retried, [coin, coin]);
    assert.equal((await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, path(id)), testClient()))).publishing, true);
    await refusal(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version: draft.version, draft: named({ name: "Changed before signing" }) } }), testClient()), 409, "draft_published");
    const publish = commands(coin);
    assert.equal(publish.sender, KAI.wallet);
    assert.deepEqual(publish.commands.map((command) => command.$kind), ["Publish", "MoveCall"]);
    assert.equal(publish.commands[0]!.Publish!.dependencies.at(-1), launchpadDeployment(DEPLOYMENT).packageId);

    const registration = await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
      version: draft.version, step: "register_currency", creator: KAI.wallet,
      coin: { coin_type: COIN, currency: { object_id: OBJECT("cc"), version: "12", digest: DIGEST } },
    } }), testClient()));
    assert.match(JSON.stringify(commands(registration).commands), /coin_registry.*finalize_registration/);
    assert.equal((await admin.query("SELECT coin_type FROM social_launch_drafts WHERE draft_id = $1", [id])).rows[0].coin_type, COIN);

    // The coin exists now: the draft is frozen and never builds a second coin.
    await refusal(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version: draft.version, draft: named({ name: "Changed" }) } }), testClient()), 409, "draft_published");
    const again = await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version: draft.version, step: "publish_coin", creator: KAI.wallet } }), testClient()));
    assert.deepEqual(again, coin);
    await refusal(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
      version: draft.version, step: "create_launch", creator: KAI.wallet,
      coin: { coin_type: `${wallet("def")}::other::OTHER`, sealed_treasury_cap: SEALED_TREASURY_CAP, ticket: { object_id: OBJECT("7c"), version: "12", digest: DIGEST }, currency: { object_id: OBJECT("cc"), initial_shared_version: "13" } },
    } }), testClient()), 400, "invalid_request");

    const creation = await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
      version: draft.version, step: "create_launch", creator: KAI.wallet,
      coin: { coin_type: COIN, sealed_treasury_cap: SEALED_TREASURY_CAP, ticket: { object_id: OBJECT("7c"), version: "12", digest: DIGEST }, currency: { object_id: OBJECT("cc"), initial_shared_version: "13" } },
    } }), testClient()));
    const calls = commands(creation).commands.filter((command) => command.MoveCall).map((command) => `${command.MoveCall!.module}::${command.MoveCall!.function}`);
    for (const call of ["launch_config::venue_admission", "cetus::prepare", "launch::new", "launch::set_virtual_quote", "launch::set_graduation_target", "launch::set_allocation_plan", "launch::set_lp_fee_split", "launch::finalize", "launch::buy", "launch::share"]) {
      assert.ok(calls.includes(call), `${call} in ${calls.join(", ")}`);
    }
    const transaction = commands(creation);
    const allocationRecipients = transaction.commands.filter(command => command.MoveCall?.module === "payout" && command.MoveCall.function === "recipient");
    assert.equal(allocationRecipients.length, 2);
    const deadAddress = allocationRecipients.at(-1)!.MoveCall!.arguments[0]!;
    assert.equal(deadAddress.$kind, "Input");
    assert.equal(`0x${Buffer.from(transaction.inputs[deadAddress.Input!]!.Pure!.bytes, "base64").toString("hex")}`, LAUNCH_DEAD_ADDRESS);

    // A draft is absent from the public projection until its chain publication is confirmed.
    const detailsDb = autocommitReader(admin, "social", { label: "test.launch_details" });
    assert.equal(await readLaunchDetails(OBJECT("1a"),detailsDb),null);
    // Recording the launch checks it on chain: an unknown launch is not found; the real one is recorded once.
    await refusal(await routes.published.POST(request(KAI.did, path(id, "/published"), { method: "POST", json: { launch_id: OBJECT("1b") } }), testClient()), 404, "not_found");
    const published = await ok<LaunchDraftResponse>(await routes.published.POST(request(KAI.did, path(id, "/published"), { method: "POST", json: { launch_id: OBJECT("1a") } }), testClient()));
    assert.equal(covers.size, 0, "publication disposes of detached media, not the published logo");
    const retained = await admin.query("SELECT reset_media, logo_url FROM social_launch_drafts WHERE draft_id = $1", [id]);
    assert.deepEqual(retained.rows[0], { reset_media: null, logo_url: original.logo_url });
    assert.equal(published.published_launch_id, OBJECT("1a"));
    const details = await readLaunchDetails(OBJECT("1a"),detailsDb);
    assert.ok(details);
    assert.deepEqual(Object.keys(details).sort(),["cover","iconUrl","links","tagline"]);
    assert.equal(details.iconUrl, published.logo_url);
    // Its creator changes the live coin's banner: the page shows it, the replaced file waits an hour, the draft stays as it was.
    const row = async () => (await admin.query("SELECT version, updated_at, body, logo_url FROM social_launch_drafts WHERE draft_id = $1", [id])).rows[0];
    const untouched = await row();
    const banner = (digit: string) => {
      const key = `launch-draft-covers/${id}/${digit.repeat(64)}.webp`;
      return { key, url: `https://blob.example/${key}`, width: 1536, height: 512, source: { width: 900, height: 600 } };
    };
    const setBanner = (cover: ReturnType<typeof banner> | null, launchId = OBJECT("1a")) =>
      withTransaction(admin, (tx) => writeCreatorBanner(tx.forModule("social"), launchId, cover));
    assert.equal(await publicationDraftId(detailsDb, OBJECT("1a")), id);
    assert.equal(await setBanner(banner("a")), true);
    assert.equal(await setBanner(banner("b")), true);
    assert.deepEqual((await readLaunchDetails(OBJECT("1a"), detailsDb))?.cover, { url: banner("b").url, width: 1536, height: 512 });
    assert.deepEqual((await readCreatorLinks(detailsDb, OBJECT("1a")))?.cover?.source, { width: 900, height: 600 });
    const waiting = await admin.query("SELECT url, retry_after > clock_timestamp() + INTERVAL '59 minutes' AS kept FROM social_launch_retired_media WHERE draft_id = $1 AND url LIKE '%aaaa.webp'", [id]);
    assert.deepEqual(waiting.rows, [{ url: banner("a").url, kept: true }]);
    assert.equal(await setBanner(null), true);
    assert.equal((await readLaunchDetails(OBJECT("1a"), detailsDb))?.cover, null);
    assert.equal(await setBanner(banner("c"), OBJECT("1b")), false);
    assert.deepEqual(await row(), untouched);
    const beforeLegacy = await readLaunchDetails(OBJECT("1a"), detailsDb);
    await admin.query("UPDATE social_launch_drafts SET body=body - 'pool_bps' WHERE draft_id=$1", [id]);
    assert.deepEqual(await readLaunchDetails(OBJECT("1a"), detailsDb), beforeLegacy);
    await admin.query("UPDATE social_launch_drafts SET body=$2::jsonb WHERE draft_id=$1",[id,JSON.stringify({private:"broken"})]);
    assert.equal(await readLaunchDetails(OBJECT("1a"),detailsDb),null);
    await admin.query("UPDATE social_launch_drafts SET body=$2::jsonb WHERE draft_id=$1",[id,JSON.stringify(draft.draft)]);
    await ok(await routes.published.POST(request(KAI.did, path(id, "/published"), { method: "POST", json: { launch_id: OBJECT("1a") } }), testClient()));
    await refusal(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version: draft.version, step: "publish_coin", creator: KAI.wallet } }), testClient()), 409, "draft_published");
  }));

test("post-quantum retries reserve once, survive Reset and return persisted delivery without a worker read", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const routes = make();
    const id = uuid(0x10d);
    const secondId = uuid(0x10e);
    const draft = await finishedDraft(routes, png, id, named());
    const second = await finishedDraft(routes, png, secondId, named());
    const terms = { worker: MIRA.wallet, fee_mist: "10000000" };
    const original = launchpadDeployment(DEPLOYMENT).originalPackageId;
    const plan: LaunchPublishPlan = {
      draft_id: id, version: draft.version, deployment_fingerprint: deploymentFingerprint(DEPLOYMENT),
      launchpad_original_package_id: original, core_original_package_id: DEPLOYMENT.packages.core.originalPackageId,
      steps: [{ kind: "publish_coin", transaction: "{}" }],
    };
    const save = (draftId: string, version: number, digest: string) => withTransaction(admin, (tx) =>
      saveLaunchPublication(tx.forModule("social"), KAI.id, draftId, version, KAI.wallet, "wallet", "publish_coin",
        { digest, plan: { ...plan, draft_id: draftId, version } }, null, null, { postQuantum: terms }));
    const plans = await Promise.all([save(id, draft.version, DIGEST), save(id, draft.version, "second")]);
    assert.deepEqual(plans[0], plans[1]);
    const quota = async () => (await admin.query("SELECT used, accounts FROM social_launch_post_quantum_quota")).rows;
    assert.deepEqual(await quota(), [{ used: 1, accounts: { [KAI.id]: 1 } }]);
    await admin.query("UPDATE social_launch_post_quantum_quota SET used = 10");
    await assert.rejects(save(secondId, second.version, DIGEST), { code: "rate_limited" });
    assert.deepEqual(await quota(), [{ used: 10, accounts: { [KAI.id]: 1 } }]);
    assert.equal((await admin.query("SELECT publication FROM social_launch_drafts WHERE draft_id = $1", [secondId])).rows[0].publication, null);
    await admin.query("UPDATE social_launch_post_quantum_quota SET used = 1");
    await save(secondId, second.version, DIGEST);
    assert.deepEqual(await quota(), [{ used: 2, accounts: { [KAI.id]: 2 } }]);

    await ok(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { abandon: true } }), testClient()));
    assert.equal((await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, path(id)), testClient()))).version, draft.version);
    const handoff = { digest: "handoff", transaction: "{}" };
    const saved = { accountId: KAI.id, draftId: id, publicationDigest: plans[0].digest };
    await withTransaction(admin, (tx) => saveWorkerHandoff(tx.forModule("social"), { ...saved, proposed: handoff, replaces: null }));
    const delivery = { launchpad_original_package_id: original,
      coin: { coin_type: COIN, sealed_treasury_cap: SEALED_TREASURY_CAP, ticket: { object_id: OBJECT("7c"), version: "12", digest: DIGEST },
        currency: { object_id: OBJECT("cc"), version: "12", digest: DIGEST } },
    };
    let chainReads = 0;
    const recover = make({ publicationCoin: async () => {
      chainReads += 1;
      assert.equal(chainReads, 1, "the validated delivery survives historical RPC pruning");
      return delivery.coin;
    } });
    const retry = (routes: Routes) => routes.publish.POST(request(KAI.did, path(id, "/publish"), {
      method: "POST", json: { version: draft.version, step: "post_quantum", creator: KAI.wallet, post_quantum: terms },
    }), testClient());
    assert.deepEqual(await ok(await retry(recover)), delivery);
    assert.equal(chainReads, 1);
    assert.deepEqual(await ok(await retry(routes)), delivery);
  }));

for (const prepaid of [false, true]) test(`post-quantum final launch charges only legacy drafts and exposes the worker digest (prepaid=${prepaid})`, { skip }, () =>
  withDatabase(async ({ admin, database, routes: make, png }) => {
    const id = uuid(0x10c);
    const launchId = OBJECT("1a");
    const feeMist = "1234567890";
    const terms = { worker: MIRA.wallet, fee_mist: feeMist };
    const publishDigest = "EgoUe8geEJpsveysWwEWUWs2QFheZuwHKbjK1fdvfT3G";
    const handoffDigest = "5LjFj3be2v8UWJkq5rTXB1iDTJFrD1rXECcJFPaCedZT";
    const launchDigest = "6gJ7oVjq42Gw4LQ9nnts9zHk6HQpsXkn1VJWbMKyZ38L";
    let confirmed = false;
    const routes = make({
      readPublishedLaunch: async (saved) => {
        assert.equal(saved.digest, launchDigest);
        return confirmed ? { launchId, memeType: COIN } : null;
      },
      preparePublication: async (transaction) => ({
        transaction: await transaction.toJSON({ supportedIntents: ["CoinWithBalance"] }), digest: launchDigest,
      }),
      launchFee: { treasury: OBJECT("7a"), currentMist: async () => 5_000_000_000n },
    });
    const draft = await finishedDraft(routes, png, id, named({ first_buy: 0 }));
    const publish = (step: string, coin: object) => routes.publish.POST(request(KAI.did, path(id, "/publish"), {
      method: "POST", json: { version: draft.version, step, creator: KAI.wallet, coin },
    }), testClient());
    const recorded = (launch: string) => routes.published.POST(request(KAI.did, path(id, "/published"), {
      method: "POST", json: { launch_id: launch },
    }), testClient());

    // Stand in for the worker after successful publication and delivery. The
    // worker transactions themselves are exercised against Sui separately.
    await admin.query("UPDATE social_launch_drafts SET publication = $2::jsonb WHERE draft_id = $1", [
      id, JSON.stringify({
        creator: KAI.wallet,
        fee: "wallet",
        steps: { publish_coin: { digest: publishDigest } },
        postQuantum: { ...terms, handoff: { digest: handoffDigest, ...(prepaid ? {} : { treasuryMist: "234567890" }) },
          ...(prepaid ? { prepayment: { state: "paid", payment: { digest: DIGEST } }, delivery: { coin: { coin_type: COIN } } } : {}) },
      }),
    ]);
    const currency = { object_id: OBJECT("cc"), version: "12", digest: DIGEST };
    const registration = await ok<LaunchPublishPlan>(await publish("register_currency", { coin_type: COIN, currency }));
    assert.equal(commands(registration).sender, KAI.wallet);
    assert.ok(!commands(registration).commands.some((command) => command.MoveCall?.function === "send_funds"));
    const creation = await ok<LaunchPublishPlan>(await publish("create_launch", {
      coin_type: COIN, sealed_treasury_cap: SEALED_TREASURY_CAP, ticket: { object_id: OBJECT("7c"), version: "12", digest: DIGEST },
      currency: { object_id: currency.object_id, initial_shared_version: "13" },
    }));
    const tx = commands(creation);
    assert.equal(tx.sender, KAI.wallet);
    const workerPayment = tx.commands.find((command) => command.MoveCall?.module === "coin" && command.MoveCall.function === "send_funds")?.MoveCall;
    if (prepaid) {
      assert.equal(workerPayment, undefined, "a prepaid launch never charges the worker fee twice");
    } else {
      assert.ok(workerPayment);
      const workerAddress = workerPayment.arguments[1];
      assert.equal(workerAddress?.$kind, "Input");
      assert.equal(bcs.Address.parse(Buffer.from(tx.inputs[workerAddress.Input]!.Pure!.bytes, "base64")), terms.worker);
    }
    const spent = tx.commands.flatMap((command) => command.$Intent ? [String(command.$Intent.data.balance)] : []).filter((amount) => amount !== "0");
    assert.deepEqual(spent, prepaid ? [] : ["234567890", "1000000000"], "the worker keeps its costs and the treasury gets the rest of the same fee");
    const treasury = toBase64(bcs.Address.serialize(OBJECT("7a")).toBytes());
    assert.equal(JSON.stringify(tx.inputs).includes(treasury), !prepaid);

    await refusal(await routes.draft.PUT(request(KAI.did, path(id), {
      method: "PUT", json: { version: draft.version, draft: named({ first_buy: 10 }) },
    }), testClient()), 409, "draft_published");
    await refusal(await recorded(launchId), 404, "not_found");
    assert.equal(await readLaunchDetails(launchId, database()), null);
    assert.deepEqual((await admin.query("SELECT * FROM social_post_quantum_launches")).rows, []);
    confirmed = true;
    await refusal(await recorded(OBJECT("1b")), 404, "not_found");
    await ok<LaunchDraftResponse>(await recorded(launchId));
    assert.equal((await readLaunchDetails(launchId, database()))?.postQuantum, publishDigest);
    const replica = await admin.connect();
    try {
      await replica.query("BEGIN");
      await replica.query("SET LOCAL ROLE blast_replica");
      assert.deepEqual((await replica.query("SELECT * FROM social_post_quantum_launches")).rows, [
        { coin_type: COIN, published_launch_id: launchId, launch_digest: launchDigest, publish_digest: publishDigest },
      ]);
    } finally {
      await replica.query("ROLLBACK");
      replica.release();
    }
  }));

test("a published X assignment recovers after a closed tab and only the assigned X identity gets a claim", { skip }, () =>
  withDatabase(async ({ admin, database, kit, routes: make, png }) => {
    const id = uuid(0x10a);
    const subject = "1893456789012345679";
    const launchId = OBJECT("1a");
    const unrelatedId = OBJECT("1b");
    const createDigest = "11111111111111111111111111111111";
    let lookups = 0;
    let preparedCommitment: string | undefined;
    const resolveCreatorX = creatorXLookup(createSocialDataClient({ token: "fixture-token", fetch: async (url, request) => {
      lookups += 1;
      assert.equal(url, "https://api.socialdata.tools/twitter/user/mira");
      assert.equal(new Headers(request?.headers).get("authorization"), "Bearer fixture-token");
      return Response.json({ id: Number(subject), id_str: subject, screen_name: "Mira" });
    } }), 1);
    const launchpad = launchpadDeployment(DEPLOYMENT).originalPackageId;
    const client = {
      core: {
        async getTransaction({ digest }: { digest: string }) {
          assert.equal(digest, createDigest);
          return { $kind: "Transaction", Transaction: {
            digest,
            effects: { status: { success: true }, changedObjects: [{
              idOperation: "Created", objectId: launchId,
              outputOwner: { $kind: "Shared", Shared: { initialSharedVersion: "21" } },
            }] },
            objectTypes: { [launchId]: `${launchpad}::launch::Launch<${COIN},${CREATE_SUI_QUOTE_TYPE}>` },
          } };
        },
      },
    } as unknown as ClientWithCoreApi;
    const readPublished: ReadPublishedLaunch = (step, signal) => readPublishedLaunch(client, { digest: step.digest, launchpadOriginalPackageId: step.plan.launchpad_original_package_id }, signal);
    const routes = make({
      canAssignCreatorX: async () => true,
      resolveCreatorX,
      readPublishedLaunch: readPublished,
      template: {
        bytecode(input) {
          assert.equal(input.creatorRecipient.kind, "account");
          preparedCommitment = toHex(input.creatorRecipient.accountCommitment);
          return TEMPLATE.bytecode(input);
        },
      },
      preparePublication: async (tx) => ({
        transaction: await tx.toJSON({ supportedIntents: ["CoinWithBalance"] }),
        digest: tx.getData().commands[0]?.$kind === "Publish" ? DIGEST : createDigest,
      }),
    });
    const draft = await finishedDraft(routes, png, id, named({ creator_fee_recipient: "@Mira", x_handle: "PipCoin" }));
    assert.equal(draft.draft.creator_fee_recipient, "@Mira");
    const publish = (step: string, coin?: unknown) => routes.publish.POST(request(KAI.did, path(id, "/publish"), {
      method: "POST", json: { version: draft.version, step, creator: KAI.wallet, ...(coin ? { coin } : {}) },
    }), testClient());
    const first = await ok<LaunchPublishPlan>(await publish("publish_coin"));
    assert.deepEqual(await ok(await publish("publish_coin")), first);
    assert.equal(lookups, 1);
    const { rows: [pinned] } = await admin.query("SELECT creator_x_subject, creator_x_commitment FROM social_launch_drafts WHERE draft_id = $1", [id]);
    assert.equal(pinned.creator_x_subject, subject);
    assert.equal(toHex(pinned.creator_x_commitment), preparedCommitment);
    await refusal(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: {
      version: draft.version, draft: named({ creator_x_handle: "Kai" }),
    } }), testClient()), 409, "draft_published");
    await ok(await publish("create_launch", {
      coin_type: COIN, sealed_treasury_cap: SEALED_TREASURY_CAP,
      ticket: { object_id: OBJECT("7c"), version: "12", digest: DIGEST },
      currency: { object_id: OBJECT("cc"), initial_shared_version: "13" },
    }));
    const record = (objectId: string) => routes.published.POST(request(KAI.did, path(id, "/published"), {
      method: "POST", json: { launch_id: objectId },
    }), testClient());
    await refusal(await record(unrelatedId), 404, "not_found");
    assert.equal((await admin.query("SELECT published_launch_id FROM social_launch_drafts WHERE draft_id = $1", [id])).rows[0].published_launch_id, null);

    assert.equal(await readLaunchDetails(launchId, database()), null);
    await admin.query(`INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms)
      VALUES ($1, 'blast_curve', $3, $4, 'live', 1, 1000), ($2, 'blast_curve', $3, $4, 'live', 1, 1000)`,
    [`blast_curve:${launchId}`, `blast_curve:${unrelatedId}`, COIN, CREATE_SUI_QUOTE_TYPE]);
    assert.equal(await readLaunchDetails(launchId, database()), null);
    await admin.query("INSERT INTO checkpoint_journal VALUES(1,'mainnet','creation',NULL,0,1000,1,1,'x',decode(repeat('00',32),'hex'))");
    const creation = launchpadEventBcs.LaunchCreated.serialize({
      launch_id: launchId,
      ticket_id: OBJECT("7c"),
      venue: `${launchpad}::venue::Venue`,
      lp_fee_split: { routes: [] },
      virtual_quote: 1n,
      graduation_target: 1n,
      quote_fee_bps: 100n,
      meme_fee_bps: 50n,
      allocation_plan: {
        curveMemeBps: 8000n, lpMemeBps: 1900n, lpQuoteBps: 9800n,
        protocolMemeBps: 100n, protocolQuoteBps: 200n, recipients: [],
      },
      opening_round_ms: 0n,
      creation_fee: 0n,
      partner_id: null,
    });
    await admin.query(`INSERT INTO blast_infra_fixture.transaction_evidence
      (digest, checkpoint, timestamp_ms, sender, success, events) VALUES ($1, 1, 1000, $2, true, $3)`,
    [createDigest, KAI.wallet, JSON.stringify([{
      eventType: `${launchpad}::events::LaunchCreated<${COIN},${CREATE_SUI_QUOTE_TYPE}>`,
      bcs: creation.toBase64(),
    }])]);
    const recoveredDetails = await readLaunchDetails(launchId, database());
    assert.deepEqual(recoveredDetails?.creatorFeeAssignment, { provider: "x", handleAtAssignment: "Mira" });
    assert.doesNotMatch(JSON.stringify(recoveredDetails), new RegExp(subject));
    assert.equal(await readLaunchDetails(unrelatedId, database()), null);
    const signer = creatorClaimSigner(Ed25519Keypair.generate());
    const built: string[] = [];
    const sponsored: string[] = [];
    const claims = createCreatorClaimRoutes({
      kit,
      database,
      readPublishedLaunch: readPublished,
      signer: () => signer,
      blastWallet: async (caller) => caller.kind === "privy" && caller.did === MIRA.did ? MIRA.wallet : KAI.wallet,
      linkedXSubject: async (did) => did === MIRA.did ? subject : "18123456789012345678",
      chain: async () => ({
        async launch(objectId) {
          return { objectId, memeType: COIN, creatorRecipient: {
            kind: "account", accountCommitment: pinned.creator_x_commitment,
          } } as LaunchState;
        },
        async signerPublicKeys() { return [toHex(signer.publicKey)]; },
        async addressOwner() { return null; },
        async kind({ claimant, attestation }) {
          built.push(claimant);
          assert.ok(attestation);
          const [expiry, signature] = bcs.tuple([bcs.u64(), bcs.vector(bcs.u8())]).parse(attestation);
          const message = encodeCreatorClaimMessage({
            memeType: COIN, accountCommitment: pinned.creator_x_commitment, claimant, expiryMs: BigInt(expiry),
          });
          assert.ok(await new Ed25519PublicKey(signer.publicKey).verify(message, Uint8Array.from(signature)));
          return Uint8Array.of(1);
        },
        async simulate() { return { status: "success" }; },
      }),
      async sponsor({ sender }) {
        sponsored.push(sender);
        return { reservation_id: "fixture", transaction_bytes: "AA==", sponsor_signature: "", expires_at_ms: Date.now() + 120_000, gas_budget: "5000000" };
      },
    });
    const eligibility = (did: string, objectId = launchId) => claims.eligibility(
      request(did, `${ORIGIN}${CREATOR_CAPS_PATH}?launch_id=${objectId}`), testClient());
    await refusal(await eligibility(KAI.did), 403, "not_creator_recipient");
    await refusal(await eligibility(MIRA.did, unrelatedId), 403, "not_creator_recipient");
    assert.deepEqual(await ok<CreatorCapsEligibility>(await eligibility(MIRA.did)), {
      launch_id: launchId, claimant: MIRA.wallet,
    });
    assert.deepEqual(await readLaunchDetails(launchId, database()), recoveredDetails);
    assert.deepEqual(built, []);
    assert.deepEqual(sponsored, []);

    await admin.query("UPDATE social_accounts SET x_subject=$1 WHERE account_id=$2", [subject, MIRA.id]);
    await admin.query(`INSERT INTO coins(coin_type,decimals,launcher,pool_key,created_checkpoint,created_at_ms)
      VALUES ($1,6,$2,$3,1,1000)`, [COIN, KAI.wallet, "blast_curve:" + launchId]);
    const inbox = (did: string, before = "") => claims.eligibility(
      request(did, `${ORIGIN}${CREATOR_CAPS_PATH}?inbox=1${before}`), testClient()).then(response =>
        ok<{ assigned: { launchId: string; coin: string }[] }>(response));
    assert.deepEqual((await inbox(KAI.did)).assigned, []);
    const pending = await inbox(MIRA.did);
    assert.deepEqual(pending.assigned.map(row => [row.launchId, row.coin]), [[launchId, COIN]]);
    assert.doesNotMatch(JSON.stringify(pending), new RegExp(subject + "|" + toHex(pinned.creator_x_commitment)));
    assert.deepEqual((await inbox(MIRA.did, "&before=" + launchId)).assigned, []);
    const peek = () => claims.commitment(request(MIRA.did, `${ORIGIN}${CREATOR_COMMITMENT_PATH}?peek=1`), testClient())
      .then(response => ok<{ check_assignments: boolean }>(response));
    assert.equal((await peek()).check_assignments, true);
    // Graduation changes the coin's current pool. Only the original curve's creation proof can match.
    await admin.query("UPDATE coins SET pool_key=$2 WHERE coin_type=$1", [COIN, "cetus:" + unrelatedId]);
    assert.deepEqual((await inbox(MIRA.did)).assigned.map(row => row.launchId), [launchId]);
    assert.equal((await admin.query("SELECT published_launch_id FROM social_launch_drafts WHERE draft_id=$1", [id])).rows[0].published_launch_id, null);
    assert.deepEqual(built, []);
    assert.deepEqual(sponsored, []);

    const claim = (did: string, objectId = launchId) => claims.caps(request(did, `${ORIGIN}${CREATOR_CAPS_PATH}`, {
      method: "POST", json: { launch_id: objectId },
    }), testClient());
    await refusal(await claim(KAI.did), 403, "not_creator_recipient");
    await refusal(await claim(MIRA.did, unrelatedId), 403, "not_creator_recipient");
    assert.deepEqual(built, []);
    assert.deepEqual(sponsored, []);
    const prepared = await ok<CreatorCapsClaim>(await claim(MIRA.did));
    assert.equal(prepared.claimant, MIRA.wallet);
    assert.deepEqual(sponsored, [MIRA.wallet]);
    assert.equal((await ok<LaunchDraftResponse>(await record(launchId))).published_launch_id, launchId);
    const publicDetails = await readLaunchDetails(launchId, database());
    assert.deepEqual(publicDetails?.creatorFeeAssignment, { provider: "x", handleAtAssignment: "Mira" });
    assert.deepEqual(publicDetails?.links, [{ label: "X", url: "https://x.com/PipCoin" }]);
    assert.equal((await inbox(MIRA.did)).assigned.length, 1);
    await admin.query("UPDATE coins SET creator=$2 WHERE coin_type=$1", [COIN, MIRA.wallet]);
    assert.equal((await peek()).check_assignments, false);
    assert.deepEqual((await inbox(MIRA.did)).assigned, []);
    assert.doesNotMatch(JSON.stringify(publicDetails), new RegExp(subject));
    await refusal(await claim(KAI.did), 403, "not_creator_recipient");
    assert.deepEqual(built, [MIRA.wallet]);
    assert.deepEqual(sponsored, [MIRA.wallet]);
  }));

test("an unfinished draft, a blocked word or a missing deployment never builds a transaction", { skip }, () =>
  withDatabase(async ({ routes: make, png }) => {
    const routes = make();
    const unfinished = uuid(0x104);
    const draft = await ok<LaunchDraftResponse>(await routes.draft.PUT(request(KAI.did, path(unfinished), { method: "PUT", json: { version: 0, draft: named() } }), testClient()), 201);
    await refusal(await routes.publish.POST(request(KAI.did, path(unfinished, "/publish"), { method: "POST", json: { version: draft.version, step: "publish_coin", creator: KAI.wallet } }), testClient()), 422, "draft_incomplete");

    const blocked = uuid(0x105);
    const rug = await finishedDraft(routes, png, blocked, named({ description: "a rugpull" }));
    const error = await refusal(await routes.publish.POST(request(KAI.did, path(blocked, "/publish"), { method: "POST", json: { version: rug.version, step: "publish_coin", creator: KAI.wallet } }), testClient()), 422, "blocked_term");
    assert.equal(error.field, "description");

    const off = uuid(0x106);
    const ready = await finishedDraft(routes, png, off);
    const reasons = await refusal(await make({ deployment: () => null }).publish.POST(request(KAI.did, path(off, "/publish"), { method: "POST", json: { version: ready.version, step: "publish_coin", creator: KAI.wallet } }), testClient()), 409, "publish_unavailable");
    assert.deepEqual(reasons.reasons, ["launchpad_not_deployed"]);
  }));

test("overallocated supply is refused before any coin publication", { skip }, () =>
  withDatabase(async ({ routes: make, png }) => {
    let prepared = 0;
    const routes = make({ preparePublication: async () => { prepared++; throw new Error("Must not build an overallocated launch"); } });
    const id = uuid(0x107);
    const saved = await finishedDraft(routes, png, id, named({ curve_bps: 5_000, pool_bps: 2_000, recipients: [{ label: "Treasury", address: MIRA.wallet, bps: 3_000 }] }));
    assert.ok(saved.issues.some(issue => issue.path === "recipients"));
    await refusal(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version: saved.version, step: "publish_coin", creator: KAI.wallet } }), testClient()), 422, "draft_incomplete");
    assert.equal(prepared, 0);
  }));

test("a fixed-supply legacy coin resumes after its publication without changing its pool share", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const routes = make();
    const id = uuid(0x108);
    const saved = await finishedDraft(routes, png, id, named({ burnable: false, first_buy: 0 }));
    await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version: saved.version, step: "publish_coin", creator: KAI.wallet } }), testClient()));
    await admin.query("UPDATE social_launch_drafts SET body=body - 'pool_bps' WHERE draft_id=$1", [id]);
    const resumed = await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, path(id)), testClient()));
    assert.equal(resumed.draft.burnable, false);
    assert.equal(resumed.draft.pool_bps, 1_556);
    assert.deepEqual(resumed.issues, []);
    await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
      version: saved.version, step: "register_currency", creator: KAI.wallet,
      coin: { coin_type: COIN, currency: { object_id: OBJECT("cc"), version: "12", digest: DIGEST } },
    } }), testClient()));
    await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
      version: saved.version, step: "create_launch", creator: KAI.wallet,
      coin: { coin_type: COIN, sealed_treasury_cap: SEALED_TREASURY_CAP, ticket: { object_id: OBJECT("7c"), version: "12", digest: DIGEST }, currency: { object_id: OBJECT("cc"), initial_shared_version: "13" } },
    } }), testClient()));
  }));

/**
 * The SDK's own wording for a wallet that cannot cover what the transaction
 * spends (`@mysten/sui` 3.0.1, `transactions/intents/CoinWithBalance.ts`). It
 * is a plain `Error`: no code, and `SuiClientError` sets no name either, so
 * without naming it the route answered 503 and logged `cause: "Error"`.
 * `core/lib/sui/errors.test.ts` drives the real resolver to this wording.
 */
const shortOf = (coinType: string, owner: string, available = 0n) =>
  new Error(`Insufficient balance of ${coinType} for owner ${owner}. Required: 100000000000, Available: ${available}`);

test("a creator who cannot cover their first buy is told which shortfall it is, before the coin is published", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const id = uuid(0x109);
    // The wallet covers gas, and the draft's first buy is 100 SUI. The buy
    // is the creator's own amount, so the answer says it can be lowered.
    const routes = make({ ownedBalance: async () => 2_000_000_000n });
    const draft = await finishedDraft(routes, png, id);
    const response = await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version: draft.version, step: "publish_coin", creator: KAI.wallet } }), testClient());
    const refused = await refusal(response, 409, "insufficient_first_buy");
    assert.match(String(refused.message), /Lower it or add funds/);

    // Nothing was published, so the creator has not paid for a coin they cannot launch.
    const { rows } = await admin.query<{ publication: unknown; coin_type: string | null }>("SELECT publication, coin_type FROM social_launch_drafts WHERE draft_id=$1", [id]);
    assert.deepEqual(rows.map((row) => [row.publication, row.coin_type]), [[null, null]]);

    // The creation fee cannot be lowered, so a wallet that cannot even cover
    // that is told to add SUI instead, and is told so first.
    const charged = { ...RULES, creation_fee: "50000000000" };
    const fee = make({ rules: async () => charged, ownedBalance: async () => 10_000_000_000n });
    const charged_id = uuid(0x112);
    const paid = await finishedDraft(fee, png, charged_id);
    await refusal(
      await fee.publish.POST(request(KAI.did, path(charged_id, "/publish"), { method: "POST", json: { version: paid.version, step: "publish_coin", creator: KAI.wallet } }), testClient()),
      409, "insufficient_gas",
    );
    // The fee alone is covered; the buy on top of it is not, and that is the
    // one the creator can change.
    const feeOnly = make({ rules: async () => charged, ownedBalance: async () => 60_000_000_000n });
    await refusal(
      await feeOnly.publish.POST(request(KAI.did, path(charged_id, "/publish"), { method: "POST", json: { version: paid.version, step: "publish_coin", creator: KAI.wallet } }), testClient()),
      409, "insufficient_first_buy",
    );

    // A wallet that holds it is not refused, and a balance the node cannot
    // answer never blocks a launch.
    const funded = make({ ownedBalance: async () => 102_000_000_000n });
    await ok<LaunchPublishPlan>(await funded.publish.POST(request(KAI.did, path(uuid(0x10a), "/publish"), { method: "POST", json: { version: (await finishedDraft(funded, png, uuid(0x10a))).version, step: "publish_coin", creator: KAI.wallet } }), testClient()));
    const unread = make({ ownedBalance: async () => null });
    await ok<LaunchPublishPlan>(await unread.publish.POST(request(KAI.did, path(uuid(0x10b), "/publish"), { method: "POST", json: { version: (await finishedDraft(unread, png, uuid(0x10b))).version, step: "publish_coin", creator: KAI.wallet } }), testClient()));
  }));

test("a wallet-funded launch keeps gas for the steps after this one, or is refused before the coin", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    // 50 SUI to create, 100 SUI bought: 150 SUI of the launch's own, in SUI.
    const charged = { ...RULES, creation_fee: "50000000000" };
    const own = 150_000_000_000n;
    const budget = 100_000_000n;
    /** The node prices the step it builds; the fixture pins that price. */
    const priced = async (transaction: Transaction) => {
      transaction.setGasBudget(budget);
      return { transaction: await transaction.toJSON({ supportedIntents: ["CoinWithBalance"] }), digest: DIGEST };
    };
    const wallet = (held: bigint) => make({ rules: async () => charged, ownedBalance: async () => held, preparePublication: priced });
    const first = (routes: Routes, id: string, version: number) =>
      routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version, step: "publish_coin", creator: KAI.wallet } }), testClient());

    // Enough for the launch and this step's fee, not for the two steps after
    // it: publishing now would leave a coin that cannot launch, so it is
    // refused here, where the creator has paid for nothing.
    const thin = wallet(own + budget * 2n);
    const id = uuid(0x11e);
    const draft = await finishedDraft(thin, png, id);
    const funding = await refusal(await first(thin, id, draft.version), 409, "insufficient_gas");
    assert.deepEqual(funding.funding, { kind: "gas", balance_mist: "150200000000", launch_mist: "150000000000", gas_mist: "2000000000" });
    const { rows } = await admin.query<{ publication: unknown; coin_type: string | null }>("SELECT publication, coin_type FROM social_launch_drafts WHERE draft_id=$1", [id]);
    assert.deepEqual(rows.map((row) => [row.publication, row.coin_type]), [[null, null]]);

    // Enough for all three, and the step builds.
    await ok<LaunchPublishPlan>(await first(wallet(own + 2_000_000_000n), id, draft.version));

    // The rule on mainnet today takes no creation fee, and a draft may buy
    // nothing: then the network fee is the only SUI the launch needs, and it is
    // the initial 2 SUI reserve. Nothing of the launch's own is read here, so the
    // balance is read for the fee alone.
    const reads: string[] = [];
    const bare = (held: bigint) => make({
      ownedBalance: async (_owner, coinType) => { reads.push(coinType); return held; },
      preparePublication: priced,
    });
    const free = uuid(0x121);
    const noBuy = named({ first_buy: 0 });
    const thinnest = bare(budget * 2n);
    const bareDraft = await finishedDraft(thinnest, png, free, noBuy);
    await refusal(await first(thinnest, free, bareDraft.version), 409, "insufficient_gas");
    assert.deepEqual([...new Set(reads)], [CREATE_SUI_QUOTE_TYPE]);
    await ok<LaunchPublishPlan>(await first(bare(2_000_000_000n), free, bareDraft.version));

    // Each later step reserves only the steps from it on: two at the
    // registration, one at the launch itself.
    const published = await ok<LaunchPublishPlan>(await first(bare(2_000_000_000n), free, bareDraft.version));
    assert.ok(published.steps[0]);
    const later = (routes: Routes, step: "register_currency" | "create_launch") =>
      routes.publish.POST(request(KAI.did, path(free, "/publish"), { method: "POST", json: {
        version: bareDraft.version, step, creator: KAI.wallet,
        coin: step === "register_currency" ? { coin_type: COIN, currency: { object_id: OBJECT("cc"), version: "12", digest: DIGEST } } : CREATION_COIN,
      } }), testClient());
    // `wallet` prices the launch with the charged rules (a creation fee);
    // `bare` uses the default rules (none). Registration still needs its own
    // gas. A saved registration plan is offered again without any check, so the
    // refusals come first.
    const gasShort = await refusal(await later(wallet(1n), "register_currency"), 409, "insufficient_gas");
    assert.deepEqual(gasShort.funding, { kind: "gas", balance_mist: "1", launch_mist: "0", gas_mist: "200000000" });
    await refusal(await later(bare(budget), "register_currency"), 409, "insufficient_gas");
    // A node that cannot select gas for the registration is a gas shortfall
    // too, and it still asks for none of the launch's own SUI.
    const noGasCoins = make({ rules: async () => charged, ownedBalance: async () => budget * 2n, preparePublication: async () => {
      throw new SimulationError(`Unable to perform gas selection due to insufficient SUI balance (in address balance or coins) for account ${KAI.wallet} to satisfy required budget ${budget}.`, { cause: rpcError("INVALID_ARGUMENT", "gas selection") });
    } });
    const unselectable = await refusal(await later(noGasCoins, "register_currency"), 409, "insufficient_gas");
    assert.equal((unselectable.funding as { launch_mist?: unknown } | undefined)?.launch_mist, "0");
    // Registration spends none of the creation fee, so a wallet short of it
    // still registers a coin it already published, and the launch itself is
    // still refused.
    const gasOnly = wallet(budget * 2n);
    await ok<LaunchPublishPlan>(await later(gasOnly, "register_currency"));
    await refusal(await later(gasOnly, "create_launch"), 409, "insufficient_gas");
    await ok<LaunchPublishPlan>(await later(bare(budget), "create_launch"));

    // Blast pays the network fee on a sponsored launch, so the same wallet is
    // not asked to reserve one.
    const sponsored = make({ rules: async () => charged, ownedBalance: async () => own,
      sponsorCreation: async () => {
        const transaction = new Transaction();
        transaction.setSender(KAI.wallet);
        transaction.setGasBudget(budget);
        transaction.setGasPrice(1_000n);
        transaction.setGasPayment([{ objectId: OBJECT("ab"), version: "1", digest: DIGEST }]);
        return { reservation_id: uuid(0x11f), transaction_bytes: toBase64(await transaction.build()) };
      } });
    const paid = uuid(0x120);
    const freeDraft = await finishedDraft(sponsored, png, paid);
    await ok<LaunchPublishPlan>(await sponsored.publish.POST(request(KAI.did, path(paid, "/publish"), { method: "POST", json: { version: freeDraft.version, step: "publish_coin", creator: KAI.wallet, fee: "sponsored" } }), testClient()));
  }));

test("a launch whose first buy is not SUI is checked in both coins, each with its own answer", { skip }, () =>
  withDatabase(async ({ routes: make, png }) => {
    // A USDC-quoted draft: the first buy is USDC, the creation fee is SUI.
    const charged = {
      ...RULES, creation_fee: "50000000000",
      quotes: [CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE],
      cetus_tiers: { ...RULES.cetus_tiers, [CREATE_QUOTE_TYPE]: [[200, 10_000] as [number, number]] },
    };
    const draft = { ...named({ quote_type: CREATE_QUOTE_TYPE, virtual_quote: 1_694, graduation_target: 4_800, first_buy: 100 }) };
    const reads: string[] = [];
    const balances = (held: Readonly<Record<string, bigint>>) => async (_owner: string, coinType: string) => {
      reads.push(coinType);
      return held[coinType] ?? 0n;
    };
    const id = uuid(0x113);

    // Short of the SUI fee: the fee's own answer, whatever the quote is.
    const noSui = make({ rules: async () => charged, ownedBalance: balances({ [CREATE_QUOTE_TYPE]: 100_000_000n }) });
    const saved = await finishedDraft(noSui, png, id, draft);
    await refusal(
      await noSui.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version: saved.version, step: "publish_coin", creator: KAI.wallet } }), testClient()),
      409, "insufficient_gas",
    );
    // Both coins are read, and each only once.
    assert.deepEqual([...new Set(reads)].sort(), [CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE].sort());
    assert.equal(reads.length, 2);

    // SUI covers the fee, USDC does not cover the buy: the buy's own answer,
    // which names no coin because it is not always SUI.
    const noQuote = make({ rules: async () => charged, ownedBalance: balances({ [CREATE_SUI_QUOTE_TYPE]: 60_000_000_000n }) });
    const refused = await refusal(
      await noQuote.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version: saved.version, step: "publish_coin", creator: KAI.wallet } }), testClient()),
      409, "insufficient_first_buy",
    );
    assert.doesNotMatch(String(refused.message), /SUI/);

    // Both covered, in their own coins, and the step builds.
    const funded = make({ rules: async () => charged, ownedBalance: balances({ [CREATE_SUI_QUOTE_TYPE]: 60_000_000_000n, [CREATE_QUOTE_TYPE]: 100_000_000n }) });
    await ok<LaunchPublishPlan>(await funded.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version: saved.version, step: "publish_coin", creator: KAI.wallet } }), testClient()));
  }));

test("a later step waits for the one before it, and is built anew while the building node is behind", { skip }, () =>
  withDatabase(async ({ routes: make, png }) => {
    const id = uuid(0x134);
    const { version } = await finishedDraft(make(), png, id, named({ first_buy: 0 }));
    const digests = { publish_coin: freshDigest(), register_currency: freshDigest(), create_launch: freshDigest() };
    const shown: string[] = [];
    const built: Transaction[] = [];
    /** `behind` builds are refused in the node's words for what the step before this one has just made. */
    const publish = (step: keyof typeof digests, behind: number, coin?: object) => {
      built.length = 0;
      const routes = make({
        stepShown: async (digest) => { shown.push(digest); },
        preparePublication: async (transaction) => {
          built.push(transaction);
          if (built.length <= behind) throw new SimulationError(`Object ${OBJECT("cc")} not found`, { cause: rpcError("NOT_FOUND", `Object ${OBJECT("cc")} not found`) });
          return { transaction: await transaction.toJSON({ supportedIntents: ["CoinWithBalance"] }), digest: digests[step] };
        },
      });
      return routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version, step, creator: KAI.wallet, ...(coin ? { coin } : {}) } }), testClient());
    };
    await ok<LaunchPublishPlan>(await publish("publish_coin", 0));
    assert.deepEqual(shown, [], "the first step follows nothing");

    const registration = { coin_type: COIN, currency: { object_id: OBJECT("cc"), version: "12", digest: DIGEST } };
    assert.equal((await refusal(await publish("register_currency", 99, registration), 503, "service_unavailable")).reason, "step_saved");
    const { steps } = await ok<LaunchPublishPlan>(await publish("register_currency", 1, registration));
    assert.equal(steps[0].kind, "register_currency");
    assert.deepEqual([built.length, new Set(built).size], [2, 2]);

    await ok<LaunchPublishPlan>(await publish("create_launch", 0, CREATION_COIN));
    assert.deepEqual(shown, [digests.publish_coin, digests.publish_coin, digests.register_currency]);
  }));

test("a wallet that empties mid-launch is told so, and an outage still reads as one", { skip }, () =>
  withDatabase(async ({ routes: make, png }) => {
    /** Bytes a sponsor could have answered: the route only parses and pins them. */
    async function sponsoredBytes(): Promise<string> {
      const transaction = new Transaction();
      transaction.setSender(KAI.wallet);
      transaction.setGasBudget(1_000_000n);
      transaction.setGasPrice(1_000n);
      transaction.setGasPayment([{ objectId: OBJECT("ab"), version: "1", digest: DIGEST }]);
      return toBase64(await transaction.build());
    }

    /**
     * A draft of its own whose coin is published, ready for its last step. A
     * draft keeps the fee it started with, so the first step declares it too.
     */
    async function stranded(tag: number, overrides: Partial<SocialLaunchRoutesDependencies>, firstBuy = 100): Promise<Readonly<{ routes: Routes; id: string; version: number }>> {
      const id = uuid(tag);
      const draft = await finishedDraft(make(), png, id, named({ first_buy: firstBuy }));
      // The coin's own step goes through: only the step after it is the subject.
      const publishing = make({ sponsorCreation: async () => ({ reservation_id: uuid(tag + 0x10), transaction_bytes: await sponsoredBytes() }) });
      await ok<LaunchPublishPlan>(await publishing.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version: draft.version, step: "publish_coin", creator: KAI.wallet, fee: "sponsored" } }), testClient()));
      return { routes: make({ ownedBalance: async () => 100_000_000_000n, ...overrides }), id, version: draft.version };
    }

    /** The step that spends the first buy, the one a stranded draft is stuck on. */
    const creation = (draft: Readonly<{ routes: Routes; id: string; version: number }>) =>
      draft.routes.publish.POST(request(KAI.did, path(draft.id, "/publish"), { method: "POST", json: {
        version: draft.version, step: "create_launch", creator: KAI.wallet, fee: "sponsored",
        coin: { coin_type: COIN, sealed_treasury_cap: SEALED_TREASURY_CAP, ticket: { object_id: OBJECT("7c"), version: "12", digest: DIGEST }, currency: { object_id: OBJECT("cc"), initial_shared_version: "13" } },
      } }), testClient());

    // The balance read says the wallet is funded and the build still refuses:
    // the wallet emptied in between, or the read was stale. It is the creator's
    // either way, so the refusal names the coin the SDK named.
    const sponsored = await stranded(0x10c, {
      preparePublication: () => Promise.reject(new Error("preparePublication must not run for a sponsored step")),
      sponsorCreation: () => Promise.reject(shortOf(CREATE_SUI_QUOTE_TYPE, KAI.wallet)),
    });
    // The first buy is what that SUI was for, so the answer offers lowering it.
    const refused = await refusal(await creation(sponsored), 409, "insufficient_first_buy");
    // No cause, amount or owner from the node reaches the body.
    assert.deepEqual(Object.keys(refused).sort(), ["code", "message"]);
    assert.doesNotMatch(JSON.stringify(refused), /Insufficient balance of|Required:|Available:|0x/);

    // With no first buy to lower, SUI can only be the fees, which the creator
    // funds: the same shortfall then reads as the gas one.
    const feesOnly = await stranded(0x117, { sponsorCreation: () => Promise.reject(shortOf(CREATE_SUI_QUOTE_TYPE, KAI.wallet)) }, 0);
    await refusal(await creation(feesOnly), 409, "insufficient_gas");

    // What the wallet holds says which amount it fell short of: below the
    // creation fee, which cannot be lowered, the answer is the fee's own even
    // though there is a first buy on top of it.
    const underFee = await stranded(0x118, {
      rules: async () => ({ ...RULES, creation_fee: "50000000000" }),
      ownedBalance: async () => 10_000_000_000_000n,
      sponsorCreation: () => Promise.reject(shortOf(CREATE_SUI_QUOTE_TYPE, KAI.wallet, 10_000_000_000n)),
    });
    await refusal(await creation(underFee), 409, "insufficient_gas");

    // A coin the launch does not spend, and another wallet's shortfall, are
    // not the creator's to fix: neither is reclassified.
    const foreign = await stranded(0x10d, { sponsorCreation: () => Promise.reject(shortOf(`${OBJECT("ba")}::wal::WAL`, KAI.wallet)) });
    await refusal(await creation(foreign), 503, "service_unavailable");
    const elsewhere = await stranded(0x111, { sponsorCreation: () => Promise.reject(shortOf(CREATE_SUI_QUOTE_TYPE, MIRA.wallet)) });
    await refusal(await creation(elsewhere), 503, "service_unavailable");

    // An unreachable node is an outage: it stays 503 with a Retry-After, so
    // reclassifying the shortfall is not a blanket change.
    const down = await stranded(0x10e, { sponsorCreation: () => Promise.reject(new Error("fullnode unavailable")) });
    const outage = await creation(down);
    await refusal(outage, 503, "service_unavailable");
    assert.ok(outage.headers.get("retry-after"));
  }));

const REGISTRATION = { coin_type: COIN, currency: { object_id: OBJECT("cc"), version: "12", digest: DIGEST } };
const CREATION_COIN = { coin_type: COIN, sealed_treasury_cap: SEALED_TREASURY_CAP, ticket: { object_id: OBJECT("7c"), version: "12", digest: DIGEST }, currency: { object_id: OBJECT("cc"), initial_shared_version: "13" } };

test("a creator stranded with a published coin can lower their first buy, and nothing else", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const id = uuid(0x10f);
    const routes = make();
    const draft = await finishedDraft(routes, png, id);

    // The coin is published, which freezes the draft.
    const published = await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version: draft.version, step: "publish_coin", creator: KAI.wallet } }), testClient()));
    const save = (routes: Routes, version: number, change: Partial<LaunchDraft>) =>
      routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version, draft: named(change) } }), testClient());

    // Everything on chain stays frozen.
    await refusal(await save(routes, draft.version, { name: "Pop" }), 409, "draft_published");
    await refusal(await save(routes, draft.version, { symbol: "POP", first_buy: 1 }), 409, "draft_published");
    // An amount the rules refuse is still refused, by its own answer.
    await refusal(await save(routes, draft.version, { first_buy: -1 }), 400, "invalid_request");

    // The draft it already holds is answered, not refused: a retry or a second
    // tab asking for the same thing must not loop on a 409.
    const unchanged = await ok<LaunchDraftResponse>(await save(routes, draft.version, {}));
    assert.equal(unchanged.version, draft.version);

    // The creator's own first buy may change, down to zero: the contract adds
    // no buy at all then, so a creator who cannot fund one still launches.
    const lowered = await ok<LaunchDraftResponse>(await save(routes, draft.version, { first_buy: 0 }));
    assert.equal(lowered.draft.first_buy, 0);
    assert.equal(lowered.version, draft.version + 1);
    assert.deepEqual(lowered.issues, []);

    // A tab on the old version is told the draft moved on, with the draft, so
    // it adopts it instead of asking for the stale version again.
    const stale = await refusal(await save(routes, draft.version, { first_buy: 5 }), 409, "draft_conflict");
    assert.equal((stale.draft as LaunchDraftResponse).version, lowered.version);

    // The coin's own step is kept, so it is never published twice, and it is
    // restamped to the new version, which is what the browser resumes against.
    const resumed = await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version: lowered.version, step: "publish_coin", creator: KAI.wallet } }), testClient()));
    assert.equal(resumed.version, lowered.version);
    assert.deepEqual({ ...resumed, version: published.version }, published);

    // A creation plan pinned to the old amount goes with the change on the
    // wallet fee, where it cannot be revoked and nothing expires it: the
    // launchpad consumes the coin's ticket, so only the first of those
    // transactions to land can create a launch.
    await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
      version: lowered.version, step: "create_launch", creator: KAI.wallet, coin: CREATION_COIN,
    } }), testClient()));
    const pinned = await admin.query<{ steps: Record<string, unknown> }>("SELECT publication->'steps' AS steps FROM social_launch_drafts WHERE draft_id=$1", [id]);
    assert.deepEqual(Object.keys(pinned.rows[0]!.steps).sort(), ["create_launch", "publish_coin"]);

    const revokes: boolean[] = [];
    const pending = make({ publicationStatus: async (_plan, _creator, _key, revokeUnsubmitted = false) => {
      revokes.push(revokeUnsubmitted);
      return "pending";
    } });
    const rescued = await ok<LaunchDraftResponse>(await save(pending, lowered.version, { first_buy: 2 }));
    assert.equal(rescued.draft.first_buy, 2);
    // Revoked on the creator's own action rather than waited out, the flag
    // `editAfterFailure` passes for the first step.
    assert.deepEqual(revokes, [true]);
    const left = await admin.query<{ steps: Record<string, unknown> }>("SELECT publication->'steps' AS steps FROM social_launch_drafts WHERE draft_id=$1", [id]);
    assert.deepEqual(Object.keys(left.rows[0]!.steps), ["publish_coin"]);

    // A confirmed creation is a launch: there is nothing left to edit.
    const launched = make({ publicationStatus: async () => "confirmed" });
    await ok<LaunchPublishPlan>(await launched.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
      version: rescued.version, step: "create_launch", creator: KAI.wallet, coin: CREATION_COIN,
    } }), testClient()));
    await refusal(await save(launched, rescued.version, { first_buy: 3 }), 409, "draft_published");
  }));

test("a creation plan that can still execute is never dropped under its creator", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    /** Bytes a sponsor could have answered, for a draft on the sponsored fee. */
    async function sponsoredBytes(tag: number): Promise<string> {
      const transaction = new Transaction();
      transaction.setSender(KAI.wallet);
      transaction.setGasBudget(BigInt(1_000_000 + tag));
      transaction.setGasPrice(1_000n);
      transaction.setGasPayment([{ objectId: OBJECT("ab"), version: "1", digest: DIGEST }]);
      return toBase64(await transaction.build());
    }

    /** A draft whose coin and creation plan are both stored, on `fee`. */
    async function stranded(tag: number, fee: "wallet" | "sponsored", overrides: Partial<SocialLaunchRoutesDependencies> = {}): Promise<Readonly<{ id: string; version: number }>> {
      const id = uuid(tag);
      const sponsor = { sponsorCreation: async () => ({ reservation_id: uuid(tag + 0x20), transaction_bytes: await sponsoredBytes(tag) }) };
      const routes = make({ ...sponsor, ...overrides });
      const draft = await finishedDraft(routes, png, id);
      for (const step of ["publish_coin", "create_launch"] as const) {
        await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
          version: draft.version, step, creator: KAI.wallet, fee, ...(step === "create_launch" ? { coin: CREATION_COIN } : {}),
        } }), testClient()));
      }
      return { id, version: draft.version };
    }

    const lower = (id: string, version: number, overrides: Partial<SocialLaunchRoutesDependencies>) =>
      make(overrides).draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version, draft: named({ first_buy: 1 }) } }), testClient());

    // A sponsored plan the sponsor may still submit stays, and so does the
    // amount it was built around: the creator funds the wallet instead.
    const sponsored = await stranded(0x114, "sponsored");
    await refusal(await lower(sponsored.id, sponsored.version, { publicationStatus: async () => "pending" }), 409, "draft_published");
    // Once it is spent, the same save goes through.
    await ok<LaunchDraftResponse>(await lower(sponsored.id, sponsored.version, { publicationStatus: async () => "failed" }));

    // A draft with an X fee assignment keeps its creation plan too: recording
    // its launch and its claim both read that plan's own digest.
    const assigned = uuid(0x115);
    const withX = make({ canAssignCreatorX: async () => true, resolveCreatorX: async () => "1893456789012345679" });
    const xDraft = await finishedDraft(withX, png, assigned, named({ creator_fee_recipient: "@Mira", x_handle: "PipCoin" }));
    for (const step of ["publish_coin", "create_launch"] as const) {
      await ok<LaunchPublishPlan>(await withX.publish.POST(request(KAI.did, path(assigned, "/publish"), { method: "POST", json: {
        version: xDraft.version, step, creator: KAI.wallet, ...(step === "create_launch" ? { coin: CREATION_COIN } : {}),
      } }), testClient()));
    }
    const { rows } = await admin.query<{ creator_x_subject: string | null }>("SELECT creator_x_subject FROM social_launch_drafts WHERE draft_id=$1", [assigned]);
    assert.ok(rows[0]?.creator_x_subject, "the draft has an X assignment");
    const refusedX = make({ canAssignCreatorX: async () => true, resolveCreatorX: async () => "1893456789012345679", publicationStatus: async () => "pending" });
    await refusal(
      await refusedX.draft.PUT(request(KAI.did, path(assigned), { method: "PUT", json: { version: xDraft.version, draft: named({ creator_fee_recipient: "@Mira", x_handle: "PipCoin", first_buy: 1 }) } }), testClient()),
      409, "draft_published",
    );

    // A plan the node reports failed holds no claim either, so that draft can
    // lower like any other rather than waiting for a verdict already in.
    const failedX = make({ canAssignCreatorX: async () => true, resolveCreatorX: async () => "1893456789012345679", publicationStatus: async () => "failed" });
    const loweredX = await ok<LaunchDraftResponse>(
      await failedX.draft.PUT(request(KAI.did, path(assigned), { method: "PUT", json: { version: xDraft.version, draft: named({ creator_fee_recipient: "@Mira", x_handle: "PipCoin", first_buy: 1 }) } }), testClient()),
    );
    assert.equal(loweredX.draft.first_buy, 1);

    // A creation plan saved between the status read and the change is not
    // thrown away unseen: the change is refused as a conflict instead.
    const raced = await stranded(0x116, "wallet");
    const answer = await lower(raced.id, raced.version, {
      publicationStatus: async () => {
        // A concurrent publish replaces the plan the caller just judged.
        await admin.query("UPDATE social_launch_drafts SET publication = jsonb_set(publication, '{steps,create_launch,digest}', '\"4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKj\"') WHERE draft_id=$1", [raced.id]);
        return "failed";
      },
    });
    await refusal(answer, 409, "draft_conflict");
  }));

/**
 * Lowering a first buy on a draft that already holds wallet-fee creation bytes
 * leaves the creator holding two signable launches, and nothing can take the
 * old bytes back. On chain only one can ever land: both spend the same launch
 * ticket and sealed treasury cap, so the loser dies on an object version
 * conflict. This is the server's side of that — whichever one lands, in either
 * order, the draft records the launch that exists.
 */
test("whichever of the two signable launches lands, the draft records the one that exists", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const launchId = OBJECT("1a");
    const other = OBJECT("1b");
    const dropped = make({ publicationStatus: async () => "pending", launchMemeType: async () => COIN });

    /** A wallet-fee draft whose coin and creation bytes are both stored, then its first buy lowered. */
    async function twoSignable(tag: number): Promise<Readonly<{ id: string; version: number; creation: string }>> {
      const id = uuid(tag);
      const draft = await finishedDraft(dropped, png, id);
      await ok<LaunchPublishPlan>(await dropped.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version: draft.version, step: "publish_coin", creator: KAI.wallet } }), testClient()));
      const first = await ok<LaunchPublishPlan>(await dropped.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
        version: draft.version, step: "create_launch", creator: KAI.wallet, coin: CREATION_COIN,
      } }), testClient()));
      // Nothing was reserved for it, so no budget or charge outlives the drop.
      assert.equal(first.steps[0]!.sponsorship, undefined);
      const lowered = await ok<LaunchDraftResponse>(await dropped.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version: draft.version, draft: named({ first_buy: 1 }) } }), testClient()));
      const { rows } = await admin.query<{ steps: Record<string, unknown> }>("SELECT publication->'steps' AS steps FROM social_launch_drafts WHERE draft_id=$1", [id]);
      assert.deepEqual(Object.keys(rows[0]!.steps), ["publish_coin"], "the old creation plan is no longer the draft's");
      return { id, version: lowered.version, creation: first.steps[0]!.transaction };
    }

    const record = (id: string, launch: string) =>
      dropped.published.POST(request(KAI.did, path(id, "/published"), { method: "POST", json: { launch_id: launch } }), testClient());

    // The new bytes land: the draft is recorded against that launch, once.
    const fresh = await twoSignable(0x118);
    const rebuilt = await ok<LaunchPublishPlan>(await dropped.publish.POST(request(KAI.did, path(fresh.id, "/publish"), { method: "POST", json: {
      version: fresh.version, step: "create_launch", creator: KAI.wallet, coin: CREATION_COIN,
    } }), testClient()));
    assert.notEqual(rebuilt.steps[0]!.transaction, fresh.creation, "the new amount is a different transaction");
    const recorded = await ok<LaunchDraftResponse>(await record(fresh.id, launchId));
    assert.equal(recorded.published_launch_id, launchId);
    assert.equal((await ok<LaunchDraftResponse>(await record(fresh.id, launchId))).published_launch_id, launchId);
    await refusal(await record(fresh.id, other), 409, "draft_published");

    // The old bytes land instead, with no new plan ever requested: the launch
    // is proved from the coin's own publication, not from a creation digest,
    // so the draft still records it and is not stranded.
    // A launch of its own: one launch is never recorded for two drafts.
    const staleLaunch = OBJECT("1c");
    const stale = await twoSignable(0x119);
    assert.equal((await ok<LaunchDraftResponse>(await record(stale.id, staleLaunch))).published_launch_id, staleLaunch);

    // And the same with a new plan stored that will now never confirm: the
    // digest the row holds does not decide which launch the draft became.
    const both = await twoSignable(0x11a);
    await ok<LaunchPublishPlan>(await dropped.publish.POST(request(KAI.did, path(both.id, "/publish"), { method: "POST", json: {
      version: both.version, step: "create_launch", creator: KAI.wallet, coin: CREATION_COIN,
    } }), testClient()));
    const bothLaunch = OBJECT("1d");
    const healed = await ok<LaunchDraftResponse>(await record(both.id, bothLaunch));
    assert.equal(healed.published_launch_id, bothLaunch);
    assert.equal(healed.publishing, true);
  }));

test("a step that cannot be stored gives its sponsor reservation back", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const id = uuid(0x119);
    const draft = await finishedDraft(make(), png, id);
    const revoked: Readonly<{ digest: string; revoke: boolean }>[] = [];

    /** Bytes a sponsor could have answered, for a draft that moves meanwhile. */
    const routes = make({
      sponsorCreation: async () => {
        // Another tab lowers the first buy while this step is with the sponsor,
        // so the version this plan was built for is gone before it is stored.
        await admin.query("UPDATE social_launch_drafts SET version = version + 1 WHERE draft_id=$1", [id]);
        const transaction = new Transaction();
        transaction.setSender(KAI.wallet);
        transaction.setGasBudget(1_000_000n);
        transaction.setGasPrice(1_000n);
        transaction.setGasPayment([{ objectId: OBJECT("ab"), version: "1", digest: DIGEST }]);
        return { reservation_id: uuid(0x11a), transaction_bytes: toBase64(await transaction.build()) };
      },
      publicationStatus: async (plan, _creator, _key, revokeUnsubmitted = false) => {
        revoked.push({ digest: plan.digest, revoke: revokeUnsubmitted });
        return "pending";
      },
    });

    const response = await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version: draft.version, step: "publish_coin", creator: KAI.wallet, fee: "sponsored" } }), testClient());
    await refusal(response, 409, "draft_conflict");

    // Nothing was stored, and the reservation those bytes held is released on
    // the spot rather than holding the day's sponsor budget until it expires.
    assert.deepEqual(revoked.map(({ revoke }) => revoke), [true]);
    const { rows } = await admin.query<{ publication: unknown }>("SELECT publication FROM social_launch_drafts WHERE draft_id=$1", [id]);
    assert.deepEqual(rows.map((row) => row.publication), [null]);

    // The same for a step that loses a race: another device stored this step
    // first, so these bytes are nobody's plan and their reservation goes back.
    const raced = uuid(0x11b);
    const racedDraft = await finishedDraft(make(), png, raced);
    const sponsor = (tag: number) => async () => {
      const transaction = new Transaction();
      transaction.setSender(KAI.wallet);
      transaction.setGasBudget(BigInt(2_000_000 + tag));
      transaction.setGasPrice(1_000n);
      transaction.setGasPayment([{ objectId: OBJECT("ab"), version: "1", digest: DIGEST }]);
      return { reservation_id: uuid(tag), transaction_bytes: toBase64(await transaction.build()) };
    };
    const step = (routes: Routes) => routes.publish.POST(request(KAI.did, path(raced, "/publish"), { method: "POST", json: { version: racedDraft.version, step: "publish_coin", creator: KAI.wallet, fee: "sponsored" } }), testClient());
    const released: Readonly<{ digest: string; revoke: boolean }>[] = [];
    let winner: LaunchPublishPlan | null = null;
    const loser = make({
      sponsorCreation: async () => {
        winner = await ok<LaunchPublishPlan>(await step(make({ sponsorCreation: sponsor(0x11c) })));
        return sponsor(0x11d)();
      },
      publicationStatus: async (plan, _creator, _key, revokeUnsubmitted = false) => {
        released.push({ digest: plan.digest, revoke: revokeUnsubmitted });
        return "pending";
      },
    });

    // The answer is the plan the draft holds, which is the one that was stored.
    const answer = await ok<LaunchPublishPlan>(await step(loser));
    assert.deepEqual(answer.steps[0].sponsorship?.reservation_id, winner!.steps[0].sponsorship?.reservation_id);
    assert.deepEqual(released.map(({ revoke }) => revoke), [true]);
    const stored = await admin.query<{ steps: Record<string, { digest: string }> }>("SELECT publication->'steps' AS steps FROM social_launch_drafts WHERE draft_id=$1", [raced]);
    assert.notEqual(released[0]!.digest, stored.rows[0]!.steps.publish_coin!.digest, "the released reservation is the losing one");
  }));

test("a stored step is handed back whatever the wallet holds now, and a later step prices itself", { skip }, () =>
  withDatabase(async ({ routes: make, png }) => {
    const budget = 100_000_000n;
    /** The node prices the step it builds; the fixture pins that price. */
    const priced = (gas: bigint) => async (transaction: Transaction) => {
      transaction.setGasBudget(gas);
      return { transaction: await transaction.toJSON({ supportedIntents: ["CoinWithBalance"] }), digest: DIGEST };
    };
    const wallet = (held: bigint, gas = budget) => make({ ownedBalance: async () => held, preparePublication: priced(gas) });
    const id = uuid(0x131);
    const first = (routes: Routes, version: number) =>
      routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version, step: "publish_coin", creator: KAI.wallet } }), testClient());

    const funded = wallet(2_000_000_000n);
    const draft = await finishedDraft(funded, png, id, named({ first_buy: 0 }));
    const stored = await ok<LaunchPublishPlan>(await first(funded, draft.version));
    // The same request again gets the bytes the draft holds, not a second plan.
    assert.deepEqual(await ok<LaunchPublishPlan>(await first(funded, draft.version)), stored);

    // The wallet has been emptied since, and the bytes come back anyway. What
    // the launch costs is weighed where a plan is built. A plan the server
    // cannot see on chain may still have landed, so refusing to hand it back
    // would leave a creator who has paid for their coin with no way to finish
    // it; a plan that truly cannot pay is refused by Sui, which costs gas.
    assert.deepEqual(await ok<LaunchPublishPlan>(await first(wallet(0n), draft.version)), stored);

    // The registration prices itself five times higher than the publish. No
    // reserve taken before the coin existed could have known that: this step's
    // inputs are the publish's outputs. What is left is the creator's own
    // refusal, at the step that is short, not a 503.
    const later = (routes: Routes) =>
      routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
        version: draft.version, step: "register_currency", creator: KAI.wallet,
        coin: { coin_type: COIN, currency: { object_id: OBJECT("cc"), version: "12", digest: DIGEST } },
      } }), testClient());
    await refusal(await later(wallet(budget * 3n, budget * 5n)), 409, "insufficient_gas");
    await ok<LaunchPublishPlan>(await later(wallet(budget * 10n, budget * 5n)));

    // A first buy is weighed the same way: priced at the build, where nothing
    // has been paid for yet, and never again once the bytes are the draft's.
    const buying = uuid(0x132);
    const buy = 100_000_000_000n;
    const held = (balance: bigint) => make({ ownedBalance: async () => balance, preparePublication: priced(budget) });
    const rich = held(buy + 2_000_000_000n);
    const buyer = await finishedDraft(rich, png, buying, named({ first_buy: 100 }));
    const publish = (routes: Routes) =>
      routes.publish.POST(request(KAI.did, path(buying, "/publish"), { method: "POST", json: { version: buyer.version, step: "publish_coin", creator: KAI.wallet } }), testClient());
    await refusal(await publish(held(buy / 2n)), 409, "insufficient_first_buy");
    const bought = await ok<LaunchPublishPlan>(await publish(rich));
    assert.deepEqual(await ok<LaunchPublishPlan>(await publish(held(buy / 2n))), bought);
  }));

for (const full of [false, true]) test(`prepayment is pinned, resumed and refunded only once (quota filled during signing=${full})`, { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const id = uuid(0x10f);
    const [ORIGINAL, PUBLICATION, REFUND] = [freshDigest(), freshDigest(), freshDigest()];
    const terms = { worker: MIRA.wallet, fee_mist: "3000000000" };
    let paid = false;
    let failed = false;
    let expired = false;
    let prepares = 0;
    const executions: string[] = [];
    const publisher: NonNullable<SocialLaunchRoutesDependencies["postQuantumPublisher"]> = {
      terms,
      treasury: OBJECT("7a"),
      async prepare(transaction) {
        const refund = transaction.getData().commands.some(c => c.MoveCall?.function === "send_funds");
        if (refund) {
          const address = transaction.getData().commands.find(c => c.MoveCall?.function === "send_funds")!.MoveCall!.arguments[1]!;
          assert.equal(address.$kind, "Input");
          assert.equal(bcs.Address.parse(Buffer.from(transaction.getData().inputs[address.Input]!.Pure!.bytes, "base64")), KAI.wallet);
        }
        if (refund) return { digest: REFUND, transaction: "{}" };
        return { digest: ++prepares === 1 ? ORIGINAL : PUBLICATION, transaction: await transaction.toJSON() };
      },
      async read(digest) {
        if ((digest === DIGEST && paid) || (digest === REFUND && executions.includes(REFUND))) return { $kind: "Transaction", Transaction: { digest } } as never;
        if (digest === PUBLICATION && failed) return { $kind: "FailedTransaction", FailedTransaction: { digest } } as never;
        return null;
      },
      async shown() {},
      async expiredWithoutExecution({ digest }) { return digest === ORIGINAL && expired; },
      async execute({ digest }) {
        executions.push(digest);
        if (digest === PUBLICATION) throw new Error("ambiguous response");
        if (full) throw new Error("lost refund acknowledgement");
        return { digest } as never;
      },
    };
    let price = terms.fee_mist;
    const routes = make({ postQuantumPublisher: publisher, requirePrepayment: true, postQuantumTerms: async ({ worker }) => ({ worker, fee_mist: price }) });
    const draft = await finishedDraft(routes, png, id, named({ first_buy: 0 }));
    const attempt = (prepay = true) => routes.publish.POST(request(KAI.did, path(id, "/publish"), {
      method: "POST", json: { version: draft.version, step: "post_quantum", creator: KAI.wallet, post_quantum: terms, prepay },
    }), testClient());
    /** The refund's end: an editable draft, both digests kept, and the slot back only when one was taken. */
    const unwound = async (quota: object[], worker: string) => {
      const stale = (await refusal(await attempt(), 409, "draft_conflict")).draft as LaunchDraftResponse;
      assert.deepEqual([stale.version, stale.publishing], [draft.version + 1, false]);
      assert.deepEqual((await admin.query("SELECT used, accounts FROM social_launch_post_quantum_quota")).rows, quota);
      assert.deepEqual((await history(admin, id)).filter((row) => row.reason === "refunded").map((row) => [row.digest, row.outcome]).sort(), [[DIGEST, "void"], [PUBLICATION, worker]].sort());
    };
    await refusal(await attempt(false), 409, "publish_unavailable");
    price = "1000000000";
    const cheaper = await refusal(await attempt(), 409, "price_changed");
    assert.deepEqual(cheaper.post_quantum, { worker: MIRA.wallet, fee_mist: "1000000000" });
    price = terms.fee_mist;
    const initial = await ok<{ payment: { digest: string; transaction: string } }>(await attempt());
    assert.equal(initial.payment.digest, DIGEST);
    price = "5000000000";
    const tx = Transaction.from(initial.payment.transaction).getData();
    assert.equal(tx.sender, KAI.wallet);
    assert.ok(tx.commands.some(c => c.$Intent?.name === "CoinWithBalance" && String(c.$Intent.data.balance) === terms.fee_mist));
    assert.deepEqual(await ok(await attempt()), initial);
    assert.deepEqual(executions, []);
    assert.deepEqual((await admin.query("SELECT used FROM social_launch_post_quantum_quota")).rows, []);
    expired = true;
    assert.deepEqual(await ok(await attempt()), initial, "a valid payment survives worker expiry");
    assert.equal(prepares, 2);
    if (full) await admin.query("INSERT INTO social_launch_post_quantum_quota (utc_day, used, accounts) VALUES ((now() AT TIME ZONE 'UTC')::date, 10, '{}')");
    paid = true;
    const lost = await attempt();
    assert.ok(lost.status >= 400);
    if (full) {
      assert.deepEqual(executions, [REFUND]);
      assert.deepEqual(await ok(await attempt()), { refunded: true });
      assert.deepEqual(executions, [REFUND]);
      await unwound([{ used: 10, accounts: {} }], "open");
      return;
    }
    assert.deepEqual(executions, [PUBLICATION]);
    assert.deepEqual((await admin.query("SELECT used FROM social_launch_post_quantum_quota")).rows, [{ used: 1 }]);
    failed = true;
    await admin.query("UPDATE social_launch_drafts SET updated_at = now() - interval '2 minutes' WHERE draft_id=$1", [id]);
    await recoverPrepayments({ transaction: (run, options) => withTransaction(admin, tx => run(tx.forModule("social"), tx), options) }, publisher, DEPLOYMENT, async () => true);
    assert.deepEqual(executions, [PUBLICATION, REFUND]);
    await unwound([{ used: 0, accounts: { [KAI.id]: 0 } }], "void");
    assert.deepEqual(executions, [PUBLICATION, REFUND]);
  }));

test("a launch keeps the fee agreed when its coin was published, whatever the price becomes", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const treasury = OBJECT("7a");
    let price = 2_000_000_000n;
    const routes = make({ launchFee: { treasury, currentMist: async () => price }, ownedBalance: async () => 10_000_000_000n });
    const asks = `&${LAUNCH_FEE_CAPABILITY}=1`;
    const coin = { coin_type: COIN, sealed_treasury_cap: SEALED_TREASURY_CAP, ticket: { object_id: OBJECT("7c"), version: "12", digest: DIGEST }, currency: { object_id: OBJECT("cc"), initial_shared_version: "13" } };
    const registration = { coin_type: COIN, currency: { object_id: OBJECT("cc"), version: "12", digest: DIGEST } };
    const started = async (id: string) => {
      const { version } = await finishedDraft(routes, png, id, named({ first_buy: 0 }));
      const publish = (json: Record<string, unknown>) =>
        routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: { version, creator: KAI.wallet, ...json } }), testClient());
      const shown = async (query = asks) => {
        const { launch_fee, rules } = await ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, path(id) + query), testClient()));
        return [launch_fee, rules.creation_fee];
      };
      const paid = async (json: Record<string, unknown> = {}) => {
        const { commands: built, inputs } = commands(await ok<LaunchPublishPlan>(await publish({ step: "create_launch", coin, ...json })));
        const to = JSON.stringify(inputs).includes(toBase64(bcs.Address.serialize(treasury).toBytes()));
        return [to, built.flatMap((command) => command.$Intent ? [String(command.$Intent.data.balance)] : []).filter((amount) => amount !== "0")];
      };
      return { version, publish, shown, paid };
    };

    const priced = await started(uuid(0x150));
    assert.deepEqual(await priced.shown(), ["2000000000", "2000000000"]);
    assert.deepEqual(await priced.shown(""), [undefined, "0"], "a page that does not ask is shown what it pays: nothing");
    price = 3_000_000_000n;
    const stale = await refusal(await priced.publish({ step: "publish_coin", launch_fee: "2000000000" }), 409, "price_changed");
    assert.equal(stale.launch_fee, "3000000000");
    await ok<LaunchPublishPlan>(await priced.publish({ step: "publish_coin", launch_fee: "3000000000" }));
    price = 9_000_000_000n;
    assert.deepEqual(await priced.shown(), ["3000000000", "3000000000"]);
    assert.deepEqual(await priced.shown(""), [undefined, "3000000000"]);
    await ok<LaunchPublishPlan>(await priced.publish({ step: "register_currency", coin: registration }));
    const other = await refusal(await priced.publish({ step: "create_launch", coin, launch_fee: "9000000000" }), 409, "price_changed");
    assert.equal(other.launch_fee, "3000000000");
    // A tab from before the fee, open since the draft was free, may never have shown it.
    await refusal(await priced.publish({ step: "create_launch", coin }), 409, "price_changed");
    assert.deepEqual(await priced.paid({ launch_fee: "3000000000" }), [true, ["3000000000"]]);
    await refusal(await priced.publish({ step: "create_launch", coin }), 409, "price_changed");
    // A server without its treasury setting still shows the agreed fee, and hands out no bytes for it.
    const unset = make({ ownedBalance: async () => 10_000_000_000n });
    const pricedPath = path(uuid(0x150));
    assert.equal((await ok<LaunchDraftResponse>(await unset.draft.GET(request(KAI.did, pricedPath + asks), testClient()))).launch_fee, "3000000000");
    await refusal(await unset.publish.POST(request(KAI.did, path(uuid(0x150), "/publish"), { method: "POST", json: {
      version: priced.version, creator: KAI.wallet, step: "create_launch", coin, launch_fee: "3000000000",
    } }), testClient()), 409, "publish_unavailable");
    // A changed first buy builds the creation again, still at the agreed fee.
    const edited = await ok<LaunchDraftResponse>(await routes.draft.PUT(request(KAI.did, pricedPath, { method: "PUT", json: { version: priced.version, draft: named({ first_buy: 1 }) } }), testClient()));
    const [toTreasury, amounts] = await priced.paid({ launch_fee: "3000000000", version: edited.version });
    assert.ok(toTreasury && (amounts as string[]).includes("3000000000") && (amounts as string[]).length === 2, `the fee and the first buy, not ${String(amounts)}`);

    // Begun by a page from before the fee: it stays free, also for a page that knows of it.
    const older = await started(uuid(0x151));
    await ok<LaunchPublishPlan>(await older.publish({ step: "publish_coin" }));
    assert.deepEqual(await older.shown(), ["0", "0"]);
    await ok<LaunchPublishPlan>(await older.publish({ step: "register_currency", coin: registration }));
    assert.deepEqual(await older.paid({ launch_fee: "0" }), [false, []]);

    // Two tabs publish one coin at once, each past the checks above before the other is stored: only one price can win.
    const racedId = uuid(0x152);
    const { version } = await finishedDraft(routes, png, racedId, named({ first_buy: 0 }));
    const plan: LaunchPublishPlan = { draft_id: racedId, version, deployment_fingerprint: deploymentFingerprint(DEPLOYMENT), launchpad_original_package_id: launchpadDeployment(DEPLOYMENT).originalPackageId,
      core_original_package_id: DEPLOYMENT.packages.core.originalPackageId, steps: [{ kind: "publish_coin", transaction: "{}" }] };
    const save = (price: { launchFeeMist?: string }) => withTransaction(admin, (tx) =>
      saveLaunchPublication(tx.forModule("social"), KAI.id, racedId, version, KAI.wallet, "wallet", "publish_coin", { digest: DIGEST, plan }, null, null, price));
    await save({ launchFeeMist: "4000000000" });
    await assert.rejects(save({}), { code: "price_changed" });
    assert.equal((await save({ launchFeeMist: "4000000000" })).digest, DIGEST);
  }));

test("a Blast wallet pays its first buy from another coin; other steps and wallets cannot, and an expired, unrouted or aborted plan is replaced", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const usdc = normalizeStructTag(CREATE_QUOTE_TYPE);
    const sui = normalizeStructTag(CREATE_SUI_QUOTE_TYPE);
    const wal = normalizeStructTag(`0x${"a".repeat(64)}::wal::WAL`);
    const rules = { ...RULES, quotes: [CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE], cetus_tiers: { ...RULES.cetus_tiers, [CREATE_QUOTE_TYPE]: [[200, 10_000] as [number, number]] } };
    const key = tradeQuoteKey("social-launch-routed-test-pepper-0123456789");
    let now = Date.now();
    let blast: string | null = KAI.wallet;
    const balances: Record<string, bigint> = {};
    // A fresh chain per read, so each one sees the balances as the test has set them.
    let chain = launchTradeChain();
    const currentChain = () => (chain = launchTradeChain({ balances: { ...balances } }));
    const quoteId = async (inCoin = wal, cheaperBps = 0n) => {
      const quote = await routedQuote({ accountId: KAI.id, sender: KAI.wallet, inCoin, outCoin: usdc, minOut: 100_000_000n, issuedAtMs: now });
      const amountIn = quote.amountIn * (10_000n - cheaperBps) / 10_000n;
      return sealTradeQuote(key, { ...quote, amountIn, route: { ...quote.route, amountIn } });
    };
    const sponsoredKinds: Transaction[] = [];
    let otherTab: (() => Promise<void>) | null = null;
    const validBefore: (number | undefined)[] = [];
    const statusAsks: boolean[] = [];
    let revocable = true;
    let aborted = false;
    let reservations = 0;
    let live = { version: "12", owner: KAI.wallet };
    const budget = 100_000_000n;
    const routes = make({
      rules: async () => rules,
      routedPayment: { router: () => replayRouter(undefined, TEST_BLAST_FEE).router, quoteKey: () => key, blastWallet: async () => blast, now: () => now, chain: currentChain },
      // What the test has set, and unknown otherwise: an unknown balance never blocks a step.
      ownedBalance: async (owner, coinType) => balances[balanceKey(owner, coinType)] ?? null,
      ownedObjectRefs: async (ids) => ids.map((objectId) => ({ object_id: objectId, version: live.version, digest: DIGEST, owner: live.owner })),
      async sponsorCreation({ sender, transaction, validBeforeMs }) {
        const first = otherTab;
        otherTab = null;
        await first?.();
        sponsoredKinds.push(transaction);
        validBefore.push(validBeforeMs);
        const cosigned = new Transaction();
        cosigned.setSender(sender);
        cosigned.setGasOwner(MIRA.wallet);
        cosigned.setGasPrice(1_000 + reservations);
        cosigned.setGasBudget(1_000_000n);
        cosigned.setGasPayment([{ objectId: OBJECT("f1"), version: "7", digest: DIGEST }]);
        return { reservation_id: uuid(0x900 + ++reservations), transaction_bytes: toBase64(await cosigned.build()) };
      },
      // The production mapping for a sponsored plan nobody submitted: revoking it fails it.
      // One that executed and aborted on chain is failed whatever is asked.
      publicationStatus: async (_saved, _creator, _accountKey, revoke = false) => {
        statusAsks.push(revoke);
        return aborted || (revoke && revocable) ? "failed" : "pending";
      },
      preparePublication: async (transaction) => {
        transaction.setGasBudget(budget);
        return { transaction: await transaction.toJSON({ supportedIntents: ["CoinWithBalance"] }), digest: DIGEST };
      },
    });
    const coin = { coin_type: COIN, sealed_treasury_cap: SEALED_TREASURY_CAP, ticket: { object_id: OBJECT("7c"), version: "12", digest: DIGEST }, currency: { object_id: OBJECT("cc"), initial_shared_version: "13" } };
    const registration = { coin_type: COIN, currency: { object_id: OBJECT("cc"), version: "12", digest: DIGEST } };
    const quoted = await routedQuote({ accountId: KAI.id, sender: KAI.wallet, inCoin: wal, outCoin: usdc, minOut: 100_000_000n, issuedAtMs: now });

    const id = uuid(0x140);
    const draft = await finishedDraft(routes, png, id, named({ quote_type: CREATE_QUOTE_TYPE, first_buy: 100 }));
    const publish = (json: Record<string, unknown>) => routes.publish.POST(request(KAI.did, path(id, "/publish"), {
      method: "POST", json: { version: draft.version, creator: KAI.wallet, fee: "sponsored", ...json },
    }), testClient());

    // publish_coin weighs the quote's input instead of the quote coin the wallet does not hold, with figures when short.
    balances[balanceKey(KAI.wallet, usdc)] = 0n;
    await refusal(await publish({ step: "publish_coin" }), 409, "insufficient_first_buy");
    const short = await refusal(await publish({ step: "publish_coin", first_buy_quote_id: await quoteId() }), 409, "insufficient_first_buy");
    assert.deepEqual([short.payment_coin, short.required_atoms, short.available_atoms], [wal, String(quoted.amountIn), "0"]);
    balances[balanceKey(KAI.wallet, wal)] = quoted.amountIn - 1n;
    const shortBy = await refusal(await publish({ step: "publish_coin", first_buy_quote_id: await quoteId() }), 409, "insufficient_first_buy");
    assert.deepEqual([shortBy.required_atoms, shortBy.available_atoms], [String(quoted.amountIn), String(quoted.amountIn - 1n)]);
    balances[balanceKey(KAI.wallet, wal)] = quoted.amountIn;
    await ok<LaunchPublishPlan>(await publish({ step: "publish_coin", first_buy_quote_id: await quoteId() }));
    const publishStep = (await admin.query<{ step: { routeExpiresAtMs?: number } }>("SELECT publication->'steps'->'publish_coin' AS step FROM social_launch_drafts WHERE draft_id=$1", [id])).rows[0]!.step;
    assert.equal(publishStep.routeExpiresAtMs, undefined, "publish_coin swaps nothing and stores no expiry");
    await refusal(await publish({ step: "register_currency", coin: registration, fee_quote_id: await quoteId() }), 400, "invalid_request");
    await ok<LaunchPublishPlan>(await publish({ step: "register_currency", coin: registration }));

    // Another wallet of the account, or none, cannot route.
    blast = MIRA.wallet;
    const external = await refusal(await publish({ step: "create_launch", coin, first_buy_quote_id: await quoteId() }), 400, "invalid_request");
    assert.deepEqual([external.field, external.reason], ["creator", "blast_wallet_only"]);
    blast = KAI.wallet;

    // A plan built without quotes is never the answer to a routed request: once it cannot be revoked, the request is refused.
    balances[balanceKey(KAI.wallet, usdc)] = 100_000_000n;
    // Nor when another tab stores it while the routed one is being built.
    let unrouted!: LaunchPublishPlan;
    otherTab = async () => { unrouted = await ok<LaunchPublishPlan>(await publish({ step: "create_launch", coin })); };
    const beaten = await refusal(await publish({ step: "create_launch", coin, first_buy_quote_id: await quoteId() }), 400, "invalid_request");
    assert.deepEqual([beaten.field, beaten.reason], ["first_buy_quote_id", "plan_already_built"]);
    balances[balanceKey(KAI.wallet, usdc)] = 0n;
    revocable = false;
    statusAsks.length = 0;
    const built = await refusal(await publish({ step: "create_launch", coin, first_buy_quote_id: await quoteId() }), 400, "invalid_request");
    assert.deepEqual([built.field, built.reason, statusAsks], ["first_buy_quote_id", "plan_already_built", [true]]);
    assert.deepEqual(await ok<LaunchPublishPlan>(await publish({ step: "create_launch", coin })), unrouted);
    revocable = true;

    // Revocable, it is replaced by the routed plan, whose reservation ends shortly after its quote.
    statusAsks.length = 0;
    const first = await ok<LaunchPublishPlan>(await publish({ step: "create_launch", coin, first_buy_quote_id: await quoteId() }));
    assert.deepEqual(statusAsks, [true]);
    assert.notEqual(first.steps[0].sponsorship?.reservation_id, unrouted.steps[0].sponsorship?.reservation_id);
    assert.equal(validBefore.at(-1), now + 20_000 + 5_000);
    const firstReservation = first.steps[0].sponsorship?.reservation_id;
    const sponsored = sponsoredKinds.at(-1)!.getData();
    assert.ok(sponsored.commands.some((command) => command.MoveCall?.function === "confirm_swap_v3"), "the swap is in the sponsored transaction");
    assert.ok(sponsored.commands.some((command) => command.MoveCall?.module === "launch" && command.MoveCall.function === "buy"));
    assert.ok(!JSON.stringify(sponsored.commands, (_, value: unknown) => typeof value === "bigint" ? String(value) : value).includes("GasCoin"));
    assert.ok(chain.log.some((entry) => entry.kind === "simulate"), "the whole step was dry-run before it was sponsored");
    const storedStep = async () => (await admin.query<{ step: { digest: string; routeExpiresAtMs?: number; payments?: unknown; plan: LaunchPublishPlan } }>(
      "SELECT publication->'steps'->'create_launch' AS step FROM social_launch_drafts WHERE draft_id=$1", [id])).rows[0]!.step;
    assert.equal((await storedStep()).routeExpiresAtMs, now + 20_000);

    // Before its quote expires the plan is the answer to another quote from the same coin, and nothing is revoked.
    statusAsks.length = 0;
    assert.deepEqual(await ok<LaunchPublishPlan>(await publish({ step: "create_launch", coin, first_buy_quote_id: await quoteId() })), first);
    assert.deepEqual(statusAsks, [false]);

    // Nor for a price that moved a little.
    assert.deepEqual(await ok<LaunchPublishPlan>(await publish({ step: "create_launch", coin, first_buy_quote_id: await quoteId(wal, 200n) })), first);

    // A request that pays another way, or clearly less, is never handed it: refused while it may still be sent, in either direction.
    revocable = false;
    for (const other of [{}, { first_buy_quote_id: await quoteId(sui) }, { first_buy_quote_id: await quoteId(wal, 400n) }]) {
      const swapped = await refusal(await publish({ step: "create_launch", coin, ...other }), 400, "invalid_request");
      assert.deepEqual([swapped.field, swapped.reason], ["first_buy_quote_id", "plan_already_built"]);
    }
    assert.deepEqual((await storedStep()).payments, [null, { coin: wal, atoms: String(quoted.amountIn) }]);
    // A swap an older server stored does not say what it pays with.
    await admin.query("UPDATE social_launch_drafts SET publication = publication #- '{steps,create_launch,payments}' WHERE draft_id=$1", [id]);
    for (const other of [{}, { first_buy_quote_id: await quoteId() }]) {
      assert.equal((await refusal(await publish({ step: "create_launch", coin, ...other }), 400, "invalid_request")).reason, "plan_already_built");
    }
    revocable = true;

    // After it, the unsubmitted plan is revoked and a fresh quote builds the next one.
    now += 21_000;
    statusAsks.length = 0;
    const next = await ok<LaunchPublishPlan>(await publish({ step: "create_launch", coin, first_buy_quote_id: await quoteId() }));
    assert.deepEqual(statusAsks, [true]);
    assert.notEqual(next.steps[0].sponsorship?.reservation_id, firstReservation);
    assert.equal((await storedStep()).routeExpiresAtMs, now + 20_000);
    assert.equal((await storedStep()).plan.steps[0].sponsorship?.reservation_id, next.steps[0].sponsorship?.reservation_id);

    // It executes and aborts on chain (the swap's minimum): the ticket and sealed cap moved to new versions.
    // The client still names the published references; the next plan is built on the live ones.
    aborted = true;
    live = { version: "15", owner: KAI.wallet };
    const ownedInput = (objectId: string) => sponsoredKinds.at(-1)!.getData().inputs.find((input) => input.Object?.ImmOrOwnedObject?.objectId === objectId)?.Object?.ImmOrOwnedObject;
    assert.equal(ownedInput(coin.ticket.object_id)?.version, "12");
    const retried = await ok<LaunchPublishPlan>(await publish({ step: "create_launch", coin, first_buy_quote_id: await quoteId() }));
    assert.notEqual(retried.steps[0].sponsorship?.reservation_id, next.steps[0].sponsorship?.reservation_id);
    assert.equal(ownedInput(coin.ticket.object_id)?.version, "15");
    assert.equal(ownedInput(SEALED_TREASURY_CAP.object_id)?.version, "15");
    // A ticket the creator no longer holds builds nothing.
    live = { version: "16", owner: MIRA.wallet };
    const moved = await refusal(await publish({ step: "create_launch", coin, first_buy_quote_id: await quoteId() }), 400, "invalid_request");
    assert.deepEqual([moved.field, moved.reason], ["coin", "not_owned"]);
    live = { version: "15", owner: KAI.wallet };
    aborted = false;

    // A quote that swaps SUI never takes the wallet below the fee reserve, even when Blast pays the gas.
    const reserveId = uuid(0x142);
    const reserveDraft = await finishedDraft(routes, png, reserveId, named({ quote_type: CREATE_QUOTE_TYPE, first_buy: 100 }));
    const reservePublish = (json: Record<string, unknown>) => routes.publish.POST(request(KAI.did, path(reserveId, "/publish"), {
      method: "POST", json: { version: reserveDraft.version, creator: KAI.wallet, fee: "sponsored", ...json },
    }), testClient());
    const fromSui = await routedQuote({ accountId: KAI.id, sender: KAI.wallet, inCoin: sui, outCoin: usdc, minOut: 100_000_000n, issuedAtMs: now });
    balances[balanceKey(KAI.wallet, sui)] = fromSui.amountIn + SUI_FEE_RESERVE_ATOMS - 1n;
    const reserved = await refusal(await reservePublish({ step: "publish_coin", first_buy_quote_id: await quoteId(sui) }), 409, "insufficient_gas");
    assert.deepEqual(reserved.funding, { kind: "gas", balance_mist: String(fromSui.amountIn + SUI_FEE_RESERVE_ATOMS - 1n), gas_mist: String(SUI_FEE_RESERVE_ATOMS), launch_mist: String(fromSui.amountIn) });
    balances[balanceKey(KAI.wallet, sui)] = fromSui.amountIn + SUI_FEE_RESERVE_ATOMS;
    await ok<LaunchPublishPlan>(await reservePublish({ step: "publish_coin", first_buy_quote_id: await quoteId(sui) }));

    // A wallet-paid creation that routes from SUI keeps that SUI and the step's gas.
    delete balances[balanceKey(KAI.wallet, sui)];
    const walletId = uuid(0x141);
    const walletDraft = await finishedDraft(routes, png, walletId, named({ quote_type: CREATE_QUOTE_TYPE, first_buy: 100 }));
    const walletPublish = (json: Record<string, unknown>) => routes.publish.POST(request(KAI.did, path(walletId, "/publish"), {
      method: "POST", json: { version: walletDraft.version, creator: KAI.wallet, fee: "wallet", ...json },
    }), testClient());
    balances[balanceKey(KAI.wallet, usdc)] = 100_000_000n;
    await ok<LaunchPublishPlan>(await walletPublish({ step: "publish_coin" }));
    await ok<LaunchPublishPlan>(await walletPublish({ step: "register_currency", coin: registration }));
    balances[balanceKey(KAI.wallet, sui)] = fromSui.amountIn + budget - 1n;
    await refusal(await walletPublish({ step: "create_launch", coin, first_buy_quote_id: await quoteId(sui) }), 409, "insufficient_gas");
    balances[balanceKey(KAI.wallet, sui)] = fromSui.amountIn + budget;
    const paid = await ok<LaunchPublishPlan>(await walletPublish({ step: "create_launch", coin, first_buy_quote_id: await quoteId(sui) }));
    assert.equal(paid.steps[0].sponsorship, undefined);
    // Paid directly instead, the unsubmitted swap is replaced: the creator signs what they reviewed.
    const direct = await ok<LaunchPublishPlan>(await walletPublish({ step: "create_launch", coin }));
    assert.notDeepEqual(direct, paid);
    assert.deepEqual(await ok<LaunchPublishPlan>(await walletPublish({ step: "create_launch", coin })), direct);

    // A wallet-paid launch whose fees go to an X account keeps its creation digest, so it cannot route.
    const xId = uuid(0x143);
    const xDraft = await finishedDraft(routes, png, xId, named({ quote_type: CREATE_QUOTE_TYPE, first_buy: 100, creator_fee_recipient: "@Mira", x_handle: "PipCoin" }));
    const x = await refusal(await routes.publish.POST(request(KAI.did, path(xId, "/publish"), {
      method: "POST", json: { version: xDraft.version, creator: KAI.wallet, fee: "wallet", step: "publish_coin", first_buy_quote_id: await quoteId() },
    }), testClient()), 400, "invalid_request");
    assert.deepEqual([x.field, x.reason], ["first_buy_quote_id", "wallet_fee_needs_digest"]);
  }));

/*
 * Superseded digests (0218, record-only). The fixture's `preparePublication`
 * answers one `DIGEST` for every plan, and the history is keyed by digest, so
 * these tests build plans with a distinct digest each.
 */
let digestSeed = 0;
const freshDigest = () => toBase58(createHash("sha256").update(`superseded-${++digestSeed}`).digest());
const distinctDigests: Partial<SocialLaunchRoutesDependencies> = {
  preparePublication: async (transaction) => ({ transaction: await transaction.toJSON({ supportedIntents: ["CoinWithBalance"] }), digest: freshDigest() }),
};

/** The web runtime's transactions over its own pool, as a background pass gets them. */
const webWrites = (web: Pool): Parameters<typeof sweepSupersededPlans>[0] => ({
  transaction: (run, options) => withTransaction(web, (tx) => run(tx.forModule("social"), tx), options),
});

type HistoryRow = Readonly<{
  digest: string; step: string; creator: string; fee: string; reason: string; outcome: string; figures: Record<string, unknown> | null;
  fence: Record<string, unknown> | null; reservation_id: string | null; plan_version: number; settled: boolean; wait_s: number | null; account_id: string;
}>;

/** A draft's superseded rows, oldest first, with each one's next check as seconds after it was recorded. */
async function history(admin: Pool, draftId: string): Promise<HistoryRow[]> {
  const { rows } = await admin.query<HistoryRow>(`SELECT digest, step, creator, fee, reason, outcome, figures, fence, reservation_id::text, plan_version,
      settled_at IS NOT NULL AS settled, round(extract(epoch FROM next_check_at - superseded_at))::int AS wait_s, account_id::text
    FROM social_launch_superseded_plans WHERE draft_id = $1 ORDER BY superseded_at, digest`, [draftId]);
  return rows;
}

async function storedDigest(admin: Pool, draftId: string, step: string): Promise<string | null> {
  return (await admin.query<{ digest: string | null }>("SELECT publication #>> ARRAY['steps', $2, 'digest'] AS digest FROM social_launch_drafts WHERE draft_id = $1", [draftId, step])).rows[0]!.digest;
}

/** A row as the backfill or an older write left it, for the cap and the sweep to meet. */
async function seedSuperseded(admin: Pool, row: Readonly<{ draftId: string; digest?: string; step?: string; outcome?: string; reason?: string; fee?: string; ageSeconds?: number; due?: boolean; fence?: object | null; landed?: object }>): Promise<string> {
  const digest = row.digest ?? freshDigest();
  const outcome = row.outcome ?? "open";
  await admin.query(`INSERT INTO social_launch_superseded_plans (digest, draft_id, account_id, step, creator, reason, plan_version,
      deployment_fingerprint, launchpad_original_package_id, core_original_package_id, fence, outcome, superseded_at, settled_at, next_check_at, fee, landed)
    VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8, $9, $10::jsonb, $11, now() - make_interval(secs => $12),
      CASE WHEN $11 = 'open' THEN NULL ELSE now() - make_interval(secs => $12) END, CASE WHEN $13 THEN now() - interval '1 second' END, $14, $15::jsonb)`, [
    digest, row.draftId, KAI.id, row.step ?? "create_launch", KAI.wallet, row.reason ?? "first_buy_changed", deploymentFingerprint(DEPLOYMENT),
    launchpadDeployment(DEPLOYMENT).originalPackageId, DEPLOYMENT.packages.core.originalPackageId,
    row.fence === undefined ? JSON.stringify({ gas_owner: KAI.wallet, gas: [], min_epoch: null, max_epoch: null }) : row.fence === null ? null : JSON.stringify(row.fence),
    outcome, row.ageSeconds ?? 0, row.due ?? false, row.fee ?? "wallet", row.landed ? JSON.stringify(row.landed) : null,
  ]);
  return digest;
}

test("every digest a draft lets go of while it may still land is recorded by the write that drops it", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    let status: "pending" | "failed" | "confirmed" = "pending";
    const routes = make({ ...distinctDigests, publicationStatus: async () => status });
    const id = uuid(0x1a0);
    const draft = await finishedDraft(routes, png, id);
    const publish = async (draftId: string, version: number, step: "publish_coin" | "create_launch") => ok<LaunchPublishPlan>(await routes.publish.POST(
      request(KAI.did, path(draftId, "/publish"), { method: "POST", json: { version, step, creator: KAI.wallet, ...(step === "create_launch" ? { coin: CREATION_COIN } : {}) } }), testClient()));
    const save = async (version: number, first_buy: number) => ok<LaunchDraftResponse>(await routes.draft.PUT(
      request(KAI.did, path(id), { method: "PUT", json: { version, draft: named({ first_buy }) } }), testClient()));
    const figures = (first_buy: number) => ({ first_buy, quote_type: CREATE_SUI_QUOTE_TYPE, routed: false, venue: "cetus", pool_fee: 10_000 });

    // A wallet-fee creation dropped by a first-buy change may still land: open, read again in a minute.
    await publish(id, draft.version, "publish_coin");
    await publish(id, draft.version, "create_launch");
    const first = (await storedDigest(admin, id, "create_launch"))!;
    const lowered = await save(draft.version, 50);
    await publish(id, lowered.version, "create_launch");
    const second = (await storedDigest(admin, id, "create_launch"))!;
    const again = await save(lowered.version, 20);
    let rows = await history(admin, id);
    assert.deepEqual(rows.map(({ digest, step, creator, fee, reason, outcome, figures, settled, wait_s, plan_version, reservation_id }) =>
      ({ digest, step, creator, fee, reason, outcome, figures, settled, wait_s, plan_version, reservation_id })), [
      { digest: first, step: "create_launch", creator: KAI.wallet, fee: "wallet", reason: "first_buy_changed", outcome: "open", figures: figures(100), settled: false, wait_s: 60, plan_version: draft.version, reservation_id: null },
      { digest: second, step: "create_launch", creator: KAI.wallet, fee: "wallet", reason: "first_buy_changed", outcome: "open", figures: figures(50), settled: false, wait_s: 60, plan_version: lowered.version, reservation_id: null },
    ]);
    assert.equal(rows[0]!.fence?.gas_owner, KAI.wallet, "the fence names who pays the old bytes' gas");
    assert.equal(Object.hasOwn(rows[0]!.fence!, "transaction"), false, "never the bytes themselves");

    // A creation the node reports failed can never land: void, with one confirming re-check.
    await publish(id, again.version, "create_launch");
    const failed = (await storedDigest(admin, id, "create_launch"))!;
    status = "failed";
    const third = await save(again.version, 10);
    rows = await history(admin, id);
    assert.deepEqual(rows.at(-1) && { digest: rows.at(-1)!.digest, reason: rows.at(-1)!.reason, outcome: rows.at(-1)!.outcome, settled: rows.at(-1)!.settled, wait_s: rows.at(-1)!.wait_s },
      { digest: failed, reason: "first_buy_changed", outcome: "void", settled: true, wait_s: 600 });

    // A stored creation that failed is replaced by the next publish, recorded as `failed`.
    await publish(id, third.version, "create_launch");
    const replaced = (await storedDigest(admin, id, "create_launch"))!;
    await publish(id, third.version, "create_launch");
    assert.notEqual(await storedDigest(admin, id, "create_launch"), replaced);
    rows = await history(admin, id);
    assert.deepEqual([rows.at(-1)!.digest, rows.at(-1)!.reason, rows.at(-1)!.outcome, rows.at(-1)!.figures], [replaced, "failed", "void", figures(10)]);
    assert.equal(rows.length, 4);

    // A failed first step reopened for editing: its digest is void.
    const reopenedId = uuid(0x1a1);
    status = "pending";
    const reopenedDraft = await finishedDraft(routes, png, reopenedId);
    await publish(reopenedId, reopenedDraft.version, "publish_coin");
    const reopenedDigest = await storedDigest(admin, reopenedId, "publish_coin");
    status = "failed";
    await ok<LaunchDraftResponse>(await routes.draft.PUT(request(KAI.did, `${path(reopenedId)}&${LAUNCH_DRAFT_RECOVERY_CAPABILITY}=1`, { method: "PUT", json: {
      version: reopenedDraft.version, edit_after_failure: true, creation_stamp: reopenedDraft.creation_stamp,
    } }), testClient()));
    assert.deepEqual((await history(admin, reopenedId)).map(({ digest, step, reason, outcome }) => ({ digest, step, reason, outcome })),
      [{ digest: reopenedDigest, step: "publish_coin", reason: "reopened", outcome: "void" }]);

    // An abandoned draft's pending wallet first step may still be signed: open. Another account's abandon records nothing.
    status = "pending";
    const abandonedId = uuid(0x1a2);
    const abandonedDraft = await finishedDraft(routes, png, abandonedId);
    await publish(abandonedId, abandonedDraft.version, "publish_coin");
    const abandon = (did: string, draftId: string, creation_stamp?: string) => routes.draft.PUT(request(did, path(draftId), {
      method: "PUT", json: { abandon: true, ...(creation_stamp ? { creation_stamp } : {}) },
    }), testClient());
    await ok(await abandon(MIRA.did, abandonedId, abandonedDraft.creation_stamp));
    assert.deepEqual(await history(admin, abandonedId), []);
    await ok(await abandon(KAI.did, abandonedId, abandonedDraft.creation_stamp));
    await ok(await abandon(KAI.did, abandonedId, abandonedDraft.creation_stamp));
    assert.deepEqual((await history(admin, abandonedId)).map(({ digest, step, fee, reason, outcome, wait_s, account_id }) => ({ digest, step, fee, reason, outcome, wait_s, account_id })),
      [{ digest: await storedDigest(admin, abandonedId, "publish_coin"), step: "publish_coin", fee: "wallet", reason: "abandoned", outcome: "open", wait_s: 60, account_id: KAI.id }]);

    // Reset without a creation stamp takes the reserve branch: a held first step is recorded the same way, a blank reservation records nothing.
    const reservedId = uuid(0x1a3);
    const reservedDraft = await finishedDraft(routes, png, reservedId);
    await publish(reservedId, reservedDraft.version, "publish_coin");
    await ok(await abandon(KAI.did, reservedId));
    assert.deepEqual((await history(admin, reservedId)).map(({ reason, outcome }) => [reason, outcome]), [["abandoned", "open"]]);
    const blankId = uuid(0x1a4);
    await ok(await abandon(KAI.did, blankId));
    assert.equal((await admin.query("SELECT abandoned_at IS NOT NULL AS abandoned FROM social_launch_drafts WHERE draft_id = $1", [blankId])).rows[0].abandoned, true);
    assert.deepEqual(await history(admin, blankId), []);
  }));

/** Kai's Blast wallet with USDC and SUI, whose creations can be built with or without a SUI quote. */
async function routedWallet(make: Fixture["routes"]) {
  const usdc = normalizeStructTag(CREATE_QUOTE_TYPE);
  const sui = normalizeStructTag(CREATE_SUI_QUOTE_TYPE);
  const rules = { ...RULES, quotes: [CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE], cetus_tiers: { ...RULES.cetus_tiers, [CREATE_QUOTE_TYPE]: [[200, 10_000] as [number, number]] } };
  const key = tradeQuoteKey("social-launch-routed-test-pepper-0123456789");
  const budget = 100_000_000n;
  let now = Date.now();
  const quote = () => routedQuote({ accountId: KAI.id, sender: KAI.wallet, inCoin: sui, outCoin: usdc, minOut: 100_000_000n, issuedAtMs: now });
  const balances = { [balanceKey(KAI.wallet, usdc)]: 100_000_000n, [balanceKey(KAI.wallet, sui)]: (await quote()).amountIn * 2n + budget };
  const routes = make({
    rules: async () => rules,
    routedPayment: { router: () => replayRouter(undefined, TEST_BLAST_FEE).router, quoteKey: () => key, blastWallet: async () => KAI.wallet, now: () => now, chain: () => launchTradeChain({ balances: { ...balances } }) },
    ownedBalance: async (owner, coinType) => balances[balanceKey(owner, coinType)] ?? null,
    ownedObjectRefs: async (ids) => ids.map((objectId) => ({ object_id: objectId, version: "12", digest: DIGEST, owner: KAI.wallet })),
    publicationStatus: async () => "pending",
    preparePublication: async (transaction) => {
      transaction.setGasBudget(budget);
      return { transaction: await transaction.toJSON({ supportedIntents: ["CoinWithBalance"] }), digest: freshDigest() };
    },
  });
  return { routes, quoteId: async () => sealTradeQuote(key, await quote()), expireQuotes: () => { now += 21_000; } };
}

test("a routed creation replaced past its quotes or for a routed request is recorded with that reason", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const { routes, quoteId, expireQuotes } = await routedWallet(make);
    const id = uuid(0x1a8);
    const draft = await finishedDraft(routes, png, id, named({ quote_type: CREATE_QUOTE_TYPE, first_buy: 100 }));
    const publish = async (json: Record<string, unknown>) => ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), {
      method: "POST", json: { version: draft.version, creator: KAI.wallet, fee: "wallet", ...json },
    }), testClient()));
    await publish({ step: "publish_coin" });
    await publish({ step: "register_currency", coin: REGISTRATION });
    await publish({ step: "create_launch", coin: CREATION_COIN });
    const unrouted = await storedDigest(admin, id, "create_launch");
    await publish({ step: "create_launch", coin: CREATION_COIN, first_buy_quote_id: await quoteId() });
    const routed = await storedDigest(admin, id, "create_launch");
    expireQuotes();
    await publish({ step: "create_launch", coin: CREATION_COIN, first_buy_quote_id: await quoteId() });
    assert.deepEqual((await history(admin, id)).map(({ digest, reason, outcome, figures }) => ({ digest, reason, outcome, routed: figures?.routed })), [
      { digest: unrouted, reason: "unrouted", outcome: "open", routed: false },
      { digest: routed, reason: "route_expired", outcome: "open", routed: true },
    ]);
  }));

test("a creator may replace a pending creation as often as they like, and every digest is kept", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const { routes, quoteId, expireQuotes } = await routedWallet(make);
    const id = uuid(0x1b0);
    const draftOf = (first_buy: number) => named({ quote_type: CREATE_QUOTE_TYPE, first_buy });
    let { version } = await finishedDraft(routes, png, id, draftOf(100));
    const publish = async (json: Record<string, unknown>) => {
      const plan = await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), {
        method: "POST", json: { version, creator: KAI.wallet, fee: "wallet", ...json },
      }), testClient()));
      return { plan, digest: (await storedDigest(admin, id, String(json.step)))! };
    };
    const create = async (routed: boolean) => publish({ step: "create_launch", coin: CREATION_COIN, ...(routed ? { first_buy_quote_id: await quoteId() } : {}) });
    const change = async (first_buy: number) => {
      ({ version } = await ok<LaunchDraftResponse>(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version, draft: draftOf(first_buy) } }), testClient())));
    };
    await publish({ step: "publish_coin" });
    await publish({ step: "register_currency", coin: REGISTRATION });

    const replaced: [digest: string, reason: string][] = [];
    for (let round = 0; round < 6; round++) {
      replaced.push([(await create(false)).digest, "unrouted"]);
      replaced.push([(await create(true)).digest, "route_expired"]);
      expireQuotes();
      replaced.push([(await create(true)).digest, "first_buy_changed"]);
      await change(99);
      replaced.push([(await create(false)).digest, "first_buy_changed"]);
      await change(100);
    }
    const newest = await create(false);
    assert.equal(new Set([...replaced.map(([digest]) => digest), newest.digest]).size, 25);
    assert.deepEqual((await history(admin, id)).map(({ digest, reason, outcome }) => [digest, reason, outcome]), replaced.map(([digest, reason]) => [digest, reason, "open"]));
    assert.equal(await storedDigest(admin, id, "create_launch"), newest.digest);
    assert.deepEqual((await create(false)).plan, newest.plan, "the draft holds the newest plan");

    const published = await ok<LaunchDraftResponse>(await routes.published.POST(request(KAI.did, path(id, "/published"), { method: "POST", json: { launch_id: OBJECT("1a") } }), testClient()));
    assert.equal(published.published_launch_id, OBJECT("1a"));
  }));

test("a draft step keeps 32 settled digests, and drops only the oldest void one beyond them", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    let status: "pending" | "failed" = "pending";
    const routes = make({ ...distinctDigests, publicationStatus: async () => status });
    const id = uuid(0x1b1);
    const draft = await finishedDraft(routes, png, id);
    for (const step of ["publish_coin", "create_launch"] as const) {
      await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
        version: draft.version, step, creator: KAI.wallet, ...(step === "create_launch" ? { coin: CREATION_COIN } : {}),
      } }), testClient()));
    }
    const landed = await seedSuperseded(admin, { draftId: id, outcome: "landed", ageSeconds: 3 * 3_600 });
    const open = await seedSuperseded(admin, { draftId: id, ageSeconds: 3 * 3_600 });
    const voids: string[] = [];
    for (let index = 0; index < 32; index++) voids.push(await seedSuperseded(admin, { draftId: id, outcome: "void", ageSeconds: 2 * 3_600 - index }));
    const doomed = (await storedDigest(admin, id, "create_launch"))!;
    status = "failed";
    await ok<LaunchDraftResponse>(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version: draft.version, draft: named({ first_buy: 3 }) } }), testClient()));
    assert.deepEqual((await history(admin, id)).map(({ digest }) => digest).sort(), [landed, open, ...voids.slice(1), doomed].sort());
  }));

/** Records one open `create_launch` digest the way a replacement does, as the web role. */
async function recordOpen(web: Pool, draftId: string, change: Partial<Parameters<typeof recordSupersededPlan>[1]> = {}): Promise<string> {
  const digest = freshDigest();
  const bytes = new Transaction();
  bytes.setSender(KAI.wallet);
  const transaction = await bytes.toJSON();
  const step = change.step ?? "create_launch";
  await withTransaction(web, (tx) => recordSupersededPlan(tx.forModule("social"), {
    draftId, accountId: KAI.id, step, creator: KAI.wallet, fee: "wallet", reason: "first_buy_changed", open: true, executed: { digest, transaction },
    plan: { draft_id: draftId, version: 1, launchpad_original_package_id: launchpadDeployment(DEPLOYMENT).originalPackageId, steps: [{ kind: step === "payment" ? "publish_coin" : step, transaction }] },
    ...change,
  }));
  return digest;
}

/** The history's metrics and error lines written while `t` runs. */
function historyLogs(t: TestContext) {
  const parse = (lines: string[]) => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  const info: string[] = [];
  const errors: string[] = [];
  t.mock.method(console, "info", (line: string) => info.push(line));
  t.mock.method(console, "error", (line: string) => errors.push(line));
  return {
    outcomes: (outcome: string) => parse(info).filter((line) => line.metric === "social.launch" && line.operation === "superseded" && line.outcome === outcome),
    errors: () => parse(errors).filter((line) => line.metric === "social.launch_superseded").map((line) => Object.fromEntries(Object.entries(line).filter(([key]) => key !== "at"))),
  };
}

/** Seeds `count` open rows of one draft step, oldest first, all younger than `ageSeconds`. */
async function seedOpen(admin: Pool, count: number, row: Omit<Parameters<typeof seedSuperseded>[1], "digest" | "outcome">): Promise<string[]> {
  const digests: string[] = [];
  for (let index = 0; index < count; index++) digests.push(await seedSuperseded(admin, { ...row, ageSeconds: (row.ageSeconds ?? 3_600) - index }));
  return digests;
}

test("an open backlog is counted once as it passes 16 and once as it passes 64", { skip }, (t) =>
  withDatabase(async ({ admin, web }) => {
    const logs = historyLogs(t);
    const draftId = uuid(0x1b2);
    const backlog = () => logs.outcomes("open_backlog").map((line) => line.open);
    await seedOpen(admin, 15, { draftId });
    await recordOpen(web, draftId);
    assert.deepEqual(backlog(), [], "the sixteenth row is no backlog");
    await recordOpen(web, draftId);
    assert.deepEqual(backlog(), [16], "the seventeenth is counted");
    await recordOpen(web, draftId);
    assert.deepEqual(backlog(), [16]);
    await seedOpen(admin, 46, { draftId });
    await recordOpen(web, draftId);
    await recordOpen(web, draftId);
    assert.deepEqual(backlog(), [16, 64]);
    assert.deepEqual(logs.errors(), []);
  }));

test("past 256 open rows the oldest is dropped, and named in an error log first", { skip }, (t) =>
  withDatabase(async ({ admin, web }) => {
    const logs = historyLogs(t);
    const draftId = uuid(0x1b3);
    const open = await seedOpen(admin, 255, { draftId });
    const digests = async () => (await history(admin, draftId)).map(({ digest }) => digest).sort();
    open.push(await recordOpen(web, draftId));
    assert.deepEqual(await digests(), [...open].sort(), "256 rows are all kept");
    assert.deepEqual(logs.errors(), []);

    open.push(await recordOpen(web, draftId));
    assert.deepEqual(await digests(), open.slice(1).sort(), "exactly the oldest goes");
    assert.deepEqual(logs.errors(), [{ level: 50, metric: "social.launch_superseded", outcome: "dropped", digest: open[0], draft_id: draftId, step: "create_launch" }]);
    assert.equal(logs.outcomes("dropped").length, 1);

    // A row the sweep holds is passed over, so a creator's write never waits on it.
    const sweep = await admin.connect();
    try {
      await sweep.query("BEGIN");
      await sweep.query("SELECT 1 FROM social_launch_superseded_plans WHERE digest = $1 FOR UPDATE", [open[1]]);
      open.push(await recordOpen(web, draftId));
    } finally {
      await sweep.query("ROLLBACK");
      sweep.release();
    }
    assert.deepEqual(await digests(), [open[1]!, ...open.slice(3)].sort());
  }));

test("the ceiling never drops a row tied to a payment or seen on chain, and never fails the write", { skip }, (t) =>
  withDatabase(async ({ admin, web }) => {
    const logs = historyLogs(t);
    const landed = { coin_type: COIN, launch_id: null, ticket_id: null };
    const step = "publish_coin";
    const survivors = async (draftId: string) => new Set((await history(admin, draftId)).map(({ digest }) => digest));

    // The oldest rows are a worker's and ones already seen on chain: the next oldest goes.
    const mixed = uuid(0x1b4);
    const kept = [
      await seedSuperseded(admin, { draftId: mixed, step, fee: "worker", ageSeconds: 9_000 }),
      await seedSuperseded(admin, { draftId: mixed, step, landed, ageSeconds: 8_999 }),
      await seedSuperseded(admin, { draftId: mixed, step, landed, outcome: "landed", ageSeconds: 8_998 }),
      await seedSuperseded(admin, { draftId: mixed, step, landed, outcome: "adopted", ageSeconds: 8_997 }),
    ];
    const [oldest, ...rest] = await seedOpen(admin, 254, { draftId: mixed, step });
    const recorded = await recordOpen(web, mixed, { step });
    assert.deepEqual(await survivors(mixed), new Set([...kept, ...rest, recorded]));
    assert.deepEqual(logs.errors().map(({ outcome, digest, draft_id, step }) => ({ outcome, digest, draft_id, step })), [{ outcome: "dropped", digest: oldest, draft_id: mixed, step }]);

    // Nothing may go from a payment's history, or from a post-quantum draft's: the new row is recorded and the write succeeds.
    const payment = uuid(0x1b5);
    const postQuantum = uuid(0x1b6);
    await admin.query("INSERT INTO social_launch_drafts (draft_id, account_id, version, body, publication) VALUES ($1, $2, 1, '{}'::jsonb, $3::jsonb)",
      [postQuantum, KAI.id, JSON.stringify({ creator: KAI.wallet, fee: "wallet", steps: {}, postQuantum: { worker: MIRA.wallet, fee_mist: "1" } })]);
    for (const [draftId, step] of [[payment, "payment"], [postQuantum, "create_launch"]] as const) {
      const seeded = await seedOpen(admin, 256, { draftId, step });
      const added = await recordOpen(web, draftId, { step });
      assert.deepEqual(await survivors(draftId), new Set([...seeded, added]));
      assert.deepEqual(logs.errors().at(-1), { level: 50, metric: "social.launch_superseded", outcome: "ceiling_passed", draft_id: draftId, step, open: 256 });
    }
    assert.equal(logs.outcomes("dropped").length, 1);
  }));

test("one draft's long history does not hold up another's, and the digest that landed is still found", { skip }, () =>
  withDatabase(async ({ admin, web }) => {
    const busy = uuid(0x1b7);
    const quiet = uuid(0x1b8);
    await seedOpen(admin, 40, { draftId: busy, due: true });
    const single = await seedSuperseded(admin, { draftId: quiet, due: true });
    await admin.query("UPDATE social_launch_superseded_plans SET next_check_at = now() - interval '1 hour' WHERE draft_id = $1", [busy]);
    const first = await withTransaction(web, (tx) => claimSupersededPlans(tx.forModule("social")));
    assert.equal(first.filter((row) => row.draftId === busy).length, 4);
    assert.deepEqual(first.filter((row) => row.draftId === quiet).map((row) => row.digest), [single]);
    // Landed rows nobody has judged take the same four turns, before the draft's other rows.
    await admin.query("UPDATE social_launch_superseded_plans SET next_check_at = now() - interval '1 hour' WHERE draft_id = $1", [busy]);
    const unjudged: string[] = [];
    for (let index = 0; index < 6; index++) unjudged.push(await seedSuperseded(admin, { draftId: busy, outcome: "landed", landed: { coin_type: null, launch_id: null, ticket_id: null } }));
    const claims = async () => (await withTransaction(web, (tx) => claimSupersededPlans(tx.forModule("social")))).map((row) => row.digest);
    const [turn, next] = [await claims(), await claims()];
    assert.deepEqual([turn.length, turn.filter((digest) => unjudged.includes(digest)).length], [4, 4]);
    assert.deepEqual([next.length, next.filter((digest) => unjudged.includes(digest)).length], [4, 2]);

    // The twentieth of forty landed: ten passes read them all, whether or not the draft was recorded as published.
    const landed = { coin_type: COIN, launch_id: OBJECT("1a"), ticket_id: null };
    for (const published of [false, true]) {
      await admin.query("DELETE FROM social_launch_superseded_plans");
      const digests = await seedOpen(admin, 40, { draftId: busy, due: !published });
      if (published) {
        await admin.query(`INSERT INTO social_launch_drafts (draft_id, account_id, version, body, coin_type, published_launch_id, published_at)
          VALUES ($1, $2, 1, '{}'::jsonb, $3, $4, now())`, [busy, KAI.id, COIN, OBJECT("1a")]);
      }
      for (let pass = 0; pass < 10; pass++) {
        await sweepSupersededPlans(webWrites(web), async (row) => row.digest === digests[19] ? { status: "landed", landed } : { status: "not_found" }, THIS_DEPLOYMENT);
      }
      const settled = await history(admin, busy);
      assert.deepEqual(settled.filter((row) => row.outcome === (published ? "adopted" : "landed")).map((row) => row.digest), [digests[19]]);
      assert.equal(settled.filter((row) => row.outcome === (published ? "void" : "open")).length, 39);
      const unread = await admin.query("SELECT 1 FROM social_launch_superseded_plans WHERE checked_at IS NULL");
      assert.equal(unread.rowCount, 0, "every row was read");
    }
  }));

test("the backfill records only abandoned first steps whose coin was never recorded, once", { skip }, () =>
  withDatabase(async ({ admin }) => {
    const original = launchpadDeployment(DEPLOYMENT).originalPackageId;
    const core = DEPLOYMENT.packages.core.originalPackageId;
    const fingerprint = deploymentFingerprint(DEPLOYMENT);
    const bytes = new Transaction();
    bytes.setSender(KAI.wallet);
    bytes.setGasPayment([{ objectId: OBJECT("ab"), version: "3", digest: DIGEST }]);
    const transaction = await bytes.toJSON();
    const publication = (digest: string, extra: Record<string, unknown> = {}, sponsorship?: Record<string, unknown>) => ({
      creator: KAI.wallet, fee: sponsorship ? "sponsored" : "wallet", ...extra,
      steps: { publish_coin: { digest, plan: { draft_id: "x", version: 3, deployment_fingerprint: fingerprint, launchpad_original_package_id: original, core_original_package_id: core,
        steps: [{ kind: "publish_coin", transaction, ...(sponsorship ? { sponsorship } : {}) }] } } },
    });
    const seed = async (tag: number, publicationValue: object | null, columns: Readonly<{ abandoned?: boolean; coin?: boolean }> = {}) => {
      const id = uuid(tag);
      await admin.query(`INSERT INTO social_launch_drafts (draft_id, account_id, version, body, publication, coin_type, abandoned_at)
        VALUES ($1, $2, 3, '{}'::jsonb, $3::jsonb, $4, CASE WHEN $5 THEN now() - interval '1 day' END)`,
      [id, KAI.id, publicationValue === null ? null : JSON.stringify(publicationValue), columns.coin ? COIN : null, columns.abandoned ?? true]);
      return id;
    };
    const wallet = freshDigest();
    const sponsored = freshDigest();
    const included = await seed(0x1c0, publication(wallet));
    const reserved = await seed(0x1c1, publication(sponsored, {}, { reservation_id: uuid(0x1cf), transaction_bytes: "AA==" }));
    await seed(0x1c2, publication(freshDigest()), { coin: true });
    await seed(0x1c3, publication(freshDigest(), { postQuantum: { worker: MIRA.wallet, fee_mist: "1" } }));
    await seed(0x1c4, publication(freshDigest()), { abandoned: false });
    await seed(0x1c5, null);
    await seed(0x1c6, publication("not-a-digest"));
    const up = await readFile(new URL("../../../../../core/src/modules/database/migrations/0218_social_launch_superseded_plans.up.sql", import.meta.url), "utf8");
    const backfill = up.slice(up.indexOf("INSERT INTO social_launch_superseded_plans"));
    const rows = async () => (await admin.query(`SELECT digest, draft_id::text, account_id::text, step, creator, fee, reason, plan_version, deployment_fingerprint,
        launchpad_original_package_id, core_original_package_id, reservation_id::text, fence, outcome, settled_at IS NULL AS unsettled,
        next_check_at <= now() AS due, superseded_at < now() - interval '23 hours' AS kept_time
      FROM social_launch_superseded_plans ORDER BY draft_id`)).rows;
    await admin.query(backfill);
    const expected = (digest: string, draftId: string, fee: string, reservation: string | null) => ({
      digest, draft_id: draftId, account_id: KAI.id, step: "publish_coin", creator: KAI.wallet, fee, reason: "abandoned", plan_version: 3,
      deployment_fingerprint: fingerprint, launchpad_original_package_id: original, core_original_package_id: core, reservation_id: reservation,
      fence: null, outcome: "open", unsettled: true, due: true, kept_time: true,
    });
    assert.deepEqual(await rows(), [expected(wallet, included, "wallet", null), expected(sponsored, reserved, "sponsored", uuid(0x1cf))]);
    await admin.query(backfill);
    assert.equal((await rows()).length, 2, "a second run inserts nothing");

    // The down migration drops the table, and the up migration rebuilds it with the same backfill.
    const down = await readFile(new URL("../../../../../core/src/modules/database/migrations/0218_social_launch_superseded_plans.down.sql", import.meta.url), "utf8");
    const connection = await admin.connect();
    try {
      await connection.query("BEGIN");
      await connection.query(down);
      assert.equal((await connection.query("SELECT to_regclass('social_launch_superseded_plans') AS history")).rows[0].history, null);
      await connection.query(up);
      await connection.query("COMMIT");
    } finally {
      connection.release();
    }
    assert.equal((await rows()).length, 2);
  }));

test("the sweep settles due digests as landed or void, keeps the rest on schedule, and attaches none its draft cannot take", { skip }, () =>
  withDatabase(async ({ admin, web }) => {
    const context = webWrites(web);
    const draftId = uuid(0x1d0);
    // An abandoned draft holding the backfilled row's bytes, and a published one whose open creations are spent.
    const bytes = new Transaction();
    bytes.setSender(KAI.wallet);
    bytes.setGasPayment([{ objectId: OBJECT("ab"), version: "3", digest: DIGEST }]);
    const backfilled = freshDigest();
    const plan = { draft_id: draftId, version: 2, deployment_fingerprint: deploymentFingerprint(DEPLOYMENT), launchpad_original_package_id: launchpadDeployment(DEPLOYMENT).originalPackageId,
      core_original_package_id: DEPLOYMENT.packages.core.originalPackageId, steps: [{ kind: "publish_coin", transaction: await bytes.toJSON() }] };
    await admin.query(`INSERT INTO social_launch_drafts (draft_id, account_id, version, body, publication, abandoned_at) VALUES ($1, $2, 2, '{}'::jsonb, $3::jsonb, now())`,
      [draftId, KAI.id, JSON.stringify({ creator: KAI.wallet, fee: "wallet", steps: { publish_coin: { digest: backfilled, plan } } })]);
    const publishedId = uuid(0x1d1);
    await admin.query(`INSERT INTO social_launch_drafts (draft_id, account_id, version, body, coin_type, published_launch_id, published_at)
      VALUES ($1, $2, 1, '{}'::jsonb, $3, $4, now())`, [publishedId, KAI.id, COIN, OBJECT("1e")]);

    // Spread over drafts: one pass reads at most four rows of each.
    const spare = (tag: number) => uuid(0x1c00 + tag);
    const landedOpen = await seedSuperseded(admin, { draftId: spare(1), due: true, ageSeconds: 600 });
    const failedOpen = await seedSuperseded(admin, { draftId: spare(1), due: true, ageSeconds: 600 });
    const deadOpen = await seedSuperseded(admin, { draftId: spare(1), due: true, ageSeconds: 600 });
    const young = await seedSuperseded(admin, { draftId: spare(1), due: true, ageSeconds: 600 });
    const hours = await seedSuperseded(admin, { draftId: spare(2), due: true, ageSeconds: 2 * 3_600 });
    const days = await seedSuperseded(admin, { draftId: spare(2), due: true, ageSeconds: 2 * 86_400 });
    const month = await seedSuperseded(admin, { draftId: spare(2), due: true, ageSeconds: 31 * 86_400 });
    const landedVoid = await seedSuperseded(admin, { draftId: spare(2), due: true, outcome: "void" });
    const quietVoid = await seedSuperseded(admin, { draftId: spare(3), due: true, outcome: "void", ageSeconds: 600 });
    const unreachable = await seedSuperseded(admin, { draftId: spare(3), due: true, ageSeconds: 600 });
    const notDue = await seedSuperseded(admin, { draftId: spare(3), due: false });
    const spent = await seedSuperseded(admin, { draftId: publishedId });
    await seedSuperseded(admin, { draftId, digest: backfilled, step: "publish_coin", reason: "abandoned", due: true, fence: null, ageSeconds: 600 });

    const launch = { coin_type: COIN, launch_id: OBJECT("1a"), ticket_id: null };
    const seen = new Map<string, SupersededPlanRow>();
    const verdicts: Record<string, SupersededVerdict> = {
      [landedOpen]: { status: "landed", landed: launch }, [failedOpen]: { status: "failed" }, [deadOpen]: { status: "dead" },
      [landedVoid]: { status: "landed", landed: launch },
    };
    await sweepSupersededPlans(context, async (row) => {
      seen.set(row.digest, row);
      if (row.digest === unreachable) throw new Error("node unavailable");
      return verdicts[row.digest] ?? { status: "not_found" };
    }, deploymentIdentity(DEPLOYMENT));

    assert.deepEqual([...seen.keys()].sort(), [landedOpen, failedOpen, deadOpen, young, hours, days, month, landedVoid, quietVoid, unreachable, spent, backfilled].sort(),
      "a spent creation is read once as void, and a row not yet due is not claimed");
    assert.equal(seen.get(spent)?.outcome, "void");
    assert.deepEqual(seen.get(backfilled)?.fence, { gas_owner: KAI.wallet, gas: [{ objectId: OBJECT("ab"), version: "3", digest: DIGEST }], min_epoch: null, max_epoch: null },
      "a backfilled row's fence comes from the abandoned draft's own bytes");
    const state = async (digest: string) => (await admin.query(`SELECT outcome, landed, settled_at IS NOT NULL AS settled, checked_at IS NOT NULL AS checked,
        round(extract(epoch FROM next_check_at - now()) / 60)::int AS wait_min, fence IS NOT NULL AS fenced
      FROM social_launch_superseded_plans WHERE digest = $1`, [digest])).rows[0];
    assert.deepEqual(await state(landedOpen), { outcome: "landed", landed: { ...launch, reviewed: true }, settled: true, checked: true, wait_min: null, fenced: true });
    assert.deepEqual(await state(failedOpen), { outcome: "void", landed: null, settled: true, checked: true, wait_min: null, fenced: true });
    assert.deepEqual(await state(deadOpen), { outcome: "void", landed: null, settled: true, checked: true, wait_min: 10, fenced: true });
    assert.deepEqual(await state(young), { outcome: "open", landed: null, settled: false, checked: true, wait_min: 1, fenced: true });
    assert.equal((await state(hours)).wait_min, 10);
    assert.equal((await state(days)).wait_min, 360);
    assert.equal((await state(month)).wait_min, null, "past thirty days a row stays open but is no longer swept");
    assert.deepEqual(await state(landedVoid), { outcome: "landed", landed: { ...launch, reviewed: true }, settled: true, checked: true, wait_min: null, fenced: true });
    assert.deepEqual(await state(quietVoid), { outcome: "void", landed: null, settled: true, checked: true, wait_min: null, fenced: true });
    assert.deepEqual(await state(unreachable), { outcome: "open", landed: null, settled: false, checked: false, wait_min: 1, fenced: true });
    assert.deepEqual(await state(notDue), { outcome: "open", landed: null, settled: false, checked: false, wait_min: null, fenced: true });
    assert.deepEqual(await state(spent), { outcome: "void", landed: null, settled: true, checked: true, wait_min: 10, fenced: true }, "voided just now: a node that lags is asked once more");
    assert.equal((await state(backfilled)).fenced, true);
    // The abandoned draft holds no coin, so the landed creation is not its launch: no draft is touched.
    const drafts = (await admin.query("SELECT draft_id::text, abandoned_at IS NOT NULL AS abandoned, coin_type, published_launch_id FROM social_launch_drafts ORDER BY draft_id")).rows;
    assert.deepEqual(drafts, [
      { draft_id: draftId, abandoned: true, coin_type: null, published_launch_id: null },
      { draft_id: publishedId, abandoned: false, coin_type: COIN, published_launch_id: OBJECT("1e") },
    ]);
  }));

test("a last check is spent only by a read that succeeds", { skip }, () =>
  withDatabase(async ({ admin, web }) => {
    const context = webWrites(web);
    const draftId = uuid(0x1d4);
    const voided = await seedSuperseded(admin, { draftId, due: true, outcome: "void", ageSeconds: 600 });
    const old = await seedSuperseded(admin, { draftId, due: true, ageSeconds: 31 * 86_400 });
    const state = async () => Object.fromEntries((await admin.query<{ digest: string; outcome: string; checked: boolean; wait_min: number | null }>(
      `SELECT digest, outcome, checked_at IS NOT NULL AS checked, round(extract(epoch FROM next_check_at - now()) / 60)::int AS wait_min
        FROM social_launch_superseded_plans`)).rows.map(({ digest, ...row }) => [digest, row]));

    await sweepSupersededPlans(context, async () => { throw new Error("node unavailable"); }, THIS_DEPLOYMENT);
    assert.deepEqual(await state(), {
      [voided]: { outcome: "void", checked: false, wait_min: 10 },
      [old]: { outcome: "open", checked: false, wait_min: 10 },
    }, "a failed read leaves both due again");

    await admin.query("UPDATE social_launch_superseded_plans SET next_check_at = now() - interval '1 second'");
    const read: string[] = [];
    const quiet = async (row: SupersededPlanRow): Promise<SupersededVerdict> => {
      read.push(row.digest);
      return { status: "not_found" };
    };
    await sweepSupersededPlans(context, quiet, THIS_DEPLOYMENT);
    assert.deepEqual(read.sort(), [voided, old].sort());
    assert.deepEqual(await state(), {
      [voided]: { outcome: "void", checked: true, wait_min: null },
      [old]: { outcome: "open", checked: true, wait_min: null },
    }, "a read that succeeds ends them");
  }));

test("an old creation that landed and was recorded through /published ends adopted, with its launch", { skip }, () =>
  withDatabase(async ({ admin, web, routes: make, png }) => {
    const launchId = OBJECT("1a");
    const routes = make({ ...distinctDigests, publicationStatus: async () => "pending" });
    const id = uuid(0x1d5);
    let version = (await finishedDraft(routes, png, id)).version;
    const publish = async (step: "publish_coin" | "create_launch") => {
      await ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
        version, step, creator: KAI.wallet, ...(step === "create_launch" ? { coin: CREATION_COIN } : {}),
      } }), testClient()));
      return (await storedDigest(admin, id, step))!;
    };
    const lower = async (first_buy: number) => {
      version = (await ok<LaunchDraftResponse>(await routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version, draft: named({ first_buy }) } }), testClient()))).version;
    };
    await publish("publish_coin");
    const landed = await publish("create_launch");
    await lower(50);
    const unsigned = await publish("create_launch");
    await lower(20);
    await ok<LaunchDraftResponse>(await routes.published.POST(request(KAI.did, path(id, "/published"), { method: "POST", json: { launch_id: launchId } }), testClient()));
    assert.deepEqual((await history(admin, id)).map(({ digest, outcome }) => [digest, outcome]), [[landed, "void"], [unsigned, "void"]]);

    const client = { core: { async getTransaction({ digest }: { digest: string }) {
      if (digest !== landed) throw new TransactionError("notFound", digest);
      return { $kind: "Transaction", Transaction: {
        digest,
        effects: { status: { success: true }, changedObjects: [{
          idOperation: "Created", objectId: launchId, outputOwner: { $kind: "Shared", Shared: { initialSharedVersion: "21" } },
        }] },
        objectTypes: { [launchId]: `${launchpadDeployment(DEPLOYMENT).originalPackageId}::launch::Launch<${COIN},${CREATE_SUI_QUOTE_TYPE}>` },
      } };
    } } } as unknown as Parameters<typeof resolveSupersededPlan>[0];
    await sweepSupersededPlans(webWrites(web), (row, signal) => resolveSupersededPlan(client, row, signal), THIS_DEPLOYMENT);
    const { rows } = await admin.query("SELECT digest, outcome, landed, next_check_at IS NOT NULL AS again FROM social_launch_superseded_plans WHERE draft_id = $1 ORDER BY superseded_at", [id]);
    assert.deepEqual(rows, [
      { digest: landed, outcome: "adopted", landed: { coin_type: COIN, launch_id: launchId, ticket_id: null, requested_first_buy: 20 }, again: false },
      { digest: unsigned, outcome: "void", landed: null, again: true },
    ], "the unsigned one went void just now, so it is asked about once more");
  }));

test("bytes that do not parse are recorded with no fence, and a string that is no digest is skipped", { skip }, () =>
  withDatabase(async ({ admin, web }) => {
    const draftId = uuid(0x1d6);
    const digest = freshDigest();
    const transaction = "not a transaction";
    const plan: LaunchPublishPlan = { draft_id: draftId, version: 1, launchpad_original_package_id: launchpadDeployment(DEPLOYMENT).originalPackageId,
      steps: [{ kind: "create_launch", transaction }] };
    for (const name of [digest, "not-a-digest"]) {
      await withTransaction(web, (tx) => recordSupersededPlan(tx.forModule("social"), {
        draftId, accountId: KAI.id, step: "create_launch", creator: KAI.wallet, fee: "wallet", reason: "first_buy_changed", plan,
        executed: { digest: name, transaction }, open: true,
      }));
    }
    const { rows } = await admin.query("SELECT digest, outcome, fence IS NULL AS unfenced FROM social_launch_superseded_plans");
    assert.deepEqual(rows, [{ digest, outcome: "open", unfenced: true }]);
  }));

test("a replaced sponsored step keeps the reservation that paid for it", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    let status: "pending" | "failed" = "pending";
    let reservations = 0;
    const routes = make({
      publicationStatus: async () => status,
      sponsorCreation: async ({ sender }) => {
        const cosigned = new Transaction();
        cosigned.setSender(sender);
        cosigned.setGasOwner(MIRA.wallet);
        cosigned.setGasPrice(1_000n);
        cosigned.setGasBudget(BigInt(1_000_000 + ++reservations));
        cosigned.setGasPayment([{ objectId: OBJECT("f1"), version: "7", digest: DIGEST }]);
        return { reservation_id: uuid(0x1f0 + reservations), transaction_bytes: toBase64(await cosigned.build()) };
      },
    });
    const id = uuid(0x1d7);
    const draft = await finishedDraft(routes, png, id);
    const publish = async (step: "publish_coin" | "create_launch") => ok<LaunchPublishPlan>(await routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
      version: draft.version, step, creator: KAI.wallet, fee: "sponsored", ...(step === "create_launch" ? { coin: CREATION_COIN } : {}),
    } }), testClient()));
    await publish("publish_coin");
    const first = await publish("create_launch");
    const digest = await storedDigest(admin, id, "create_launch");
    status = "failed";
    const next = await publish("create_launch");
    const reservation = first.steps[0].sponsorship!.reservation_id;
    assert.notEqual(next.steps[0].sponsorship!.reservation_id, reservation);
    const rows = await history(admin, id);
    assert.deepEqual(rows.map(({ digest, step, fee, reason, outcome, reservation_id }) => ({ digest, step, fee, reason, outcome, reservation_id })),
      [{ digest, step: "create_launch", fee: "sponsored", reason: "failed", outcome: "void", reservation_id: reservation }]);
    assert.equal(rows[0]!.fence?.gas_owner, MIRA.wallet, "the sponsor's gas is what can prove it dead");
  }));

test("a coin published for Cetus launches on Bluefin while Cetus is closed, and its Cetus creation is replaced once", { skip }, () =>
  withDatabase(async ({ admin, web, routes: make, png }) => {
    let cetus: LaunchRules["cetus_tiers"] = RULES.cetus_tiers;
    let status: "pending" | "confirmed" = "pending";
    let revocable = false;
    const sponsoredVenues: string[] = [];
    const routes = make({
      ...distinctDigests, rules: async () => ({ ...RULES, cetus_tiers: cetus }),
      publicationStatus: async (_plan, _creator, _key, revoke = false) => revoke && revocable ? "failed" : status,
      async sponsorCreation({ sender, transaction }) {
        sponsoredVenues.push(...venuesIn(transaction));
        const cosigned = new Transaction();
        cosigned.setSender(sender);
        cosigned.setGasOwner(MIRA.wallet);
        cosigned.setGasPrice(1_000 + sponsoredVenues.length);
        cosigned.setGasBudget(1_000_000n);
        cosigned.setGasPayment([{ objectId: OBJECT("f1"), version: "7", digest: DIGEST }]);
        return { reservation_id: uuid(0x2b0 + sponsoredVenues.length), transaction_bytes: toBase64(await cosigned.build()) };
      },
    });
    const read = async (id: string) => ok<LaunchDraftResponse>(await routes.draft.GET(request(KAI.did, path(id)), testClient()));
    const pool = async (id: string) => { const { draft } = await read(id); return [draft.venue, draft.pool_fee]; };
    const publish = async (id: string, version: number, step: "publish_coin" | "create_launch", fee: "wallet" | "sponsored" = "wallet") => ok<LaunchPublishPlan>(await routes.publish.POST(
      request(KAI.did, path(id, "/publish"), { method: "POST", json: { version, step, creator: KAI.wallet, fee, ...(step === "create_launch" ? { coin: CREATION_COIN } : {}) } }), testClient()));
    const save = async (id: string, version: number, change: Partial<LaunchDraft>) => ok<LaunchDraftResponse>(await routes.draft.PUT(
      request(KAI.did, path(id), { method: "PUT", json: { version, draft: named(change) } }), testClient()));
    const venuesIn = (transaction: Transaction) => transaction.getData().commands.flatMap(({ MoveCall }) => (MoveCall?.function === "prepare" ? [MoveCall.module] : []));
    const venueOf = (plan: LaunchPublishPlan) => venuesIn(Transaction.from(plan.steps[0].transaction));
    /** A coin published while Cetus was open, whose Cetus creation was built and never signed. */
    const published = async (tag: number, fee: "wallet" | "sponsored" = "wallet") => {
      cetus = RULES.cetus_tiers;
      const { version } = await finishedDraft(routes, png, uuid(tag));
      const coin = await publish(uuid(tag), version, "publish_coin", fee);
      const plan = await publish(uuid(tag), version, "create_launch", fee);
      assert.deepEqual(fee === "sponsored" ? sponsoredVenues.slice(-1) : venueOf(plan), ["cetus"]);
      return { id: uuid(tag), version, coin, plan, digest: await storedDigest(admin, uuid(tag), "create_launch") };
    };

    const stuck = await published(0x2a0);
    const editable = uuid(0x2a1);
    await finishedDraft(routes, png, editable);

    // A failed read is not a closed venue, and one quote Cetus does not take may return: nothing moves.
    for (const open of [null, { [CREATE_SUI_QUOTE_TYPE]: [] }]) {
      cetus = open;
      assert.deepEqual(await pool(stuck.id), ["cetus", 10_000]);
    }

    // Closed: the published coin's draft reads as Bluefin at its own fee, ready to launch. A draft its creator can still edit is theirs to move.
    cetus = {};
    const closed = await read(stuck.id);
    assert.deepEqual([closed.draft.venue, closed.draft.pool_fee, closed.issues], ["bluefin", 10_000, []]);
    assert.deepEqual(await pool(editable), ["cetus", 10_000]);

    // A page opened before Cetus closed still sends its Cetus draft back, and is answered with the Bluefin one.
    const resent = await save(stuck.id, stuck.version, { venue: "cetus" });
    assert.deepEqual([resent.version, resent.draft.venue], [stuck.version, "bluefin"]);

    // The coin's own step names no venue and is handed back as it was.
    assert.deepEqual(await publish(stuck.id, stuck.version, "publish_coin"), stuck.coin);

    // The Cetus bytes could only abort: a Bluefin creation replaces them, once, and they are recorded.
    const moved = await publish(stuck.id, stuck.version, "create_launch");
    assert.deepEqual(venueOf(moved), ["bluefin"]);
    assert.deepEqual(await publish(stuck.id, stuck.version, "create_launch"), moved);
    assert.deepEqual((await history(admin, stuck.id)).map(({ digest, step, reason, outcome }) => ({ digest, step, reason, outcome })),
      [{ digest: stuck.digest, step: "create_launch", reason: "expired", outcome: "open" }]);

    // The draft keeps the venue its creation was built on when Cetus opens again.
    cetus = RULES.cetus_tiers;
    assert.deepEqual(await pool(stuck.id), ["bluefin", 10_000]);

    // A page opened before Cetus closed can lower the first buy too.
    const lowered = await published(0x2a6);
    cetus = {};
    const { version } = await save(lowered.id, lowered.version, { venue: "cetus", first_buy: 1 });
    assert.deepEqual(venueOf(await publish(lowered.id, version, "create_launch")), ["bluefin"]);

    // A post-quantum launch is verified by its creation digest, and moves all the same.
    const postQuantum = await published(0x2a2);
    await admin.query(`UPDATE social_launch_drafts SET publication = publication || jsonb_build_object('postQuantum', $2::jsonb) WHERE draft_id = $1`,
      [postQuantum.id, JSON.stringify({ worker: MIRA.wallet, fee_mist: "10000000", handoff: { digest: freshDigest() } })]);
    cetus = {};
    assert.deepEqual(venueOf(await publish(postQuantum.id, postQuantum.version, "create_launch")), ["bluefin"]);

    // Bytes the sponsor may still submit are kept; once revoked they are replaced. Bytes that landed are never replaced.
    const sponsored = await published(0x2a3, "sponsored");
    const landed = await published(0x2a4);
    cetus = {};
    assert.deepEqual(await publish(sponsored.id, sponsored.version, "create_launch", "sponsored"), sponsored.plan);
    revocable = true;
    assert.notDeepEqual(await publish(sponsored.id, sponsored.version, "create_launch", "sponsored"), sponsored.plan);
    assert.deepEqual(sponsoredVenues, ["cetus", "bluefin"]);
    status = "confirmed";
    assert.deepEqual(await publish(landed.id, landed.version, "create_launch"), landed.plan);

    // Bluefin has no 4% pool: its highest fee is taken. A coin that launched on Cetus stays there.
    const wide = await published(0x2a5);
    await admin.query("UPDATE social_launch_drafts SET body = jsonb_set(body, '{pool_fee}', '40000') WHERE draft_id = $1", [wide.id]);
    cetus = {};
    assert.deepEqual(await pool(wide.id), ["bluefin", 20_000]);
    await admin.query("UPDATE social_launch_drafts SET coin_type = $2, published_launch_id = $3, published_at = now() WHERE draft_id = $1", [landed.id, COIN, OBJECT("1a")]);
    assert.deepEqual(await pool(landed.id), ["cetus", 10_000]);

    // A Cetus creation that landed unseen just before the move is the launch: the draft shows its pool again.
    // The test deployment admits one fee on both venues, so the one the move changed is written here.
    status = "pending";
    const unseen = await published(0x2a7);
    cetus = {};
    assert.deepEqual(venueOf(await publish(unseen.id, unseen.version, "create_launch")), ["bluefin"]);
    await admin.query("UPDATE social_launch_drafts SET body = jsonb_set(body, '{pool_fee}', '20000') WHERE draft_id = $1", [unseen.id]);
    await admin.query("UPDATE social_launch_superseded_plans SET next_check_at = now() WHERE digest = $1", [unseen.digest]);
    const launchedOnCetus = { coin_type: COIN, launch_id: OBJECT("1b"), ticket_id: null };
    await sweepSupersededPlans(webWrites(web), async ({ digest }) => digest === unseen.digest ? { status: "landed", landed: launchedOnCetus } : { status: "not_found" }, THIS_DEPLOYMENT);
    assert.deepEqual([(await read(unseen.id)).published_launch_id, ...await pool(unseen.id)], [OBJECT("1b"), "cetus", 10_000]);
  }));

test("a launch that needs its creation digest never leaves an open creation behind", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    let status: "pending" | "failed" = "pending";
    const routes = make({ ...distinctDigests, canAssignCreatorX: async () => true, resolveCreatorX: async () => "1893456789012345679", publicationStatus: async () => status });
    const recipient = { creator_fee_recipient: "@Mira", x_handle: "PipCoin" };
    const drafts = [
      { name: "X recipient", id: uuid(0x1d9), change: recipient, postQuantum: false },
      { name: "post-quantum", id: uuid(0x1da), change: {}, postQuantum: true },
    ];
    for (const { name, id, change, postQuantum } of drafts) {
      status = "pending";
      const draft = await finishedDraft(routes, png, id, named(change));
      const publish = (step: "publish_coin" | "create_launch") => routes.publish.POST(request(KAI.did, path(id, "/publish"), { method: "POST", json: {
        version: draft.version, step, creator: KAI.wallet, ...(step === "create_launch" ? { coin: CREATION_COIN } : {}),
      } }), testClient());
      const lower = () => routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { version: draft.version, draft: named({ ...change, first_buy: 1 }) } }), testClient());
      await ok<LaunchPublishPlan>(await publish("publish_coin"));
      // Stand in for the worker's publication, as the post-quantum launch test does.
      if (postQuantum) {
        await admin.query(`UPDATE social_launch_drafts SET publication = publication || jsonb_build_object('postQuantum', $2::jsonb) WHERE draft_id = $1`,
          [id, JSON.stringify({ worker: MIRA.wallet, fee_mist: "10000000", handoff: { digest: freshDigest() } })]);
      }
      const plan = await ok<LaunchPublishPlan>(await publish("create_launch"));
      const digest = await storedDigest(admin, id, "create_launch");
      assert.deepEqual(await ok<LaunchPublishPlan>(await publish("create_launch")), plan, name);

      // Still pending, neither a lower first buy nor quotes past their expiry let the creation go.
      await refusal(await lower(), 409, "draft_published");
      await admin.query("UPDATE social_launch_drafts SET publication = jsonb_set(publication, '{steps,create_launch,routeExpiresAtMs}', '1') WHERE draft_id = $1", [id]);
      assert.equal((await refusal(await publish("create_launch"), 400, "invalid_request")).reason, "plan_already_built", name);
      assert.equal(await storedDigest(admin, id, "create_launch"), digest);
      assert.deepEqual(await history(admin, id), [], name);

      // Once it failed it may go, and is recorded void.
      status = "failed";
      await ok<LaunchDraftResponse>(await lower());
      assert.deepEqual((await history(admin, id)).map((row) => [row.digest, row.step, row.outcome]), [[digest, "create_launch", "void"]], name);
    }
  }));

test("two sweepers never claim or settle the same digest", { skip }, () =>
  withDatabase(async ({ admin, web }) => {
    const context = webWrites(web);
    const due: string[] = [];
    for (let index = 0; index < 25; index++) due.push(await seedSuperseded(admin, { draftId: uuid(0x1c10 + Math.floor(index / 4)), due: true, ageSeconds: 600 + index }));

    // One claim holds its rows locked: the other skips them rather than waiting.
    let claimed!: () => void;
    const holding = new Promise<void>((resolve) => (claimed = resolve));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let first: SupersededPlanRow[] = [];
    const held = withTransaction(web, async (tx) => {
      first = await claimSupersededPlans(tx.forModule("social"));
      claimed();
      await gate;
    });
    await holding;
    const second = await withTransaction(web, (tx) => claimSupersededPlans(tx.forModule("social")));
    release();
    await held;
    assert.equal(first.length, 20);
    assert.equal(second.length, 5);
    assert.deepEqual([...first, ...second].map((row) => row.digest).sort(), [...due].sort());
    assert.deepEqual(await withTransaction(web, (tx) => claimSupersededPlans(tx.forModule("social"))), [], "a claimed row is not due again until its next check");

    // Two whole sweeps at once: every due row is read and settled exactly once.
    await admin.query("UPDATE social_launch_superseded_plans SET next_check_at = now() - interval '1 second'");
    const reads = new Map<string, number>();
    const resolve = async (row: SupersededPlanRow): Promise<SupersededVerdict> => {
      reads.set(row.digest, (reads.get(row.digest) ?? 0) + 1);
      return { status: "failed" };
    };
    await Promise.all([sweepSupersededPlans(context, resolve, deploymentIdentity(DEPLOYMENT)), sweepSupersededPlans(context, resolve, deploymentIdentity(DEPLOYMENT))]);
    assert.deepEqual([...reads.keys()].sort(), [...due].sort());
    assert.ok([...reads.values()].every((count) => count === 1));
    assert.equal((await admin.query("SELECT count(*)::int AS open FROM social_launch_superseded_plans WHERE outcome = 'open'")).rows[0].open, 0);
  }));

test("renewing an unpaid post-quantum payment records the old payment and worker bytes void", { skip }, () =>
  withDatabase(async ({ admin, web }) => {
    const context = webWrites(web);
    const draftId = uuid(0x1e0);
    const kind = async (tag: number) => {
      const tx = new Transaction();
      tx.setSender(MIRA.wallet);
      tx.moveCall({ target: "0x2::coin::zero", typeArguments: [CREATE_SUI_QUOTE_TYPE], arguments: [] });
      tx.setGasPayment([{ objectId: OBJECT((0xe0 + tag).toString(16)), version: "1", digest: DIGEST }]);
      tx.setGasBudget(1_000_000n);
      tx.setGasPrice(1_000n);
      return { digest: freshDigest(), transaction: await tx.toJSON() };
    };
    const worker = await kind(1);
    const payment = await kind(2);
    const plan = { draft_id: draftId, version: 1, deployment_fingerprint: deploymentFingerprint(DEPLOYMENT), launchpad_original_package_id: launchpadDeployment(DEPLOYMENT).originalPackageId,
      core_original_package_id: DEPLOYMENT.packages.core.originalPackageId, steps: [{ kind: "publish_coin" as const, transaction: worker.transaction }] };
    const terms = { worker: MIRA.wallet, fee_mist: "10000000" };
    await admin.query(`INSERT INTO social_launch_drafts (draft_id, account_id, version, body, publication) VALUES ($1, $2, 1, '{}'::jsonb, $3::jsonb)`, [draftId, KAI.id,
      JSON.stringify({ creator: KAI.wallet, fee: "wallet", postQuantum: { ...terms, prepayment: { state: "waiting", payment } }, steps: { publish_coin: { digest: worker.digest, plan } } })]);
    const readDraft = async () => ({ draftId, accountId: KAI.id, publication: (await admin.query("SELECT publication FROM social_launch_drafts WHERE draft_id = $1", [draftId])).rows[0].publication });
    let fresh = await kind(3);
    const publisher = { terms, prepare: async () => fresh } as unknown as Parameters<typeof renewPayment>[3];
    const signal = new AbortController().signal;

    const renewed = await kind(4);
    await renewPayment(context, await readDraft(), renewed, publisher, signal);
    assert.deepEqual((await history(admin, draftId)).map(({ digest, step, fee, reason, outcome, wait_s }) => ({ digest, step, fee, reason, outcome, wait_s })).sort((a, b) => a.step.localeCompare(b.step)), [
      { digest: payment.digest, step: "payment", fee: "wallet", reason: "payment_renewed", outcome: "void", wait_s: 600 },
      { digest: worker.digest, step: "publish_coin", fee: "worker", reason: "payment_renewed", outcome: "void", wait_s: 600 },
    ]);
    // The same payment renewed only for fresh worker bytes: the payment is still live and is not recorded.
    const previous = fresh;
    fresh = await kind(5);
    await renewPayment(context, await readDraft(), renewed, publisher, signal);
    const rows = await history(admin, draftId);
    assert.equal(rows.length, 3);
    assert.deepEqual([rows.at(-1)!.digest, rows.at(-1)!.step], [previous.digest, "publish_coin"]);
    assert.equal(rows.some((row) => row.digest === renewed.digest), false);
  }));

/*
 * Adoption, the refund unwind and what the routes say about both
 * (`launch_recovery=1`). The contract's `recovery` and `recovered` read as
 * absent when they do not parse, so these compare whole values, never a parse.
 */
const THIS_DEPLOYMENT = deploymentIdentity(DEPLOYMENT);
const RECOVERY = `&${LAUNCH_RECOVERY_CAPABILITY}=1`;

/** The node as these tests move it: a digest is not found until a test lands it. */
function fakeChain() {
  const held = new Map<string, LandedPlanRead>();
  const asked: string[] = [];
  const down = { value: false };
  const readLandedPlan = async (row: SupersededPlanRow): Promise<LandedPlanRead> => {
    asked.push(row.digest);
    if (down.value) throw new Error("node unavailable");
    return held.get(row.digest) ?? { status: "not_found" };
  };
  return {
    asked,
    down,
    readLandedPlan,
    land: (digest: string, landed: LandedPlan) => void held.set(digest, { status: "landed", landed }),
    sweep: async (admin: Pool, web: Pool) => {
      await admin.query("UPDATE social_launch_superseded_plans SET next_check_at = now() - interval '1 second' WHERE outcome = 'open'");
      await sweepSupersededPlans(webWrites(web), readLandedPlan, THIS_DEPLOYMENT);
    },
  };
}

const launchLanded = (launchId: string): LandedPlan => ({ coin_type: COIN, launch_id: launchId, ticket_id: null });
const coinLanded: LandedPlan = { coin_type: COIN, launch_id: null, ticket_id: OBJECT("7c") };

const publishStep = (routes: Routes, id: string, version: number, step: "publish_coin" | "create_launch", extra: Readonly<{ query?: string; did?: string; fee?: "wallet" | "sponsored" }> = {}) =>
  routes.publish.POST(request(extra.did ?? KAI.did, path(id, "/publish") + (extra.query ?? ""), { method: "POST", json: {
    version, step, creator: KAI.wallet, fee: extra.fee ?? "wallet", ...(step === "create_launch" ? { coin: CREATION_COIN } : {}),
  } }), testClient());
const readDraft = (routes: Routes, id: string, query = RECOVERY) => routes.draft.GET(request(KAI.did, path(id) + query), testClient());
const readList = (routes: Routes, query = RECOVERY, did = KAI.did) => routes.list.GET(request(did, path() + query), testClient());
const changeFirstBuy = (routes: Routes, id: string, version: number, first_buy: number, query = "") =>
  routes.draft.PUT(request(KAI.did, path(id) + query, { method: "PUT", json: { version, draft: named({ first_buy }) } }), testClient());

async function settledMs(admin: Pool, digest: string): Promise<number> {
  return Number((await admin.query<{ ms: string }>("SELECT (extract(epoch FROM settled_at) * 1000)::bigint::text AS ms FROM social_launch_superseded_plans WHERE digest = $1", [digest])).rows[0]!.ms);
}
const outcomes = async (admin: Pool, draftId: string) => Object.fromEntries((await history(admin, draftId)).map(({ digest, outcome }) => [digest, outcome]));
const draftState = async (admin: Pool, id: string) => (await admin.query<{ version: number; coin_type: string | null; launch: string | null; abandoned: boolean; first_buy: number; publishing: boolean }>(
  `SELECT version, coin_type, published_launch_id AS launch, abandoned_at IS NOT NULL AS abandoned, (body->>'first_buy')::float8 AS first_buy, publication IS NOT NULL AS publishing
   FROM social_launch_drafts WHERE draft_id = $1`, [id])).rows[0]!;

/** A draft with its coin published whose wallet-fee creation was replaced by each of `changes`, oldest first. */
async function replacedCreations(admin: Pool, routes: Routes, png: Buffer, id: string, changes: readonly number[]): Promise<Readonly<{ version: number; digests: string[] }>> {
  let { version } = await finishedDraft(routes, png, id);
  await ok(await publishStep(routes, id, version, "publish_coin"));
  const digests: string[] = [];
  for (const amount of changes) {
    await ok(await publishStep(routes, id, version, "create_launch"));
    digests.push((await storedDigest(admin, id, "create_launch"))!);
    version = (await ok<LaunchDraftResponse>(await changeFirstBuy(routes, id, version, amount))).version;
  }
  return { version, digests };
}

/** Errors logged while `run` runs: a landed digest nobody could attach must reach an operator. */
async function loggedErrors(run: () => Promise<unknown>): Promise<string[]> {
  const original = console.error;
  const lines: string[] = [];
  console.error = (...values: unknown[]) => void lines.push(values.map(String).join(" "));
  try {
    await run();
  } finally {
    console.error = original;
  }
  return lines.filter((line) => line.includes("social.launch_superseded_landed"));
}

test("an earlier approval that launched is adopted once, wherever it is found, with the first buy it made", { skip }, () =>
  withDatabase(async ({ admin, web, routes: make, png }) => {
    const chain = fakeChain();
    const routes = make({ ...distinctDigests, readLandedPlan: chain.readLandedPlan, launchMemeType: async () => COIN });
    type Found = (draft: Readonly<{ id: string; version: number; launchId: string }>) => Promise<void>;
    const ways: Record<string, Found> = {
      async "the next create_launch"({ id, version, launchId }) {
        const refused = await refusal(await publishStep(routes, id, version, "create_launch", { query: RECOVERY }), 409, "draft_published");
        assert.equal(refused.published_launch_id, launchId);
      },
      async "a fresh browser asking for the coin"({ id, version, launchId }) {
        const refused = await refusal(await publishStep(routes, id, version, "publish_coin", { query: RECOVERY }), 409, "draft_published");
        assert.equal(refused.published_launch_id, launchId);
      },
      async "another first-buy change"({ id, version, launchId }) {
        const saved = await ok<LaunchDraftResponse>(await changeFirstBuy(routes, id, version, 5, RECOVERY));
        assert.equal(saved.published_launch_id, launchId);
        assert.equal(saved.draft.first_buy, 100);
      },
      "the sweep": () => chain.sweep(admin, web),
      async "the recorded launch"({ id, launchId }) {
        const recorded = await ok<LaunchDraftResponse>(await routes.published.POST(request(KAI.did, path(id, "/published") + RECOVERY, { method: "POST", json: { launch_id: launchId } }), testClient()));
        assert.equal(recorded.recovery?.recovered?.launch_id, launchId, "the answer names what it recovered");
      },
      async "the sweep and the recorded launch at once"({ id, launchId }) {
        const [answer] = await Promise.all([
          routes.published.POST(request(KAI.did, path(id, "/published"), { method: "POST", json: { launch_id: launchId } }), testClient()),
          chain.sweep(admin, web),
        ]);
        await ok(answer);
      },
    };
    for (const [index, [way, find]] of Object.entries(ways).entries()) {
      const id = uuid(0x200 + index);
      const launchId = OBJECT(`1e${index}`);
      const { version, digests } = await replacedCreations(admin, routes, png, id, [50, 20]);
      const [first, second] = digests as [string, string];
      assert.deepEqual((await ok<LaunchDraftResponse>(await readDraft(routes, id))).recovery, { unresolved: 2 }, way);
      chain.land(first, launchLanded(launchId));
      await find({ id, version, launchId });

      assert.deepEqual(await outcomes(admin, id), { [first]: "adopted", [second]: "void" }, way);
      assert.deepEqual(await draftState(admin, id), { version, coin_type: COIN, launch: launchId, abandoned: false, first_buy: 100, publishing: true }, way);
      const at = await settledMs(admin, first);
      assert.deepEqual((await ok<LaunchDraftResponse>(await readDraft(routes, id))).recovery, {
        recovered: { kind: "launch", digest: first, coin_type: COIN, launch_id: launchId, first_buy: { executed: 100, requested: 20 }, reason: "first_buy_changed", recovered_at_ms: at },
        unresolved: 0,
      }, way);
      assert.deepEqual((await ok<LaunchDraftList>(await readList(routes))).recovered?.[0],
        { draft_id: id, symbol: "PIP", kind: "launch", coin_type: COIN, launch_id: launchId, digest: first, adopted: true, at_ms: at }, way);

      // Every later publish names the launch, to a client that reads it.
      assert.equal((await refusal(await publishStep(routes, id, version, "create_launch", { query: RECOVERY }), 409, "draft_published")).published_launch_id, launchId);
      assert.equal("published_launch_id" in await refusal(await publishStep(routes, id, version, "create_launch"), 409, "draft_published"), false);
      // A second sweep finds nothing left to do.
      await chain.sweep(admin, web);
      assert.equal(await settledMs(admin, first), at);
    }
  }));

test("a launch that lands while its replacement is stored is adopted by the next publish, and a drafted replacement wins when it lands", { skip }, () =>
  withDatabase(async ({ admin, web, routes: make, png }) => {
    const chain = fakeChain();
    let onStatus = () => {};
    const routes = make({ ...distinctDigests, readLandedPlan: chain.readLandedPlan, launchMemeType: async () => COIN, publicationStatus: async () => { onStatus(); return "pending"; } });

    // The old bytes land between the status read and the write that drops them.
    const raced = uuid(0x210);
    const { version } = await finishedDraft(routes, png, raced);
    await ok(await publishStep(routes, raced, version, "publish_coin"));
    await ok(await publishStep(routes, raced, version, "create_launch"));
    const old = (await storedDigest(admin, raced, "create_launch"))!;
    onStatus = () => chain.land(old, launchLanded(OBJECT("2a")));
    const changed = await ok<LaunchDraftResponse>(await changeFirstBuy(routes, raced, version, 50));
    onStatus = () => {};
    assert.deepEqual(await outcomes(admin, raced), { [old]: "open" });
    await refusal(await publishStep(routes, raced, changed.version, "create_launch"), 409, "draft_published");
    assert.equal(await storedDigest(admin, raced, "create_launch"), null, "no second creation is built");
    assert.equal((await draftState(admin, raced)).launch, OBJECT("2a"));

    // The draft's own newest creation lands: the replaced one is void and nothing was recovered.
    const newest = uuid(0x211);
    const replaced = await replacedCreations(admin, routes, png, newest, [50]);
    await ok(await publishStep(routes, newest, replaced.version, "create_launch"));
    const recorded = await ok<LaunchDraftResponse>(await routes.published.POST(request(KAI.did, path(newest, "/published") + RECOVERY, { method: "POST", json: { launch_id: OBJECT("2b") } }), testClient()));
    assert.deepEqual(recorded.recovery, { unresolved: 0 });
    assert.equal(recorded.draft.first_buy, 50);
    assert.deepEqual(await outcomes(admin, newest), { [replaced.digests[0]!]: "void" });

    // A plan replaced only for its quotes keeps the draft's first buy, and names its own reason.
    for (const [index, reason] of (["unrouted", "route_expired"] as const).entries()) {
      const id = uuid(0x212 + index);
      const draft = await finishedDraft(routes, png, id);
      await ok(await publishStep(routes, id, draft.version, "publish_coin"));
      await ok(await publishStep(routes, id, draft.version, "create_launch"));
      const digest = (await storedDigest(admin, id, "create_launch"))!;
      const { plan } = (await admin.query<{ step: { plan: LaunchPublishPlan } }>("SELECT publication #> '{steps,create_launch}' AS step FROM social_launch_drafts WHERE draft_id = $1", [id])).rows[0]!.step;
      await withTransaction(web, (tx) => saveLaunchPublication(tx.forModule("social"), KAI.id, id, draft.version, KAI.wallet, "wallet", "create_launch", { digest: freshDigest(), plan }, { digest, reason }, null));
      chain.land(digest, launchLanded(OBJECT(`2c${index}`)));
      await refusal(await publishStep(routes, id, draft.version, "create_launch"), 409, "draft_published");
      assert.deepEqual((await ok<LaunchDraftResponse>(await readDraft(routes, id))).recovery, {
        recovered: { kind: "launch", digest, coin_type: COIN, launch_id: OBJECT(`2c${index}`), reason, recovered_at_ms: await settledMs(admin, digest) }, unresolved: 0,
      });
      assert.equal((await draftState(admin, id)).first_buy, 100);
    }
  }));

test("a revoked sponsored creation is never read again, and one its sponsor may still submit is never replaced", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const chain = fakeChain();
    let status: "pending" | "failed" = "pending";
    let tag = 0;
    const routes = make({
      ...distinctDigests, readLandedPlan: chain.readLandedPlan, publicationStatus: async () => status,
      sponsorCreation: async () => {
        const transaction = new Transaction();
        transaction.setSender(KAI.wallet);
        transaction.setGasBudget(BigInt(3_000_000 + ++tag));
        transaction.setGasPrice(1_000n);
        transaction.setGasPayment([{ objectId: OBJECT("ab"), version: "1", digest: DIGEST }]);
        return { reservation_id: uuid(0x2200 + tag), transaction_bytes: toBase64(await transaction.build()) };
      },
    });
    const id = uuid(0x220);
    const { version } = await finishedDraft(routes, png, id);
    await ok(await publishStep(routes, id, version, "publish_coin", { fee: "sponsored" }));
    await ok(await publishStep(routes, id, version, "create_launch", { fee: "sponsored" }));
    const digest = (await storedDigest(admin, id, "create_launch"))!;
    await refusal(await changeFirstBuy(routes, id, version, 50), 409, "draft_published");
    assert.deepEqual(await history(admin, id), []);

    status = "failed";
    const saved = await ok<LaunchDraftResponse>(await changeFirstBuy(routes, id, version, 50, RECOVERY));
    assert.deepEqual(saved.recovery, { unresolved: 0 });
    assert.deepEqual((await history(admin, id)).map((row) => [row.digest, row.fee, row.outcome, row.reservation_id]), [[digest, "sponsored", "void", uuid(0x2202)]]);
    await ok(await publishStep(routes, id, saved.version, "create_launch", { fee: "sponsored" }));
    assert.deepEqual(chain.asked, []);
  }));

test("the launch is found among forty replaced creations, wherever it sits, and looked for only once the ticket is gone", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const chain = fakeChain();
    let ticket: "held" | "gone" | "unreadable" = "held";
    const routes = make({
      ...distinctDigests, readLandedPlan: chain.readLandedPlan, launchMemeType: async () => COIN,
      ownedObjectRefs: async (ids) => {
        if (ticket === "unreadable") throw new Error("node unavailable");
        return ids.map((object_id) => (ticket === "gone" ? null : { object_id, version: "12", digest: DIGEST, owner: KAI.wallet }));
      },
    });
    const crowded = async (tag: number) => {
      const id = uuid(tag);
      const { version } = await finishedDraft(routes, png, id);
      await ok(await publishStep(routes, id, version, "publish_coin"));
      // The first creation recorded the coin; each of these replaced one.
      await admin.query("UPDATE social_launch_drafts SET coin_type = $2 WHERE draft_id = $1", [id, COIN]);
      const digests: string[] = [];
      for (let index = 0; index < 40; index++) digests.push(await seedSuperseded(admin, { draftId: id, ageSeconds: 4_000 - index }));
      chain.asked.length = 0;
      return { id, version, digests };
    };
    const statesOf = async (id: string) => [...new Set(Object.values(await outcomes(admin, id)))].sort();

    type Press = (draft: Readonly<{ id: string; version: number; launchId: string }>) => Promise<unknown>;
    const presses: Press[] = [
      async ({ id, version }) => refusal(await publishStep(routes, id, version, "create_launch"), 409, "draft_published"),
      async ({ id, version }) => ok(await changeFirstBuy(routes, id, version, 5)),
      async ({ id, launchId }) => ok(await routes.published.POST(request(KAI.did, path(id, "/published"), { method: "POST", json: { launch_id: launchId } }), testClient())),
    ];
    for (const [index, press] of presses.entries()) {
      for (const [turn, found] of (["gone", "unreadable"] as const).entries()) {
        ticket = found;
        const { id, version, digests } = await crowded(0x2e0 + index * 2 + turn);
        const launchId = OBJECT(`e${index}${turn}`);
        chain.land(digests[19]!, launchLanded(launchId));
        await press({ id, version, launchId });
        assert.equal((await draftState(admin, id)).launch, launchId);
        assert.equal((await outcomes(admin, id))[digests[19]!], "adopted");
        assert.deepEqual([...chain.asked].sort(), digests.slice(8).sort(), "newest first, and no further than the batch that held it");
      }
    }

    // While the ticket is there nothing has landed, and no digest is read.
    ticket = "held";
    const waiting = await crowded(0x2f0);
    const { version } = await ok<LaunchDraftResponse>(await changeFirstBuy(routes, waiting.id, waiting.version, 5));
    await ok(await publishStep(routes, waiting.id, version, "create_launch"));
    assert.deepEqual(chain.asked, []);
    // Not knowing about the ticket is no verdict on a row: all are read, and all stay open.
    ticket = "unreadable";
    await changeFirstBuy(routes, waiting.id, version, 6);
    assert.equal(chain.asked.length, 40);
    chain.down.value = true;
    await refusal(await publishStep(routes, waiting.id, version + 1, "create_launch"), 503, "service_unavailable");
    assert.deepEqual(await statesOf(waiting.id), ["open"]);
    assert.equal((await ok<LaunchDraftResponse>(await readDraft(routes, waiting.id))).recovery?.unresolved, 16, "the answer stays within its contract");
  }));

test("a search for the launch that runs out of time continues on the next request, and the ticket check ends with it", { skip }, (t) =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const chain = fakeChain();
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    let limits = new Map<number, AbortController>();
    t.mock.method(AbortSignal, "timeout", (ms: number) => {
      if (ms !== 8_000 && ms !== 2_000) return timeout(ms);
      const limit = new AbortController();
      limits.set(ms, limit);
      return limit.signal;
    });
    let slowAfter = Number.POSITIVE_INFINITY;
    let hungTicket = false;
    let asking: () => void = () => {};
    const readLandedPlan = async (row: SupersededPlanRow): Promise<LandedPlanRead> => {
      if (chain.asked.length < slowAfter) return chain.readLandedPlan(row);
      limits.get(8_000)!.abort();
      throw new Error("out of time");
    };
    const base = make({ ...distinctDigests });
    const routes = make({
      ...distinctDigests, readLandedPlan, launchMemeType: async () => COIN, ownedObjectRefs: async (ids) => {
        if (!hungTicket) return ids.map(() => null);
        asking();
        return new Promise<never>(() => {});
      },
    });
    const crowded = async (tag: number) => {
      const id = uuid(tag);
      const { version } = await finishedDraft(base, png, id);
      await ok(await publishStep(base, id, version, "publish_coin"));
      await admin.query("UPDATE social_launch_drafts SET coin_type = $2 WHERE draft_id = $1", [id, COIN]);
      const digests: string[] = [];
      for (let index = 0; index < 40; index++) digests.push(await seedSuperseded(admin, { draftId: id, ageSeconds: 4_000 - index }));
      chain.asked.length = 0;
      limits = new Map();
      return { id, version, newestFirst: digests.toReversed() };
    };
    const rowsOf = async (id: string) => (await admin.query<{ digest: string; outcome: string; next_check_at: Date | null; due: boolean | null; checked: boolean }>(
      "SELECT digest, outcome, next_check_at, next_check_at <= now() AS due, checked_at IS NOT NULL AS checked FROM social_launch_superseded_plans WHERE draft_id = $1 ORDER BY superseded_at DESC", [id])).rows;

    // The node answers for twenty of forty; the launch is the thirty-first.
    const { id, version, newestFirst } = await crowded(0x2f1);
    const launchId = OBJECT("e50");
    await admin.query("UPDATE social_launch_superseded_plans SET next_check_at = now() + interval '1 hour' WHERE draft_id = $1", [id]);
    const before = await rowsOf(id);
    chain.land(newestFirst[30]!, launchLanded(launchId));
    slowAfter = 20;
    assert.notEqual((await publishStep(routes, id, version, "create_launch")).status, 409);
    assert.equal((await draftState(admin, id)).launch, null);
    assert.deepEqual(chain.asked, newestFirst.slice(0, 20));
    assert.deepEqual(await rowsOf(id), before.map((row, place) => ({ ...row, checked: place < 20 })), "only the answered rows are stamped, and nothing else changes");
    slowAfter = Number.POSITIVE_INFINITY;
    chain.asked.length = 0;
    await refusal(await publishStep(routes, id, version, "create_launch"), 409, "draft_published");
    assert.deepEqual(chain.asked, newestFirst.slice(20, 36), "the next request starts where the last one stopped");
    assert.equal((await draftState(admin, id)).launch, launchId);

    // `/published` records its launch either way; a row it did not reach stays due for the sweep.
    const told = await crowded(0x2f2);
    const toldLaunch = OBJECT("e51");
    chain.land(told.newestFirst[30]!, launchLanded(toldLaunch));
    slowAfter = 20;
    await ok(await routes.published.POST(request(KAI.did, path(told.id, "/published"), { method: "POST", json: { launch_id: toldLaunch } }), testClient()));
    assert.equal((await draftState(admin, told.id)).launch, toldLaunch);
    const unreached = (await rowsOf(told.id))[30]!;
    assert.equal(unreached.outcome, "void");
    assert.equal(unreached.due, true);

    // However long the history, one request asks for 64, and the next one goes on from there.
    slowAfter = Number.POSITIVE_INFINITY;
    const long = await crowded(0x2f5);
    for (let index = 0; index < 30; index++) await seedSuperseded(admin, { draftId: long.id, ageSeconds: 5_000 + index });
    await publishStep(routes, long.id, long.version, "create_launch");
    assert.equal(chain.asked.length, 64);
    await publishStep(routes, long.id, long.version, "create_launch");
    assert.equal(new Set(chain.asked).size, 70);

    // Every row checked before: the least recently checked comes first, newest first among equals.
    const checked = await crowded(0x2f3);
    await admin.query("UPDATE social_launch_superseded_plans SET checked_at = now() - CASE WHEN digest = $2 THEN interval '2 hours' ELSE interval '1 hour' END WHERE draft_id = $1", [checked.id, checked.newestFirst[39]]);
    await publishStep(routes, checked.id, checked.version, "create_launch");
    assert.deepEqual(chain.asked.slice(0, 16), [checked.newestFirst[39], ...checked.newestFirst.slice(0, 15)]);

    // A ticket read that never answers ends at its own limit, and the creations are still read.
    hungTicket = true;
    const hung = await crowded(0x2f4);
    const hungLaunch = OBJECT("e60");
    chain.land(hung.newestFirst[0]!, launchLanded(hungLaunch));
    const ticketAsked = new Promise<void>((resolve) => { asking = resolve; });
    const pressed = publishStep(routes, hung.id, hung.version, "create_launch");
    await ticketAsked;
    assert.deepEqual([[...limits.keys()].sort(), chain.asked.length], [[2_000, 8_000], 0]);
    limits.get(2_000)!.abort();
    await refusal(await pressed, 409, "draft_published");
    assert.equal((await draftState(admin, hung.id)).launch, hungLaunch);
  }));

test("a landed digest its draft cannot take is kept for an operator and logged, never attached", { skip }, () =>
  withDatabase(async ({ admin, web, routes: make, png }) => {
    const chain = fakeChain();
    const routes = make({ ...distinctDigests, readLandedPlan: chain.readLandedPlan });
    const open = async (tag: number) => {
      const id = uuid(tag);
      return { id, digest: (await replacedCreations(admin, routes, png, id, [50])).digests[0]! };
    };
    const assigned = await open(0x230);
    await admin.query("UPDATE social_launch_drafts SET creator_x_subject = '1893456789012345679', creator_x_commitment = $2 WHERE draft_id = $1", [assigned.id, Buffer.alloc(32, 1)]);
    const unread = await open(0x231);
    const otherCoin = await open(0x232);
    const oldDeployment = await open(0x233);
    await admin.query("UPDATE social_launch_superseded_plans SET core_original_package_id = $2 WHERE digest = $1", [oldDeployment.digest, OBJECT("dead")]);
    const noFingerprint = await open(0x234);
    await admin.query("UPDATE social_launch_superseded_plans SET deployment_fingerprint = NULL WHERE digest = $1", [noFingerprint.digest]);
    const foreign = await open(0x235);
    await admin.query("UPDATE social_launch_drafts SET account_id = $2 WHERE draft_id = $1", [foreign.id, MIRA.id]);
    const all = [assigned, unread, otherCoin, oldDeployment, noFingerprint, foreign];
    for (const [index, { digest }] of all.entries()) chain.land(digest, launchLanded(OBJECT(`3a${index}`)));
    chain.land(unread.digest, { coin_type: null, launch_id: null, ticket_id: null });
    chain.land(otherCoin.digest, { coin_type: `${wallet("def")}::pop::POP`, launch_id: OBJECT("3b"), ticket_id: null });

    const logged = await loggedErrors(() => chain.sweep(admin, web));
    for (const { id, digest } of all) {
      assert.equal((await draftState(admin, id)).launch, null);
      assert.equal((await history(admin, id))[0]!.outcome, "landed");
      assert.equal(logged.filter((line) => line.includes(digest)).length, 1);
    }
    assert.equal((await draftState(admin, foreign.id)).first_buy, 50, "another account's draft is untouched");

    // Another account's publish reaches neither the draft nor its history.
    const mine = await open(0x236);
    chain.land(mine.digest, launchLanded(OBJECT("3c")));
    await refusal(await publishStep(routes, mine.id, 1, "create_launch", { did: MIRA.did, query: RECOVERY }), 404, "not_found");
    assert.equal((await history(admin, mine.id))[0]!.outcome, "open");
    assert.deepEqual((await ok<LaunchDraftList>(await readList(routes, RECOVERY, MIRA.did))).recovered, []);
  }));

test("a digest settled as landed before anything could adopt it is read from the chain again, and adopted or reported once", { skip }, () =>
  withDatabase(async ({ admin, web, routes: make, png }) => {
    const chain = fakeChain();
    const routes = make({ ...distinctDigests, readLandedPlan: chain.readLandedPlan, launchMemeType: async () => COIN });
    /** What the record-only sweep left: landed, never due again, its stored effects unreadable. */
    const settledEarlier = async (digest: string) => {
      const { rowCount } = await admin.query("UPDATE social_launch_superseded_plans SET outcome = 'landed', landed = $2::jsonb, settled_at = now(), next_check_at = NULL WHERE digest = $1",
        [digest, JSON.stringify({ coin_type: null, launch_id: null, ticket_id: null })]);
      assert.equal(rowCount, 1);
    };
    type Find = (id: string, version: number, launchId: string) => Promise<unknown>;
    const ways: Find[] = [
      () => chain.sweep(admin, web),
      (id, version) => publishStep(routes, id, version, "create_launch").then((answer) => refusal(answer, 409, "draft_published")),
      (id, _version, launchId) => routes.published.POST(request(KAI.did, path(id, "/published"), { method: "POST", json: { launch_id: launchId } }), testClient()).then((answer) => ok(answer)),
    ];
    for (const [index, find] of ways.entries()) {
      const id = uuid(0x290 + index);
      const launchId = OBJECT(`9a${index}`);
      const { version, digests } = await replacedCreations(admin, routes, png, id, [50]);
      await settledEarlier(digests[0]!);
      chain.land(digests[0]!, launchLanded(launchId));
      await find(id, version, launchId);
      assert.deepEqual(await draftState(admin, id), { version, coin_type: COIN, launch: launchId, abandoned: false, first_buy: 100, publishing: true });
      assert.deepEqual((await ok<LaunchDraftResponse>(await readDraft(routes, id))).recovery?.recovered, {
        kind: "launch", digest: digests[0], coin_type: COIN, launch_id: launchId, first_buy: { executed: 100, requested: 50 }, reason: "first_buy_changed", recovered_at_ms: await settledMs(admin, digests[0]!),
      }, "the chain is believed, not the stored nulls");
    }

    // One nobody can take is reported once; one the node no longer finds waits its turn instead of being read every pass.
    const payment = await seedSuperseded(admin, { draftId: uuid(0x298), step: "payment", reason: "payment_renewed", outcome: "void" });
    const missing = await seedSuperseded(admin, { draftId: uuid(0x299), outcome: "void", ageSeconds: 40 * 86_400 });
    for (const digest of [payment, missing]) await settledEarlier(digest);
    chain.land(payment, { coin_type: null, launch_id: null, ticket_id: null });
    assert.equal((await loggedErrors(() => chain.sweep(admin, web))).length, 1);
    chain.asked.length = 0;
    assert.deepEqual(await loggedErrors(() => chain.sweep(admin, web)), []);
    assert.deepEqual(chain.asked, []);
    const { rows } = await admin.query("SELECT digest, outcome, round(extract(epoch FROM next_check_at - now()) / 3600)::int AS hours FROM social_launch_superseded_plans WHERE digest = ANY($1)", [[payment, missing]]);
    assert.deepEqual(Object.fromEntries(rows.map((row) => [row.digest, [row.outcome, row.hours]])), { [payment]: ["landed", null], [missing]: ["landed", 24] });
  }));

test("a digest two drafts share belongs to the draft that recorded it first, and never attaches to one it does not match", { skip }, () =>
  withDatabase(async ({ admin, web, routes: make, png }) => {
    const chain = fakeChain();
    const routes = make({ ...distinctDigests, readLandedPlan: chain.readLandedPlan, launchMemeType: async () => COIN });
    const [first, second] = [uuid(0x2a0), uuid(0x2a1)];
    await finishedDraft(routes, png, first);
    const { version } = await finishedDraft(routes, png, second);
    await ok(await publishStep(routes, second, version, "publish_coin"));
    await ok(await publishStep(routes, second, version, "create_launch"));
    const digest = (await storedDigest(admin, second, "create_launch"))!;
    await seedSuperseded(admin, { draftId: first, digest });
    await ok(await changeFirstBuy(routes, second, version, 50));
    assert.deepEqual([(await history(admin, first)).length, (await history(admin, second)).length], [1, 0]);

    const before = [await draftState(admin, first), await draftState(admin, second)];
    chain.land(digest, launchLanded(OBJECT("ba")));
    assert.equal((await loggedErrors(() => chain.sweep(admin, web))).length, 1);
    assert.deepEqual([await draftState(admin, first), await draftState(admin, second)], before);
    assert.equal((await history(admin, first))[0]!.outcome, "landed");
    for (const id of [first, second]) assert.deepEqual((await ok<LaunchDraftResponse>(await readDraft(routes, id))).recovery, { unresolved: 0 });
  }));

test("a coin that lands after a reset brings its draft back, once, at the same version", { skip }, () =>
  withDatabase(async ({ admin, web, routes: make, png }) => {
    const chain = fakeChain();
    const routes = make({ ...distinctDigests, readLandedPlan: chain.readLandedPlan, launchMemeType: async () => COIN });
    const abandon = (id: string, creation_stamp?: string) => routes.draft.PUT(request(KAI.did, path(id), { method: "PUT", json: { abandon: true, ...(creation_stamp ? { creation_stamp } : {}) } }), testClient());
    // Both ways a reset abandons: with the draft's stamp, and by reserving the id without one.
    for (const [index, stamped] of [true, false].entries()) {
      const id = uuid(0x240 + index);
      const draft = await finishedDraft(routes, png, id);
      await ok(await publishStep(routes, id, draft.version, "publish_coin"));
      const digest = (await storedDigest(admin, id, "publish_coin"))!;
      // A stamp of another generation resets nothing, so it records nothing.
      await abandon(id, "1.000000");
      assert.deepEqual(await history(admin, id), []);
      await ok(await abandon(id, stamped ? draft.creation_stamp : undefined));
      await refusal(await readDraft(routes, id), 404, "not_found");
      assert.deepEqual((await ok<LaunchDraftList>(await readList(routes))).drafts.map((item) => item.draft_id).includes(id), false);

      chain.land(digest, coinLanded);
      await chain.sweep(admin, web);
      const at = await settledMs(admin, digest);
      const back = await ok<LaunchDraftResponse>(await readDraft(routes, id, `${RECOVERY}&${LAUNCH_COIN_PUBLISHED_CAPABILITY}=1`));
      assert.deepEqual([back.version, back.creation_stamp, back.coin_published, back.published_launch_id], [draft.version, draft.creation_stamp, true, null]);
      assert.deepEqual(back.recovery, { recovered: { kind: "coin", digest, coin_type: COIN, launch_id: null, reason: "abandoned", recovered_at_ms: at }, unresolved: 0 });
      const list = await ok<LaunchDraftList>(await readList(routes));
      assert.equal(list.drafts.some((item) => item.draft_id === id), true);
      const entry = { draft_id: id, symbol: "PIP", kind: "coin", coin_type: COIN, launch_id: null, digest, adopted: true, at_ms: at };
      assert.deepEqual(list.recovered, [entry]);
      await refusal(await abandon(id, draft.creation_stamp), 409, "draft_published");

      // Shown until it launches, however long that takes.
      await admin.query("UPDATE social_launch_superseded_plans SET settled_at = settled_at - interval '60 days' WHERE digest = $1", [digest]);
      assert.equal((await ok<LaunchDraftList>(await readList(routes))).recovered?.length, 1);
      await ok(await publishStep(routes, id, draft.version, "create_launch"));
      await ok(await routes.published.POST(request(KAI.did, path(id, "/published"), { method: "POST", json: { launch_id: OBJECT(`4a${index}`) } }), testClient()));
      assert.deepEqual((await ok<LaunchDraftList>(await readList(routes))).recovered, []);
      // One draft holds a coin: free it for the next.
      await admin.query("UPDATE social_launch_drafts SET coin_type = $2 WHERE draft_id = $1", [id, `${OBJECT(`4b${index}`)}::pip::PIP`]);
    }

    // Built for another deployment, with the ticket elsewhere, or a coin another draft holds: support's, and the draft stays reset.
    for (const [index, spoil] of (["deployment", "ticket", "held"] as const).entries()) {
      const id = uuid(0x248 + index);
      const draft = await finishedDraft(routes, png, id);
      await ok(await publishStep(routes, id, draft.version, "publish_coin"));
      const digest = (await storedDigest(admin, id, "publish_coin"))!;
      await ok(await abandon(id, draft.creation_stamp));
      if (spoil === "deployment") await admin.query("UPDATE social_launch_superseded_plans SET deployment_fingerprint = $2 WHERE digest = $1", [digest, "0".repeat(64)]);
      if (spoil === "held") await admin.query("UPDATE social_launch_drafts SET coin_type = $2 WHERE draft_id = $1", [uuid(0x240), COIN]);
      chain.land(digest, spoil === "ticket" ? { ...coinLanded, ticket_id: null } : coinLanded);
      assert.equal((await loggedErrors(() => chain.sweep(admin, web))).length, 1);
      assert.equal((await draftState(admin, id)).abandoned, true);
      assert.deepEqual((await ok<LaunchDraftList>(await readList(routes))).recovered?.[0],
        { draft_id: id, symbol: "PIP", kind: "coin", coin_type: COIN, launch_id: null, digest, adopted: false, at_ms: await settledMs(admin, digest) });
    }
  }));

test("the list's recoveries are recent, newest first, one per draft and at most five", { skip }, () =>
  withDatabase(async ({ admin, routes: make }) => {
    const routes = make();
    const seed = async (tag: number, input: Readonly<{ outcome: "landed" | "adopted"; days: number; step?: string; draft?: "launched" | "none"; symbol?: string; coin?: string | null }>) => {
      const draftId = uuid(tag);
      if (input.draft !== "none") {
        await admin.query(`INSERT INTO social_launch_drafts (draft_id, account_id, version, body, coin_type, published_launch_id, published_at)
          VALUES ($1, $2, 1, jsonb_build_object('symbol', $3::text), $4, $5, CASE WHEN $5::text IS NULL THEN NULL ELSE now() END) ON CONFLICT DO NOTHING`,
        [draftId, KAI.id, input.symbol ?? "PIP", COIN, input.draft === "launched" ? OBJECT(tag.toString(16)) : null]);
      }
      const digest = await seedSuperseded(admin, { draftId, step: input.step ?? "create_launch", outcome: input.outcome });
      await admin.query("UPDATE social_launch_superseded_plans SET landed = $2::jsonb, settled_at = now() - make_interval(hours => $3) WHERE digest = $1",
        [digest, JSON.stringify({ coin_type: input.coin === undefined ? COIN : input.coin, launch_id: input.step === "publish_coin" ? null : OBJECT("5a"), ticket_id: null }), input.days * 24]);
      return { draftId, digest };
    };
    const list = async () => (await ok<LaunchDraftList>(await readList(routes))).recovered!.map(({ digest, symbol, adopted, kind }) => ({ digest, symbol, adopted, kind }));
    await seed(0x250, { outcome: "adopted", days: 8, draft: "launched" });
    await seed(0x251, { outcome: "landed", days: 31 });
    await seed(0x252, { outcome: "landed", days: 1, coin: null });
    await seed(0x253, { outcome: "landed", days: 1, step: "payment", coin: null });
    assert.deepEqual(await list(), []);

    const launched = await seed(0x254, { outcome: "adopted", days: 6, draft: "launched" });
    const gone = await seed(0x255, { outcome: "landed", days: 29, draft: "none", step: "publish_coin" });
    const long = await seed(0x256, { outcome: "landed", days: 3, symbol: "L".repeat(40) });
    await seed(0x256, { outcome: "landed", days: 4 });
    const expected = [
      { digest: long.digest, symbol: "L".repeat(32), adopted: false, kind: "launch" },
      { digest: launched.digest, symbol: "PIP", adopted: true, kind: "launch" },
      { digest: gone.digest, symbol: "", adopted: false, kind: "coin" },
    ];
    assert.deepEqual(await list(), expected);
    const newer: string[] = [];
    for (let index = 0; index < 3; index++) newer.unshift((await seed(0x257 + index, { outcome: "landed", days: 2 - index / 2 })).digest);
    assert.deepEqual((await list()).map((item) => item.digest), [...newer, long.digest, launched.digest]);
  }));

test("a client that does not ask for recoveries is answered byte for byte as before", { skip }, () =>
  withDatabase(async ({ admin, routes: make, png }) => {
    const chain = fakeChain();
    const routes = make({ ...distinctDigests, readLandedPlan: chain.readLandedPlan });
    const id = uuid(0x260);
    const { version, digests } = await replacedCreations(admin, routes, png, id, [50]);
    const same = async () => {
      const plainDraft = await (await readDraft(routes, id, "")).text();
      const { recovery, ...draft } = JSON.parse(await (await readDraft(routes, id)).text()) as Record<string, unknown>;
      assert.ok(recovery, "asked for, it is always answered");
      assert.equal(plainDraft, JSON.stringify(draft));
      const plainList = await (await readList(routes, "")).text();
      const { recovered, ...list } = JSON.parse(await (await readList(routes)).text()) as Record<string, unknown>;
      assert.ok(Array.isArray(recovered));
      assert.equal(plainList, JSON.stringify(list));
      const conflict = await refusal(await changeFirstBuy(routes, id, 1, 7), 409, version === (await draftState(admin, id)).version && (await draftState(admin, id)).launch ? "draft_published" : "draft_conflict");
      if (conflict.draft) assert.equal("recovery" in (conflict.draft as object), false);
    };
    await same();
    chain.land(digests[0]!, launchLanded(OBJECT("6a")));
    const refused = await publishStep(routes, id, version, "create_launch");
    const text = await refused.text();
    assert.deepEqual(Object.keys((JSON.parse(text) as { error: object }).error), ["code", "message"]);
    assert.equal(await (await publishStep(routes, id, version, "create_launch")).text(), text, "the early refusal reads the same");
    await same();
  }));

/** A worker's world: what each digest did on chain, and a refund that lands when it is executed. */
async function refundWorld(admin: Pool, web: Pool, draftId: string, state: "paid" | "refunding" | "refunded", options: Readonly<{ quotaDay?: string; failed?: boolean }> = {}) {
  const build = async (tag: string) => {
    const tx = new Transaction();
    tx.setSender(MIRA.wallet);
    tx.moveCall({ target: "0x2::coin::zero", typeArguments: [CREATE_SUI_QUOTE_TYPE], arguments: [] });
    tx.setGasPayment([{ objectId: OBJECT(tag), version: "1", digest: DIGEST }]);
    return { digest: freshDigest(), transaction: await tx.toJSON() };
  };
  const [worker, payment, refund] = [await build("f1"), await build("f2"), await build("f3")];
  const landed = new Set<string>(state === "paid" ? [payment.digest] : [payment.digest, refund.digest]);
  const terms = { worker: MIRA.wallet, fee_mist: "10000000" };
  const publisher = {
    terms,
    prepare: async () => refund,
    read: async (digest: string) => {
      if (digest === worker.digest && options.failed) return { $kind: "FailedTransaction", FailedTransaction: { digest } };
      return landed.has(digest) ? { $kind: "Transaction", Transaction: { digest } } : null;
    },
    expiredWithoutExecution: async ({ digest }: { digest: string }) => digest === worker.digest,
    execute: async ({ digest }: { digest: string }) => {
      landed.add(digest);
      return { digest };
    },
  } as unknown as Parameters<typeof settlePrepayment>[2];
  const plan = { draft_id: draftId, version: 4, deployment_fingerprint: THIS_DEPLOYMENT.fingerprint, launchpad_original_package_id: THIS_DEPLOYMENT.launchpadOriginalPackageId,
    core_original_package_id: THIS_DEPLOYMENT.coreOriginalPackageId, steps: [{ kind: "publish_coin", transaction: worker.transaction }] };
  const prepayment = { state, payment, ...(state === "paid" ? {} : { refund }), ...(options.quotaDay ? { quota_day: options.quotaDay } : {}) };
  await admin.query(`INSERT INTO social_launch_drafts (draft_id, account_id, version, body, logo_url, publication, updated_at) VALUES ($1, $2, 4, $3::jsonb, $4, $5::jsonb, now() - interval '2 minutes')`,
    [draftId, KAI.id, JSON.stringify(named()), "https://blob.example/logo.webp", JSON.stringify({ creator: KAI.wallet, fee: "wallet", postQuantum: { ...terms, prepayment }, steps: { publish_coin: { digest: worker.digest, plan } } })]);
  const stored = async () => ({ draftId, accountId: KAI.id, publication: (await admin.query("SELECT publication FROM social_launch_drafts WHERE draft_id = $1", [draftId])).rows[0].publication });
  return { worker, payment, refund, terms, publisher, stored, context: webWrites(web) };
}

const quotaRows = async (admin: Pool) => (await admin.query("SELECT utc_day::text AS day, used, accounts FROM social_launch_post_quantum_quota ORDER BY utc_day")).rows;

test("a refund unwinds its draft once, keeps a live worker publication open, and returns the slot of the day it was paid", { skip }, () =>
  withDatabase(async ({ admin, web, routes: make }) => {
    const routes = make(distinctDigests);
    const signal = new AbortController().signal;
    const day = "2026-12-01";
    await admin.query("INSERT INTO social_launch_post_quantum_quota (utc_day, used, accounts) VALUES ($1, 1, $2::jsonb), ('2026-12-02', 1, $2::jsonb)", [day, JSON.stringify({ [KAI.id]: 1 })]);

    // Two passes settle one refund: one unwinds, the other rereads.
    const raced = uuid(0x270);
    const world = await refundWorld(admin, web, raced, "refunding", { quotaDay: day });
    const draft = await world.stored();
    const results = await Promise.allSettled([settlePrepayment(world.context, draft, world.publisher, signal), settlePrepayment(world.context, draft, world.publisher, signal)]);
    assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
    assert.equal((results.find((result) => result.status === "rejected") as PromiseRejectedResult).reason.code, "draft_conflict");
    const rows = (await history(admin, raced)).map(({ digest, step, creator, fee, reason, outcome, figures, wait_s }) => ({ digest, step, creator, fee, reason, outcome, figures, wait_s })).sort((a, b) => a.step.localeCompare(b.step));
    assert.deepEqual(rows, [
      { digest: world.payment.digest, step: "payment", creator: KAI.wallet, fee: "wallet", reason: "refunded", outcome: "void", figures: { fee_mist: "10000000", refund_digest: world.refund.digest }, wait_s: null },
      { digest: world.worker.digest, step: "publish_coin", creator: KAI.wallet, fee: "worker", reason: "refunded", outcome: "open", figures: null, wait_s: 60 },
    ]);
    assert.deepEqual(await quotaRows(admin), [{ day, used: 0, accounts: { [KAI.id]: 0 } }, { day: "2026-12-02", used: 1, accounts: { [KAI.id]: 1 } }], "the slot returns to the day it was taken, once");
    assert.deepEqual(await draftState(admin, raced), { version: 5, coin_type: null, launch: null, abandoned: false, first_buy: 100, publishing: false });
    const refund = { fee_mist: "10000000", recipient: KAI.wallet, payment_digest: world.payment.digest, refund_digest: world.refund.digest, refunded_at_ms: await settledMs(admin, world.payment.digest) };
    const read = await ok<LaunchDraftResponse>(await readDraft(routes, raced, `${RECOVERY}&prepay=1`));
    assert.deepEqual(read.recovery, { refund, unresolved: 0 });
    assert.equal(read.payment_state, undefined);
    // The old version is told the draft moved on and given it; the draft then saves and publishes again.
    const stale = await refusal(await publishStep(routes, raced, 4, "publish_coin"), 409, "draft_conflict");
    assert.equal((stale.draft as LaunchDraftResponse).publishing, false);
    const saved = await ok<LaunchDraftResponse>(await routes.draft.PUT(request(KAI.did, path(raced), { method: "PUT", json: { version: 5, draft: named({ name: "Pop" }) } }), testClient()));
    await ok(await publishStep(routes, raced, saved.version, "publish_coin"));

    // Refunded before the unwind existed: the sweep unwinds it, and no slot is guessed at.
    const stuck = uuid(0x271);
    const old = await refundWorld(admin, web, stuck, "refunded");
    await recoverPrepayments(old.context, old.publisher, DEPLOYMENT, async () => true);
    assert.deepEqual([(await draftState(admin, stuck)).publishing, (await history(admin, stuck)).length], [false, 2]);
    assert.equal((await quotaRows(admin))[1].used, 1);

    // A worker since replaced: its refunded draft is unwound, and a payment it still holds is left alone.
    const [retired, held] = [uuid(0x273), uuid(0x274)];
    const past = await refundWorld(admin, web, retired, "refunded");
    await refundWorld(admin, web, held, "paid");
    const successor = { ...past.publisher, terms: { ...past.terms, worker: wallet("99") } } as typeof past.publisher;
    await recoverPrepayments(past.context, successor, DEPLOYMENT, async () => true);
    assert.deepEqual([(await draftState(admin, retired)).publishing, (await draftState(admin, held)).publishing], [false, true]);
    assert.deepEqual([(await history(admin, retired)).length, (await history(admin, held)).length], [2, 0]);

    // A publication the node reported failed cannot land: both rows are void.
    const failed = uuid(0x272);
    const dead = await refundWorld(admin, web, failed, "paid", { failed: true });
    assert.deepEqual(await settlePrepayment(dead.context, await dead.stored(), dead.publisher, signal), { refunded: true });
    assert.deepEqual((await history(admin, failed)).map((row) => [row.outcome, row.wait_s]), [["void", null], ["void", null]]);
  }));

test("a refund's worker row is no part of the backlog or the ceiling, and a full history never stops the refund", { skip }, (t) =>
  withDatabase(async ({ admin, web }) => {
    const signal = new AbortController().signal;
    const logs = historyLogs(t);
    const step = "publish_coin";
    const full = uuid(0x276);
    const seeded = await seedOpen(admin, 256, { draftId: full, step });
    const world = await refundWorld(admin, web, full, "refunding");
    assert.deepEqual(await settlePrepayment(world.context, await world.stored(), world.publisher, signal), { refunded: true });
    assert.equal((await draftState(admin, full)).publishing, false);
    assert.deepEqual((await history(admin, full)).map(({ digest }) => digest).sort(), [...seeded, world.worker.digest, world.payment.digest].sort(), "nothing is dropped for it");
    assert.equal((await outcomes(admin, full))[world.worker.digest], "open");

    // Fifteen of the creator's own and the worker's make fifteen: the alert waits for the sixteenth.
    const few = uuid(0x277);
    const refunded = await refundWorld(admin, web, few, "refunding");
    await settlePrepayment(refunded.context, await refunded.stored(), refunded.publisher, signal);
    await seedOpen(admin, 15, { draftId: few, step });
    await recordOpen(web, few, { step });
    assert.deepEqual([logs.outcomes("open_backlog"), logs.errors()], [[], []]);
    await recordOpen(web, few, { step });
    assert.deepEqual(logs.outcomes("open_backlog").map((line) => line.open), [16]);

    // Past the ceiling the creator's oldest goes, never the older worker's.
    const { rows: [oldest] } = await admin.query<{ digest: string }>("SELECT digest FROM social_launch_superseded_plans WHERE draft_id = $1 AND fee = 'wallet' AND outcome = 'open' ORDER BY superseded_at LIMIT 1", [full]);
    await admin.query("UPDATE social_launch_superseded_plans SET superseded_at = now() - interval '1 day' WHERE digest = $1", [world.worker.digest]);
    await recordOpen(web, full, { step });
    assert.deepEqual(logs.errors().map(({ outcome, digest }) => [outcome, digest]), [["dropped", oldest!.digest]]);
    assert.equal((await outcomes(admin, full))[world.worker.digest], "open");
  }));

test("worker bytes that land after their refund, and a late payment, are an operator's: logged once and not attached", { skip }, () =>
  withDatabase(async ({ admin, web, routes: make }) => {
    const chain = fakeChain();
    const routes = make();
    const id = uuid(0x280);
    const world = await refundWorld(admin, web, id, "refunding");
    await settlePrepayment(world.context, await world.stored(), world.publisher, new AbortController().signal);
    // Not on chain: the worker's row stays open, and the sweep voids nothing.
    assert.deepEqual(await loggedErrors(() => chain.sweep(admin, web)), []);
    assert.equal((await outcomes(admin, id))[world.worker.digest], "open");

    const late = await seedSuperseded(admin, { draftId: id, step: "payment", reason: "payment_renewed", outcome: "void", due: true });
    chain.land(late, { coin_type: null, launch_id: null, ticket_id: null });
    chain.land(world.worker.digest, { ...coinLanded, ticket_id: null });
    const logged = await loggedErrors(() => chain.sweep(admin, web));
    assert.deepEqual([late, world.worker.digest].map((digest) => logged.filter((line) => line.includes(digest)).length), [1, 1]);
    assert.deepEqual(await outcomes(admin, id), { [world.payment.digest]: "void", [world.worker.digest]: "landed", [late]: "landed" });
    assert.deepEqual(await loggedErrors(() => chain.sweep(admin, web)), [], "each is reported once");
    assert.equal((await draftState(admin, id)).coin_type, null);
    assert.deepEqual((await ok<LaunchDraftList>(await readList(routes))).recovered, [
      { draft_id: id, symbol: "PIP", kind: "coin", coin_type: COIN, launch_id: null, digest: world.worker.digest, adopted: false, at_ms: await settledMs(admin, world.worker.digest) },
    ], "a payment has no coin to name, so only the operator hears of it");
    assert.equal((await ok<LaunchDraftResponse>(await readDraft(routes, id))).recovery?.recovered, undefined);
  }));

/** 0222 as it meets an installation the record-only code has been running on. */
async function rerun0222(admin: Pool): Promise<void> {
  const connection = await admin.connect();
  try {
    await connection.query("BEGIN");
    for (const direction of ["down", "up"]) {
      await connection.query(await readFile(new URL(`../../../../../core/src/modules/database/migrations/0222_launch_pq_quota_refund.${direction}.sql`, import.meta.url), "utf8"));
    }
    await connection.query("COMMIT");
  } finally {
    connection.release();
  }
}

test("a launch recorded while the node could not answer gets its first buy back from the sweep", { skip }, () =>
  withDatabase(async ({ admin, web, routes: make, png }) => {
    const chain = fakeChain();
    const routes = make({ ...distinctDigests, readLandedPlan: chain.readLandedPlan, launchMemeType: async () => COIN });
    const adopted = async (id: string, digest: string, launchId: string) => {
      assert.equal((await draftState(admin, id)).first_buy, 100);
      assert.deepEqual((await ok<LaunchDraftResponse>(await readDraft(routes, id))).recovery, {
        recovered: { kind: "launch", digest, coin_type: COIN, launch_id: launchId, first_buy: { executed: 100, requested: 20 }, reason: "first_buy_changed", recovered_at_ms: await settledMs(admin, digest) },
        unresolved: 0,
      });
    };
    const due = async (id: string) => (await admin.query("SELECT digest, outcome, next_check_at <= now() AS due FROM social_launch_superseded_plans WHERE draft_id = $1 ORDER BY superseded_at", [id])).rows;
    /** One sweep of what is due already: nothing here may need its schedule pulled forward. */
    const sweep = () => sweepSupersededPlans(webWrites(web), chain.readLandedPlan, THIS_DEPLOYMENT);

    // `/published` cannot read either row: both go void and stay due.
    const failed = uuid(0x2c0);
    const first = (await replacedCreations(admin, routes, png, failed, [50, 20])).digests as [string, string];
    chain.land(first[0], launchLanded(OBJECT("c0")));
    chain.down.value = true;
    const recorded = await ok<LaunchDraftResponse>(await routes.published.POST(request(KAI.did, path(failed, "/published") + RECOVERY, { method: "POST", json: { launch_id: OBJECT("c0") } }), testClient()));
    assert.deepEqual(recorded.recovery, { unresolved: 0 });
    assert.deepEqual(await due(failed), first.map((digest) => ({ digest, outcome: "void", due: true })));
    chain.down.value = false;
    await sweep();
    assert.deepEqual(await due(failed), [{ digest: first[0], outcome: "adopted", due: null }, { digest: first[1], outcome: "void", due: false }]);
    await adopted(failed, first[0], OBJECT("c0"));

    // The launch is already recorded when a second writer arrives without an answer for the rows.
    const already = uuid(0x2c1);
    const second = (await replacedCreations(admin, routes, png, already, [50, 20])).digests as [string, string];
    chain.land(second[0], launchLanded(OBJECT("c1")));
    await admin.query("UPDATE social_launch_drafts SET published_launch_id = $2, published_at = now() WHERE draft_id = $1", [already, OBJECT("c1")]);
    const answered = new Map([[second[1], { status: "not_found" } as const]]);
    assert.equal((await withTransaction(web, (tx) => recordLaunchPublished(tx.forModule("social"), KAI.id, already, OBJECT("c1"), undefined, answered))).kind, "already");
    assert.deepEqual(await due(already), [{ digest: second[0], outcome: "void", due: true }, { digest: second[1], outcome: "void", due: false }], "a node that found neither may lag: the missing one is asked about again later");
    await sweep();
    await adopted(already, second[0], OBJECT("c1"));

    // The sweep's own node lags too: the row it misses is asked about once more, ten minutes after it went void.
    const lagging = uuid(0x2c3);
    const late = (await replacedCreations(admin, routes, png, lagging, [50, 20])).digests as [string, string];
    chain.down.value = true;
    await ok<LaunchDraftResponse>(await routes.published.POST(request(KAI.did, path(lagging, "/published") + RECOVERY, { method: "POST", json: { launch_id: OBJECT("c3") } }), testClient()));
    chain.down.value = false;
    await sweep();
    assert.deepEqual(await due(lagging), late.map((digest) => ({ digest, outcome: "void", due: false })));
    chain.land(late[0], launchLanded(OBJECT("c3")));
    await admin.query("UPDATE social_launch_superseded_plans SET settled_at = settled_at - interval '10 minutes', next_check_at = next_check_at - interval '10 minutes' WHERE draft_id = $1", [lagging]);
    await sweep();
    assert.deepEqual(await due(lagging), [{ digest: late[0], outcome: "adopted", due: null }, { digest: late[1], outcome: "void", due: null }]);
    await adopted(lagging, late[0], OBJECT("c3"));

    // Recorded before adoption existed: 0222 asks again, and an unavailable node does not use up that one check.
    const earlier = uuid(0x2c2);
    const third = (await replacedCreations(admin, routes, png, earlier, [50, 20])).digests as [string, string];
    chain.land(third[0], launchLanded(OBJECT("c2")));
    await admin.query("UPDATE social_launch_drafts SET published_launch_id = $2, published_at = now() WHERE draft_id = $1", [earlier, OBJECT("c2")]);
    await admin.query("UPDATE social_launch_superseded_plans SET outcome = 'void', settled_at = now() - interval '1 hour', next_check_at = NULL WHERE draft_id = $1", [earlier]);
    await rerun0222(admin);
    chain.down.value = true;
    await sweep();
    chain.down.value = false;
    const { rows } = await admin.query("SELECT outcome, round(extract(epoch FROM next_check_at - now()) / 60)::int AS minutes FROM social_launch_superseded_plans WHERE draft_id = $1", [earlier]);
    assert.deepEqual(rows, [{ outcome: "void", minutes: 10 }, { outcome: "void", minutes: 10 }], "a failed read leaves the row due again");
    await admin.query("UPDATE social_launch_superseded_plans SET next_check_at = now() - interval '1 second' WHERE draft_id = $1", [earlier]);
    await sweep();
    await adopted(earlier, third[0], OBJECT("c2"));
    assert.deepEqual((await due(earlier)).map((row) => row.due), [null, null], "a read that succeeds is the last");
  }));

test("pruning a long history never drops a void digest the node has yet to answer for", { skip }, () =>
  withDatabase(async ({ admin, web }) => {
    const draftId = uuid(0x2c8);
    const waiting = await seedSuperseded(admin, { draftId, outcome: "void", ageSeconds: 1_000, due: true });
    const done = await seedSuperseded(admin, { draftId, outcome: "void", ageSeconds: 999 });
    for (let index = 0; index < 32; index++) await seedSuperseded(admin, { draftId, outcome: "void", ageSeconds: index });
    await withTransaction(web, (tx) => pruneSupersededPlans(tx.forModule("social"), draftId, "create_launch"));
    const kept = await outcomes(admin, draftId);
    assert.deepEqual([Object.keys(kept).length, waiting in kept, done in kept], [33, true, false]);
  }));

test("an adopted launch restores the first buy it made whatever replaced it, and says so only for a first-buy change", { skip }, () =>
  withDatabase(async ({ admin, web, routes: make, png }) => {
    const chain = fakeChain();
    const routes = make({ ...distinctDigests, readLandedPlan: chain.readLandedPlan, launchMemeType: async () => COIN });
    // Its quotes expire, the plan that replaces it is dropped by a first-buy change, and then it lands.
    const expired = uuid(0x2d0);
    const { version } = await finishedDraft(routes, png, expired);
    await ok(await publishStep(routes, expired, version, "publish_coin"));
    await ok(await publishStep(routes, expired, version, "create_launch"));
    const { digest, plan } = (await admin.query<{ step: { digest: string; plan: LaunchPublishPlan } }>("SELECT publication #> '{steps,create_launch}' AS step FROM social_launch_drafts WHERE draft_id = $1", [expired])).rows[0]!.step;
    const renewed = freshDigest();
    await withTransaction(web, (tx) => saveLaunchPublication(tx.forModule("social"), KAI.id, expired, version, KAI.wallet, "wallet", "create_launch", { digest: renewed, plan }, { digest, reason: "route_expired" }, null));
    await ok(await changeFirstBuy(routes, expired, version, 50));
    chain.land(digest, launchLanded(OBJECT("d0")));
    await chain.sweep(admin, web);
    assert.deepEqual(await outcomes(admin, expired), { [digest]: "adopted", [renewed]: "void" });
    assert.equal((await draftState(admin, expired)).first_buy, 100);
    assert.deepEqual((await ok<LaunchDraftResponse>(await readDraft(routes, expired))).recovery, {
      recovered: { kind: "launch", digest, coin_type: COIN, launch_id: OBJECT("d0"), reason: "route_expired", recovered_at_ms: await settledMs(admin, digest) }, unresolved: 0,
    });

    // Changed and changed back: the launch did what the draft says, so there is nothing to explain.
    const back = uuid(0x2d1);
    const { digests } = await replacedCreations(admin, routes, png, back, [50, 100]);
    chain.land(digests[0]!, launchLanded(OBJECT("d1")));
    await chain.sweep(admin, web);
    assert.equal((await draftState(admin, back)).first_buy, 100);
    assert.deepEqual((await ok<LaunchDraftResponse>(await readDraft(routes, back))).recovery, {
      recovered: { kind: "launch", digest: digests[0], coin_type: COIN, launch_id: OBJECT("d1"), reason: "first_buy_changed", recovered_at_ms: await settledMs(admin, digests[0]!) }, unresolved: 0,
    });
  }));

test("0222 asks again about digests voided before adoption, launched drafts included, but not about payments, and indexes the sweep's claim", { skip }, () =>
  withDatabase(async ({ admin }) => {
    const launched = uuid(0x2b0);
    await admin.query(`INSERT INTO social_launch_drafts (draft_id, account_id, version, body, coin_type, published_launch_id, published_at) VALUES ($1, $2, 1, '{}', $3, $4, now())`, [launched, KAI.id, COIN, OBJECT("cb")]);
    const draftId = uuid(0x2b1);
    const due = [await seedSuperseded(admin, { draftId, outcome: "void" }), await seedSuperseded(admin, { draftId, outcome: "void", step: "publish_coin", reason: "abandoned" })];
    due.push(await seedSuperseded(admin, { draftId: launched, outcome: "void" }));
    await seedSuperseded(admin, { draftId, outcome: "void", step: "payment", reason: "refunded" });
    await seedSuperseded(admin, { draftId, outcome: "landed" });
    await rerun0222(admin);
    const { rows } = await admin.query<{ digest: string }>("SELECT digest FROM social_launch_superseded_plans WHERE next_check_at IS NOT NULL");
    assert.deepEqual(rows.map((row) => row.digest).sort(), due.sort());
    const connection = await admin.connect();
    try {
      await connection.query("SET enable_seqscan = off");
      const plan = (await connection.query<{ "QUERY PLAN": string }>(`EXPLAIN SELECT digest FROM social_launch_superseded_plans q WHERE ${SUPERSEDED_DUE_SQL("q")}`)).rows.map((row) => row["QUERY PLAN"]).join("\n");
      for (const index of ["social_launch_superseded_due_idx", "social_launch_superseded_unreviewed_idx"]) assert.match(plan, new RegExp(index));
      assert.doesNotMatch(plan, /Seq Scan/);
    } finally {
      await connection.query("RESET enable_seqscan");
      connection.release();
    }
  }));

test("0222 lets a quota day reach zero, and its down migration restores the old check", { skip }, () =>
  withDatabase(async ({ admin }) => {
    const down = await readFile(new URL("../../../../../core/src/modules/database/migrations/0222_launch_pq_quota_refund.down.sql", import.meta.url), "utf8");
    const set = (used: number) => admin.query("INSERT INTO social_launch_post_quantum_quota (utc_day, used, accounts) VALUES ('2026-12-03', $1, '{}') ON CONFLICT (utc_day) DO UPDATE SET used = $1", [used]);
    await set(0);
    await assert.rejects(set(11), { code: "23514" });
    await assert.rejects(set(-1), { code: "23514" });
    const connection = await admin.connect();
    try {
      await connection.query("BEGIN");
      await connection.query(down);
      await connection.query("COMMIT");
    } finally {
      connection.release();
    }
    assert.deepEqual(await quotaRows(admin), []);
    await assert.rejects(set(0), { code: "23514" });
  }));
