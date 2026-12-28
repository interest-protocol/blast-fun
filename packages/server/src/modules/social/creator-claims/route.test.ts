import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";

import { bcs } from "@mysten/sui/bcs";
import { Ed25519Keypair, Ed25519PublicKey } from "@mysten/sui/keypairs/ed25519";
import { toHex } from "@mysten/sui/utils";
import sharp from "sharp";
import type { Pool, QueryResult, QueryResultRow } from "pg";
import { encodeCreatorClaimMessage, type CreatorRecipient, type LaunchState } from "@interest-protocol/blast-sdk/launchpad";

import { createPrivyTokenVerifier } from "@blast/core/lib/privy-adapter/token-verifier.ts";
import type { RateBucket, RateLimitDecision, RateLimitPort, RateLimitSubject } from "@blast/core/lib/web-security/rate-limits.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import { CREATOR_BANNER_PATH, CREATOR_CAPS_PATH, CREATOR_COMMITMENT_PATH, CREATOR_LINKS_PATH, type CreatorCapsClaim } from "@blast/core/modules/social/contracts/creator-claims.ts";
import { SOCIAL_ERRORS, type SocialErrorCode } from "@blast/core/modules/social/contracts/errors.ts";
import type { SocialAccount } from "@blast/core/modules/social/contracts/me.ts";
import { SOCIAL_WALLET_SESSION_COOKIE } from "@blast/core/modules/social/contracts/wallet-sign-in.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import type { CreatorCapsChain, CreatorCapsSimulation } from "./chain.ts";
import { CREATOR_CLAIM_ATTESTATION_MS, createCreatorClaimRoutes, type CreatorCapsSponsorRequest } from "./route.ts";
import { creatorClaimSigner, creatorClaimSignerFromEnvironment, type CreatorClaimSigner } from "./signer.ts";

/**
 * The creator commitment and creator-caps routes without a database or node: who may claim
 * (the launch's recipient, read from the chain), the attestation the contract verifies, the
 * signer the chain must hold, the dry run, and the sponsor. The SQL is `commitment.ts`'s.
 */

const NOW = 1_791_000_000_000;
const ORIGIN = "https://blast.fun";
const APP_ID = "social-creator-claims-app";
const DID = "did:privy:creator-claims-caller";
const EMBEDDED = `0x${"e3".repeat(32)}`;
const SESSION = "s".repeat(43);
const SESSION_WALLET = `0x${"5e".repeat(32)}`;
const LAUNCH_ID = `0x${"1a".repeat(32)}`;
const MEME = `0x${"c0".repeat(32)}::meme::MEME`;
const OWN = new Uint8Array(32).fill(7);
const OTHER = new Uint8Array(32).fill(9);
const DRAFT_ID = "00000000-0000-4000-8000-0000000d0001";
const X_RECIPIENT = "18934567890123456789";
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });

function bearer(): string {
  const now = Math.floor(Date.now() / 1_000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "ES256", typ: "JWT" });
  const payload = encode({ aud: APP_ID, exp: now + 3_600, iat: now - 60, iss: "privy.io", sid: "s-1", sub: DID });
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), { dsaEncoding: "ieee-p1363", key: keys.privateKey });
  return `Bearer ${header}.${payload}.${signature.toString("base64url")}`;
}

const ACCOUNT: SocialAccount = {
  account_id: "00000000-0000-4000-8000-0000000c0001",
  kind: "new",
  callsign: "creator_pilot",
  display_name: null,
  avatar_url: null,
  x_handle: null,
  verified: false,
  onboarding: { shown: true, completed: true },
  privacy: "public",
  sharing_since_ms: null,
};

class MemoryLimiter implements RateLimitPort {
  async consume(bucket: RateBucket, subject: RateLimitSubject): Promise<RateLimitDecision> {
    void subject;
    return { allowed: true, bucket, policyVersion: 1, retryAfterSeconds: 0 };
  }
}

const rows = <Row extends QueryResultRow>(list: Row[]): QueryResult<Row> => ({ rows: list, rowCount: list.length, command: "SELECT", oid: 0, fields: [] });

const METADATA_CAP = `0x${"ca".repeat(32)}`;

function launchOf(recipient: CreatorRecipient): LaunchState {
  return {
    objectId: LAUNCH_ID, initialSharedVersion: "41", mutable: true, memeType: MEME, quoteType: "0x2::sui::SUI", creatorRecipient: recipient,
    creatorMetadataCapId: recipient === null ? METADATA_CAP : null,
  } as unknown as LaunchState;
}

type Options = Readonly<{
  recipient?: CreatorRecipient;
  launch?: "absent";
  chain?: "off";
  missingWallet?: boolean;
  stored?: Uint8Array | null;
  xAssignment?: Readonly<{ launchId: string; commitment: Uint8Array; subject: string }>;
  linkedXSubject?: (did: string) => Promise<string | null>;
  signer?: CreatorClaimSigner | null;
  chainKey?: Uint8Array;
  simulation?: CreatorCapsSimulation;
  /** The launch already holds fees for its creator. */
  fees?: boolean;
  /** The claim with those fees in it aborts. */
  feesAbort?: boolean;
  feesUnreadable?: boolean;
  sponsor?: (request: CreatorCapsSponsorRequest) => Promise<never>;
  /** The account's wallets, as `readAccountAddresses` lists them. */
  wallets?: readonly string[];
  /** Who holds the claimed metadata cap. */
  capOwner?: string;
  noStore?: boolean;
  /** The database refuses the banner's write. */
  coverWriteFails?: boolean;
  /** The launch's Blast publication body; absent: none. */
  draft?: Record<string, string>;
}>;

function harness(options: Options = {}) {
  let stored = options.stored === undefined ? OWN : options.stored;
  const signer = options.signer === undefined ? creatorClaimSigner(Ed25519Keypair.generate()) : options.signer;
  const built: Parameters<CreatorCapsChain["kind"]>[0][] = [];
  const sponsored: CreatorCapsSponsorRequest[] = [];
  const minted: unknown[][] = [];
  const signed: Uint8Array[] = [];
  let draft = options.draft;
  let coverUrl: string | null = null;
  const retired: unknown[] = [];
  const files = new Map<string, Buffer>();
  // The published launch draft and the account's wallets: what the links editor reads and writes.
  const linkQuery = (text: string, values: readonly unknown[]) => {
    if (text.includes("SELECT mine.address")) return rows((options.wallets ?? []).map((address) => ({ address })));
    const published = Boolean(draft) && values[0] === LAUNCH_ID;
    if (text.startsWith("UPDATE social_launch_drafts SET body") && published) draft = { ...draft, ...JSON.parse(values[1] as string) };
    if (text.startsWith("SELECT draft_id::text")) return rows(published ? [{ draft_id: DRAFT_ID, cover_url: coverUrl }] : []);
    if (text.startsWith("UPDATE social_launch_drafts SET cover_key") && options.coverWriteFails) throw new Error("write refused");
    if (text.startsWith("UPDATE social_launch_drafts SET cover_key")) coverUrl = values[2] as string | null;
    if (text.startsWith("INSERT INTO social_launch_retired_media")) retired.push(values[1]);
    if (text.startsWith("SELECT body, cover_key") || text.startsWith("UPDATE social_launch_drafts SET body")) {
      return { ...rows(published ? [{ body: draft, cover_key: null, cover_url: null, cover_width: null, cover_height: null, cover_source_width: null, cover_source_height: null }] : []), command: "UPDATE" };
    }
    return null;
  };
  const query = async (text: string, values: readonly unknown[] = []) => {
    const assignment = options.xAssignment;
    const link = linkQuery(text, values);
    if (link) return link;
    if (text.includes("d.creator_x_subject") && assignment) return rows([{
      launch_id: assignment.launchId, creator_x_subject: assignment.subject, creator_x_commitment: Buffer.from(assignment.commitment),
      coin_type: MEME, symbol: "MEME", logo_url: null,
    }]);
    if (text.includes("AS recipients") && assignment && assignment.launchId === values[0]) {
      return rows([{
        published_launch_id: assignment.launchId,
        creator_x_commitment: Buffer.from(assignment.commitment),
        creator_x_subject: assignment.subject,
      }]);
    }
    if (/^INSERT INTO social_creator_commitments/.test(text)) {
      minted.push([...values]);
      stored ??= values[1] as Buffer;
    }
    const list = /^SELECT commitment/.test(text) && stored ? [{ commitment: Buffer.from(stored) }] : [];
    return { ...rows(list), command: "COMMIT" };
  };
  const primary = { async connect() { return { on() {}, removeListener() {}, release() {}, query }; } } as unknown as Pool;
  const kit = createSocialRouteKit({
    tradingVisible: () => true,
    expectedOrigin: ORIGIN,
    verifyAccessToken: createPrivyTokenVerifier({ appId: APP_ID, verificationKey: keys.publicKey.export({ format: "pem", type: "spki" }).toString() }),
    limiter: new MemoryLimiter(),
    accounts: {
      async resolve(did) { return did === DID ? ACCOUNT : null; },
      async resolveWallet(address) { return address === SESSION_WALLET ? ACCOUNT : null; },
    },
    walletSessions: { async live(token) { return token === SESSION ? { address: SESSION_WALLET } : null; } },
    primary: () => primary,
    metricSampleRate: 0,
  });
  const chain: CreatorCapsChain = {
    async launch(launchId) {
      assert.equal(launchId, LAUNCH_ID);
      return options.launch === "absent" ? null : launchOf(options.recipient === undefined ? { kind: "account", accountCommitment: OWN } : options.recipient);
    },
    async addressOwner(objectId) {
      assert.equal(objectId, METADATA_CAP);
      return options.capOwner ?? null;
    },
    async signerPublicKeys() {
      const key = options.chainKey ?? signer?.publicKey;
      return key ? [Buffer.from(key).toString("hex")] : [];
    },
    async kind(input) {
      built.push(input);
      if (input.fees && options.feesUnreadable) throw new Error("the vault did not answer");
      const fees = input.fees && options.fees === true;
      return { kindBytes: new Uint8Array(fees ? [1, 2, 3, 4] : [1, 2, 3]), fees };
    },
    async simulate(kind) {
      if (options.feesAbort && kind.length === 4) return { status: "failure", reason: "vault:3" };
      return options.simulation ?? { status: "success" };
    },
  };
  const routes = createCreatorClaimRoutes({
    kit,
    database: () => ({ async read<Row extends QueryResultRow>(text: string, values?: readonly unknown[]) { return (await query(text, values)) as unknown as QueryResult<Row>; } }),
    chain: async () => (options.chain === "off" ? null : chain),
    readPublishedLaunch: async () => null,
    launchAssets: () => options.noStore ? null : {
      async write(key, bytes) {
        files.set(key, bytes);
        return { url: `https://blob.example/${key}` };
      },
      async remove() {},
    },
    signer: () => signer && {
      publicKey: signer.publicKey,
      sign(message) {
        signed.push(message);
        return signer.sign(message);
      },
    },
    blastWallet: async (caller) => (caller.kind === "privy" ? (options.missingWallet ? null : EMBEDDED) : caller.address),
    linkedXSubject: options.linkedXSubject ?? (async () => null),
    sponsor: options.sponsor ?? (async (request) => {
      sponsored.push(request);
      return { reservation_id: "r-1", transaction_bytes: "AA==", sponsor_signature: "", expires_at_ms: NOW + 110_000, gas_budget: "5000000" };
    }),
    now: () => NOW,
  });
  const auth = (as: "embedded" | "session" | "none"): Record<string, string> =>
    as === "embedded" ? { authorization: bearer() } : as === "session" ? { cookie: `${SOCIAL_WALLET_SESSION_COOKIE}=${SESSION}`, "sec-fetch-site": "same-origin" } : {};
  return {
    draft: () => draft,
    files,
    retired,
    coverUrl: () => coverUrl,
    banner(picture: Blob | null, as: "embedded" | "session" | "none" = "embedded") {
      const body = new FormData();
      if (picture) body.set("cover", picture, "banner");
      const url = `${ORIGIN}${CREATOR_BANNER_PATH}?launch_id=${LAUNCH_ID}`;
      const headers = { origin: ORIGIN, ...auth(as) };
      return picture ? routes.uploadBanner(new Request(url, { method: "POST", headers, body }), testClient())
        : routes.removeBanner(new Request(url, { method: "DELETE", headers }), testClient());
    },
    links: (as: "embedded" | "session" | "none" = "embedded") =>
      routes.readLinks(new Request(`${ORIGIN}${CREATOR_LINKS_PATH}?launch_id=${LAUNCH_ID}`, { headers: { origin: ORIGIN, ...auth(as) } }), testClient()),
    editLinks: (body: unknown, as: "embedded" | "session" | "none" = "embedded") =>
      routes.writeLinks(new Request(`${ORIGIN}${CREATOR_LINKS_PATH}`, {
        method: "PUT",
        headers: { origin: ORIGIN, "content-type": "application/json", ...auth(as) },
        body: JSON.stringify(body),
      }), testClient()),
    signer,
    built,
    sponsored,
    minted,
    signed,
    commitment: (as: "embedded" | "session" | "none" = "embedded") =>
      routes.commitment(new Request(`${ORIGIN}${CREATOR_COMMITMENT_PATH}`, { headers: { origin: ORIGIN, ...auth(as) } }), testClient()),
    peek: (as: "embedded" | "session" = "embedded") =>
      routes.commitment(new Request(`${ORIGIN}${CREATOR_COMMITMENT_PATH}?peek=1`, { headers: { origin: ORIGIN, ...auth(as) } }), testClient()),
    inbox: (query = "inbox=1", as: "embedded" | "session" | "none" = "embedded") =>
      routes.eligibility(new Request(`${ORIGIN}${CREATOR_CAPS_PATH}?${query}`, { headers: { origin: ORIGIN, ...auth(as) } }), testClient()),
    eligibility: () => routes.eligibility(new Request(`${ORIGIN}${CREATOR_CAPS_PATH}?launch_id=${LAUNCH_ID}`, {
      headers: { origin: ORIGIN, ...auth("embedded") },
    }), testClient()),
    caps: (body: unknown, as: "embedded" | "session" | "none" = "embedded", query = "") =>
      routes.caps(new Request(`${ORIGIN}${CREATOR_CAPS_PATH}${query}`, {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json", ...auth(as) },
        body: JSON.stringify(body),
      }), testClient()),
  };
}

async function assertError(response: Response, code: SocialErrorCode): Promise<void> {
  const body = (await response.json()) as { error: { code: string } };
  assert.equal(body.error.code, code, JSON.stringify(body));
  assert.equal(response.status, SOCIAL_ERRORS[code].status);
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
}

async function claimOf(response: Response): Promise<CreatorCapsClaim> {
  const body = (await response.json()) as CreatorCapsClaim;
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  return body;
}

test("both routes need a signed-in account", async () => {
  const h = harness();
  await assertError(await h.commitment("none"), "unauthorized");
  await assertError(await h.caps({ launch_id: LAUNCH_ID }, "none"), "unauthorized");
});

test("the commitment is the stored one, or 32 random bytes minted once on first read", async () => {
  const kept = harness();
  assert.deepEqual(await (await kept.commitment()).json(), { account_commitment: toHex(OWN) });
  assert.equal(kept.minted.length, 0);

  const fresh = harness({ stored: null });
  const body = (await (await fresh.commitment("session")).json()) as { account_commitment: string };
  assert.match(body.account_commitment, /^[0-9a-f]{64}$/);
  assert.equal(fresh.minted.length, 1);
  assert.equal(fresh.minted[0]![0], ACCOUNT.account_id);
  assert.equal(toHex(fresh.minted[0]![1] as Buffer), body.account_commitment);
});

test("an account recipient's claim carries an attestation the contract verifies, for the Blast wallet, sponsored for an embedded wallet", async () => {
  const h = harness();
  const claim = await claimOf(await h.caps({ launch_id: LAUNCH_ID }));
  assert.deepEqual(
    { ...claim, sponsored: claim.sponsored?.reservation_id },
    {
      launch_id: LAUNCH_ID,
      meme_type: MEME,
      recipient: "account",
      claimant: EMBEDDED,
      fee: "sponsored",
      transaction_kind_bytes: "AQID",
      sponsored: "r-1",
      attestation_expires_at_ms: NOW + CREATOR_CLAIM_ATTESTATION_MS,
      fees_claimed: false,
    },
  );
  assert.deepEqual(h.sponsored.map((r) => [r.caller, r.sender, [...r.kindBytes]]), [[{ kind: "privy", did: DID, subject: DID }, EMBEDDED, [1, 2, 3]]]);

  const [built] = h.built;
  assert.equal(built!.claimant, EMBEDDED);
  // `launch::claim_creator_caps` peels a u64 expiry, then a vector<u8> signature, and nothing else.
  const [expiry, signature] = bcs.tuple([bcs.u64(), bcs.vector(bcs.u8())]).parse(built!.attestation!);
  assert.equal(BigInt(expiry), BigInt(NOW + CREATOR_CLAIM_ATTESTATION_MS));
  assert.equal(built!.attestation!.length, 73);
  const message = encodeCreatorClaimMessage({ memeType: MEME, accountCommitment: OWN, claimant: EMBEDDED, expiryMs: BigInt(expiry) });
  assert.ok(await new Ed25519PublicKey(h.signer!.publicKey).verify(message, new Uint8Array(signature)));
  // Bound to the claimant: the same signature does not authorize another wallet.
  const foreign = encodeCreatorClaimMessage({ memeType: MEME, accountCommitment: OWN, claimant: SESSION_WALLET, expiryMs: BigInt(expiry) });
  assert.equal(await new Ed25519PublicKey(h.signer!.publicKey).verify(foreign, new Uint8Array(signature)), false);
});

test("a wallet session claims for its own address, sponsored like an embedded wallet", async () => {
  const h = harness();
  const claim = await claimOf(await h.caps({ launch_id: LAUNCH_ID }, "session"));
  assert.equal(claim.claimant, SESSION_WALLET);
  assert.equal(claim.fee, "sponsored");
  assert.equal(claim.sponsored?.reservation_id, "r-1");
  assert.deepEqual(h.sponsored.map((r) => [r.caller.kind, r.sender]), [["wallet", SESSION_WALLET]]);
});

test("the assigned X user can claim for their verified session's wallet without a Blast creator commitment", async () => {
  const h = harness({
    stored: null,
    xAssignment: { launchId: LAUNCH_ID, commitment: OWN, subject: X_RECIPIENT },
    async linkedXSubject(did) {
      assert.equal(did, DID);
      return X_RECIPIENT;
    },
  });

  const claim = await claimOf(await h.caps({ launch_id: LAUNCH_ID }));
  assert.equal(claim.claimant, EMBEDDED);
  assert.equal(claim.sponsored?.reservation_id, "r-1");
});

test("only the verified creator is prompted to set up a missing wallet", async () => {
  const xAssignment = { launchId: LAUNCH_ID, commitment: OWN, subject: X_RECIPIENT };
  const recipient = harness({ xAssignment, missingWallet: true, linkedXSubject: async () => X_RECIPIENT });
  const other = harness({ xAssignment, missingWallet: true, linkedXSubject: async () => "18934567890123456788" });

  const response = await recipient.eligibility();
  assert.equal(response.status, 409);
  const { error } = await response.json();
  assert.equal(error.code, "blast_wallet_missing");
  assert.deepEqual(error.reasons, ["creator_recipient_verified"]);
  await assertError(await other.eligibility(), "not_creator_recipient");
  assert.equal(recipient.signed.length, 0);
});

test("a different X ID, a missing X link, and a wallet-only session cannot claim the X recipient's caps", async () => {
  const xAssignment = { launchId: LAUNCH_ID, commitment: OWN, subject: X_RECIPIENT };
  const other = harness({ xAssignment, linkedXSubject: async () => "18934567890123456788" });
  const unlinked = harness({ xAssignment });
  const wallet = harness({ xAssignment, linkedXSubject: async () => X_RECIPIENT });

  await assertError(await other.caps({ launch_id: LAUNCH_ID }), "not_creator_recipient");
  await assertError(await unlinked.caps({ launch_id: LAUNCH_ID }), "not_creator_recipient");
  await assertError(await wallet.caps({ launch_id: LAUNCH_ID }, "session"), "not_creator_recipient");
  assert.equal(other.built.length + unlinked.built.length + wallet.built.length, 0);
  assert.equal(other.signed.length + unlinked.signed.length + wallet.signed.length, 0);
  assert.equal(other.sponsored.length + unlinked.sponsored.length + wallet.sponsored.length, 0);
});

test("an X assignment for a different launch or commitment cannot authorize a claim", async () => {
  const copiedCommitment = harness({
    stored: null,
    xAssignment: { launchId: EMBEDDED, commitment: OWN, subject: X_RECIPIENT },
    linkedXSubject: async () => X_RECIPIENT,
  });
  const changedCommitment = harness({
    xAssignment: { launchId: LAUNCH_ID, commitment: OTHER, subject: X_RECIPIENT },
    linkedXSubject: async () => X_RECIPIENT,
  });

  await assertError(await copiedCommitment.caps({ launch_id: LAUNCH_ID }), "not_creator_recipient");
  await assertError(await changedCommitment.caps({ launch_id: LAUNCH_ID }), "not_creator_recipient");
  assert.equal(copiedCommitment.built.length + changedCommitment.built.length, 0);
});

test("an unavailable X identity provider stops the claim before sponsorship", async () => {
  const h = harness({
    xAssignment: { launchId: LAUNCH_ID, commitment: OWN, subject: X_RECIPIENT },
    async linkedXSubject() { throw new Error("provider unavailable"); },
  });

  await assertError(await h.caps({ launch_id: LAUNCH_ID }), "service_unavailable");
  assert.equal(h.signed.length, 0);
  assert.equal(h.sponsored.length, 0);
});

test("an address recipient needs no attestation and is only its own wallet's to claim", async () => {
  const own = harness({ recipient: { kind: "address", address: EMBEDDED }, signer: null });
  const claim = await claimOf(await own.caps({ launch_id: LAUNCH_ID }));
  assert.equal(claim.recipient, "address");
  assert.equal(claim.attestation_expires_at_ms, null);
  assert.equal(own.built[0]!.attestation, null);

  const other = harness({ recipient: { kind: "address", address: SESSION_WALLET } });
  await assertError(await other.caps({ launch_id: LAUNCH_ID }), "not_creator_recipient");
  assert.equal(other.built.length, 0);
});

test("another account's launch, or an account with no commitment yet, signs nothing", async () => {
  for (const options of [{ recipient: { kind: "account", accountCommitment: OTHER } } as const, { stored: null }]) {
    const h = harness(options);
    await assertError(await h.caps({ launch_id: LAUNCH_ID }), "not_creator_recipient");
    assert.equal(h.built.length, 0);
    assert.equal(h.minted.length, 0, "a claim never mints a commitment");
  }
});

test("claimed or reassigned caps, an absent launch, and an invalid body are refused before any signing", async () => {
  const claimed = harness({ recipient: null });
  await assertError(await claimed.caps({ launch_id: LAUNCH_ID }), "creator_caps_claimed");
  await assertError(await harness({ launch: "absent" }).caps({ launch_id: LAUNCH_ID }), "not_found");
  for (const body of [{}, { launch_id: "0x1" }, { launch_id: LAUNCH_ID, extra: 1 }]) {
    await assertError(await harness().caps(body), "invalid_request");
  }
});

test("without a released deployment, a configured signer, or the signer the chain holds, account claims are off", async () => {
  await assertError(await harness({ chain: "off" }).caps({ launch_id: LAUNCH_ID }), "claim_unavailable");
  const unset = harness({ signer: null });
  await assertError(await unset.caps({ launch_id: LAUNCH_ID }), "claim_unavailable");
  const rotated = harness({ chainKey: new Uint8Array(32).fill(1) });
  await assertError(await rotated.caps({ launch_id: LAUNCH_ID }), "claim_unavailable");
  const revoked = harness({ chainKey: new Uint8Array() });
  await assertError(await revoked.caps({ launch_id: LAUNCH_ID }), "claim_unavailable");
  assert.equal(rotated.built.length + revoked.built.length + unset.built.length, 0);
});

test("a dry run that aborts is nothing to claim and is never sponsored; a full sponsor budget is a rate limit", async () => {
  const aborted = harness({ simulation: { status: "failure", reason: "launch:29" } });
  await assertError(await aborted.caps({ launch_id: LAUNCH_ID }), "nothing_to_claim");
  assert.equal(aborted.sponsored.length, 0);

  const limited = harness({ sponsor: async () => { throw new PresaleRouteError("budget_exceeded", { extra: { reason: "open_reservations" }, retryAfterSeconds: 30 }); } });
  await assertError(await limited.caps({ launch_id: LAUNCH_ID }), "rate_limited");
});

test("the fees a launch already holds come with its caps where the page asks for them, and fees that abort never keep the caps back", async () => {
  const together = harness({ fees: true });
  assert.equal((await together.caps({ launch_id: LAUNCH_ID }, "embedded", "?fees=1")).status, 200);
  assert.deepEqual(together.sponsored.map(({ kindBytes }) => [...kindBytes]), [[1, 2, 3, 4]]);

  // A page that does not say so gets the caps alone.
  const unasked = harness({ fees: true });
  assert.equal((await unasked.caps({ launch_id: LAUNCH_ID })).status, 200);
  assert.deepEqual([unasked.built.map(({ fees }) => fees), unasked.sponsored.map(({ kindBytes }) => [...kindBytes])], [[false], [[1, 2, 3]]]);

  const paused = harness({ fees: true, feesAbort: true });
  assert.equal((await paused.caps({ launch_id: LAUNCH_ID }, "embedded", "?fees=1")).status, 200);
  assert.deepEqual(paused.built.map(({ fees }) => fees), [true, false]);
  assert.deepEqual(paused.sponsored.map(({ kindBytes }) => [...kindBytes]), [[1, 2, 3]]);

  const unreadable = harness({ feesUnreadable: true });
  const answer = await unreadable.caps({ launch_id: LAUNCH_ID }, "embedded", "?fees=1");
  assert.deepEqual([answer.status, (await answer.json()).fees_claimed], [200, false]);
  assert.deepEqual(unreadable.sponsored.map(({ kindBytes }) => [...kindBytes]), [[1, 2, 3]]);
});

test("the signer reads a Sui Ed25519 private key, stays off while unset, and refuses another scheme", () => {
  const keypair = Ed25519Keypair.generate();
  const signer = creatorClaimSignerFromEnvironment({ CREATOR_CLAIM_SIGNER_KEY: keypair.getSecretKey() });
  assert.deepEqual(signer?.publicKey, keypair.getPublicKey().toRawBytes());
  assert.equal(creatorClaimSignerFromEnvironment({}), null);
  assert.equal(creatorClaimSignerFromEnvironment({ CREATOR_CLAIM_SIGNER_KEY: " " }), null);
  // This fails if a malformed key reaches the message (decodeSuiPrivateKey's own error repeats input).
  for (const key of ["not-a-key", "suiprivkey1qqqqqqqq"]) {
    assert.throws(
      () => creatorClaimSignerFromEnvironment({ CREATOR_CLAIM_SIGNER_KEY: key }),
      /^Error: CREATOR_CLAIM_SIGNER_KEY must be a Sui Ed25519 private key\.$/,
    );
  }
});

test("the private inbox checks the live X link, assignment and current recipient without minting, signing or sponsoring", async () => {
  const assigned = { launchId: LAUNCH_ID, commitment: OWN, subject: X_RECIPIENT };
  const options = { xAssignment: assigned, stored: null, linkedXSubject: async () => X_RECIPIENT };
  const h = harness(options);
  const empty = { assigned: [], next: null };
  assert.deepEqual(await (await h.peek()).json(), { account_commitment: null, check_assignments: true });
  assert.deepEqual(await (await h.peek("session")).json(), { account_commitment: null, check_assignments: false });
  const res = await h.inbox();
  assert.match(res.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(await res.json(), { ...empty, assigned: [{ launchId: LAUNCH_ID, symbol: "MEME", coin: MEME, iconUrl: null }] });
  assert.deepEqual(await (await h.inbox("inbox=1", "session")).json(), empty);
  await assertError(await h.inbox("inbox=1", "none"), "unauthorized");
  for (const query of ["inbox=1&before=x", "inbox=1&inbox=1", "inbox=1&launch_id=" + LAUNCH_ID]) {
    await assertError(await h.inbox(query), "invalid_request");
  }
  for (const override of [{ linkedXSubject: async () => "another" }, { recipient: null }, { xAssignment: { ...assigned, commitment: OTHER } }]) {
    assert.deepEqual(await (await harness({ ...options, ...override }).inbox()).json(), empty);
  }
  assert.deepEqual([h.minted, h.built, h.signed, h.sponsored], [[], [], [], []]);
});

test("whoever can claim the caps, or holds the claimed metadata cap, edits the launch's links; nobody else", async () => {
  const draft = { name: "Meme", site: "https://old.example", x_handle: "old", telegram: "", docs_url: "", audit_url: "", tagline: "Kept" };
  const empty = { cover: null, launch_id: LAUNCH_ID, site: "https://old.example", x_handle: "old", telegram: "", docs_url: "", audit_url: "" };
  // The account creator itself (its own commitment), before any claim.
  const own = harness({ draft });
  const read = await own.links();
  assert.match(read.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(await read.json(), empty);
  const saved = await own.editLinks({ launch_id: LAUNCH_ID, site: "meme.example/docs", x_handle: "@meme_coin", telegram: null, docs_url: "" });
  assert.deepEqual(await saved.json(), { ...empty, site: "https://meme.example/docs", x_handle: "meme_coin" });
  assert.deepEqual(own.draft(), { ...draft, site: "https://meme.example/docs", x_handle: "meme_coin", telegram: "", docs_url: "" });

  // An address creator's own wallet, and the wallet holding the claimed metadata cap.
  assert.equal((await harness({ draft, recipient: { kind: "address", address: SESSION_WALLET }, wallets: [SESSION_WALLET] }).links("session")).status, 200);
  assert.equal((await harness({ draft, recipient: null, capOwner: EMBEDDED, wallets: [EMBEDDED] }).links()).status, 200);

  // The X account a coin's fees were assigned to, verified by its linked X ID.
  const xAssignment = { launchId: LAUNCH_ID, commitment: OWN, subject: X_RECIPIENT };
  assert.equal((await harness({ draft, stored: null, xAssignment, linkedXSubject: async () => X_RECIPIENT }).links()).status, 200);

  // Anyone else: another account's commitment, another address, a cap held elsewhere or not at all,
  // another X ID, or a wallet-only session for the assigned X user.
  const otherX = harness({ draft, stored: null, xAssignment, linkedXSubject: async () => "18934567890123456788" });
  const walletX = harness({ draft, stored: null, xAssignment, linkedXSubject: async () => X_RECIPIENT });
  await assertError(await otherX.editLinks({ launch_id: LAUNCH_ID, site: "evil.example" }), "not_creator_recipient");
  await assertError(await walletX.editLinks({ launch_id: LAUNCH_ID, site: "evil.example" }, "session"), "not_creator_recipient");
  assert.deepEqual([otherX.draft(), walletX.draft()], [draft, draft]);
  for (const options of [
    { draft, recipient: { kind: "account", accountCommitment: OTHER } },
    { draft, recipient: { kind: "address", address: SESSION_WALLET }, wallets: [EMBEDDED] },
    { draft, recipient: null, capOwner: SESSION_WALLET, wallets: [EMBEDDED] },
    { draft, recipient: null, wallets: [EMBEDDED] },
  ] satisfies Options[]) {
    const h = harness(options);
    await assertError(await h.links(), "not_creator_recipient");
    await assertError(await h.editLinks({ launch_id: LAUNCH_ID, site: "evil.example" }), "not_creator_recipient");
    assert.deepEqual(h.draft(), draft);
  }

  await assertError(await harness({}).links(), "not_found");
  await assertError(await harness({ draft, launch: "absent" }).links(), "not_found");
  await assertError(await own.links("none"), "unauthorized");
  await assertError(await own.editLinks({ launch_id: LAUNCH_ID, site: "not a link" }), "invalid_link");
  await assertError(await own.editLinks({ launch_id: LAUNCH_ID, tagline: "not a link field" }), "invalid_request");
  await assertError(await own.editLinks({ launch_id: "0x1", site: "" }), "invalid_request");
});

test("the same creator replaces and removes a live coin's banner; a stranger's picture is never stored", async () => {
  const draft = { name: "Meme" };
  const photo = await sharp({ create: { width: 900, height: 600, channels: 3, background: "#ff4fa3" } }).jpeg().withExif({ IFD0: { Copyright: "secret" } }).toBuffer();
  const picture = new Blob([new Uint8Array(photo)], { type: "image/jpeg" });
  const own = harness({ draft });

  const first = await (await own.banner(picture)).json();
  assert.match(first.cover.url, new RegExp(`^https://blob\\.example/launch-draft-covers/${DRAFT_ID}/[0-9a-f]{64}\\.webp$`));
  assert.deepEqual([first.cover.width, first.cover.height, first.cover.source], [1536, 512, { width: 900, height: 600 }]);
  const stored = await sharp([...own.files.values()][0]).metadata();
  assert.deepEqual([stored.format, stored.width, stored.height, stored.exif], ["webp", 1536, 512, undefined]);
  assert.deepEqual(own.retired, []);

  const second = await (await own.banner(picture)).json();
  assert.notEqual(second.cover.url, first.cover.url, "the same picture again gets its own file, so removing the old one never removes it");
  assert.deepEqual(own.retired, [first.cover.url]);
  assert.deepEqual(await (await own.banner(null)).json(), { launch_id: LAUNCH_ID, cover: null });
  assert.deepEqual([own.coverUrl(), own.retired], [null, [first.cover.url, second.cover.url]]);

  assert.equal((await harness({ draft, recipient: null, capOwner: SESSION_WALLET, wallets: [SESSION_WALLET] }).banner(picture, "session")).status, 200);
  for (const options of [
    { draft, recipient: { kind: "account", accountCommitment: OTHER } },
    { draft, recipient: null, capOwner: SESSION_WALLET, wallets: [EMBEDDED] },
  ] satisfies Options[]) {
    const stranger = harness(options);
    await assertError(await stranger.banner(picture), "not_creator_recipient");
    await assertError(await stranger.banner(null), "not_creator_recipient");
    assert.equal(stranger.files.size, 0);
  }
  const unwritten = harness({ draft, coverWriteFails: true });
  assert.ok((await unwritten.banner(picture)).status >= 500);
  assert.deepEqual(unwritten.retired, [...unwritten.files.keys()].map((key) => `https://blob.example/${key}`), "a stored picture no page got is left for the cleanup");
  assert.equal(unwritten.retired.length, 1);
  await assertError(await own.banner(picture, "none"), "unauthorized");
  await assertError(await harness({}).banner(picture), "not_found");
  await assertError(await harness({ draft, noStore: true }).banner(picture), "cover_upload_unavailable");
  await assertError(await own.banner(new Blob(["<svg/>"], { type: "image/svg+xml" })), "invalid_cover");
  await assertError(await own.banner(new Blob(["not an image"], { type: "image/png" })), "invalid_cover");
  await assertError(await own.banner(new Blob([new Uint8Array(4_000_001)], { type: "image/png" })), "body_too_large");
});
