import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import Ajv2020 from "ajv/dist/2020.js";

import { createSocialValidator, type SocialSchemaName } from "./validate.ts";
import { socialIntentRequestSchema, socialIntentRecordedSchema } from "./intents.ts";
import { socialDepositRequestSchema, socialDepositSchema, socialDepositBridgeSchema } from "./deposits.ts";
import { socialBridgeWithdrawRequestSchema, socialBridgeWithdrawalSchema, socialBridgeWithdrawQuoteSchema } from "./bridge-withdraw.ts";
import { saleMetadataRequestSchema, socialSaleMetadataSchema, socialSaleMetadataResponseSchema } from "./sales.ts";
import { CREATE_QUOTES, CREATE_QUOTE_TYPE_LIST, createDraftSchema, createDraftRequestSchema, createDraftResponseSchema, createDraftPageSchema } from "./create.ts";
import { blankDraft, CREATE_DEFAULT_FEE_POLICY } from "../create/model.ts";
import { blastWorkspaceRequestSchema, blastWorkspaceResponseSchema, blastWorkspaceAcknowledgementSchema, blastWorkspaceSetupSchema } from "./blast-workspace.ts";
import { emptyWorkspace } from "../blast-workspace/setup.ts";

const id = "11111111-1111-4111-8111-111111111111";
const address = `0x${"a".repeat(64)}`;
const metadata = { tagline: "😀".repeat(80), site: null, x_handle: null, telegram: null, docs_url: null, audit_url: null, cover: null, launch_at_ms: null };
const deposit = { request_id: id, source: "base", amount: "1", state: "submitted", digest: null, failure_code: null, tx_hash: null, transfer: null, plan: null, created_at_ms: 1, settled_at_ms: null };
const withdrawal = { withdrawal_id: id, status: "built", destination: "base", recipient: `0x${"a".repeat(40)}`, amount: "2", max_fee: "1", receive: "1", network_fee: null, reservation_id: null, transaction_bytes: null, digest: null, expires_at_ms: null, failure_code: null, destination_tx_hash: null, created_at_ms: 1, burned_at_ms: null, delivered_at_ms: null };
const published = createSocialValidator();

function parity(name: SocialSchemaName, schema: z.ZodType, good: unknown, bad: readonly unknown[]) {
  test(`${name}: published, generated and runtime validators agree`, () => {
    const generated = new Ajv2020({ strict: false }).compile(z.toJSONSchema(schema, { io: "input" }));
    for (const [value, expected] of [[good, true], ...bad.map((value) => [value, false])] as const) {
      assert.equal(published.validate(name, value).valid, expected, `published ${JSON.stringify(value)}`);
      assert.equal(schema.safeParse(value).success, expected, `runtime ${JSON.stringify(value)}`);
      assert.equal(generated(value), expected, `generated ${JSON.stringify(value)}`);
    }
  });
}

parity("intent-request", socialIntentRequestSchema, { action: "commit", presale_id: address, tx_digest: "A".repeat(32), why: "😀".repeat(1120) }, [
  { action: "buy", presale_id: address, tx_digest: "A".repeat(32) },
  { action: "commit", presale_id: address, tx_digest: "A".repeat(32), quote_amount: "1" },
]);
parity("intent-response", socialIntentRecordedSchema, { status: "recorded", why: "why_invalid" }, [{ status: "recorded", why: "unknown" }]);
parity("deposit-request", socialDepositRequestSchema, { source: "base", amount: "1" }, [
  { source: "base", amount: "0" },
  { source: "base", amount: "1", tx_hash: `0x${"a".repeat(64)}`, failure: "rejected" },
]);
parity("deposit-response", socialDepositSchema, deposit, [{ ...deposit, created_at_ms: 0.5 }, { ...deposit, transfer: {} }]);
parity("deposit-bridge-response", socialDepositBridgeSchema, { available: true }, [{ available: true, extra: true }]);
parity("bridge-withdraw-request", socialBridgeWithdrawRequestSchema, { idempotency_key: id, destination: "base", recipient: withdrawal.recipient, amount: "2", max_fee: "1" }, [{ idempotency_key: id, destination: "base", recipient: "invalid", amount: "2", max_fee: "1" }]);
parity("bridge-withdraw-response", socialBridgeWithdrawalSchema, withdrawal, [{ ...withdrawal, failure_code: "rejected" }]);
parity("bridge-withdraw-quote-response", socialBridgeWithdrawQuoteSchema, {
  destinations: ["base", "arbitrum", "ethereum", "solana"].map((destination) => ({ destination, available: false, unavailable_reason: "not_live", fee_bps: null, forward_fee: null })),
  network_fee: { payer: "blast", label: "Paid by Blast" }, as_of_ms: 0,
}, [{ destinations: [], network_fee: { payer: "blast", label: "Paid by Blast" }, as_of_ms: 0 }]);
parity("sale-metadata-request", saleMetadataRequestSchema, { tagline: "😀".repeat(1024) }, [{ tagline: "😀".repeat(1025) }, { target: 1 }]);
parity("sale-metadata", socialSaleMetadataSchema, metadata, [{ ...metadata, cover: { url: "https://example.com/image", width: 1, height: 1, source: { width: 8193, height: 1 } } }]);
parity("sale-metadata-response", socialSaleMetadataResponseSchema, { presale_id: address, metadata, editable: false }, [{ presale_id: address, metadata }]);
parity("create-draft", createDraftSchema, { ...blankDraft(), tagline: "😀".repeat(120) }, [
  { ...blankDraft(), supply: 0.5 },
  { ...blankDraft(), tagline: "😀".repeat(121) },
]);
test("create-draft: every listed raise coin is a valid quote_type", () => {
  for (const quote of CREATE_QUOTES) assert.ok(createDraftSchema.shape.quote_type.safeParse(quote.quote_type).success, quote.symbol);
});
/**
 * The other direction, and the reason a raise coin must never simply be
 * deleted from `CREATE_QUOTES`: the accepted set is that list, and a draft
 * already saved with a coin outside it does not parse. The browser's draft
 * contract turns that into "unreadable" (`create-client.ts`), so the creator
 * cannot open their own saved work — not merely cannot save it. Retiring a
 * coin means keeping its type accepted here while the picker stops offering
 * it, so the stored drafts still load.
 */
/**
 * Every raise coin the app has offered, as a ledger rather than a mirror: an
 * entry is appended when a coin goes live and is never removed, and this list
 * is never regenerated from `CREATE_QUOTES` — a guard derived from the thing
 * it guards checks nothing. Adding a coin needs no edit here; the test below
 * is silent about anything new, so the catalog stays the single source.
 * Deleting one turns it red by name, which is the whole point: that coin's
 * saved drafts would stop opening, as the test above shows.
 *
 * The four at the end go live with this change, which is what puts them here.
 */
const SHIPPED_QUOTE_TYPES: readonly string[] = [
  "0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI",
  "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC",
  "0x44f838219cf67b058f3b37907b655f226153c18e33dfcd0da559a844fea9b1c1::usdsui::USDSUI",
  "0x356a26eb9e012a68958082340d4c4116e7f55615cf27affcff209cf0ae544f59::wal::WAL",
  "0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP",
  "0xd30fb3f8914efdbeb7b8e85fae1d65dc584b44a1281f66737b92bb9f03a59d06::btc::BTC",
  "0x963331df9a26c8674c33eb97655fe44807d5ff1aa4092bcbe2bdbe044b17b03d::test_sui::TEST_SUI",
  "0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI",
  "0xfa7ac3951fdca92c5200d468d31a365eb03b2be9936fde615e69f0c1274ad3a0::BLUB::BLUB",
  "0xc466c28d87b3d5cd34f3d5c088751532d71a38d93a8aae4551dd56272cfb4355::manifest::MANIFEST",
  "0xaaffd090b57fcdcf293f7e7ec59c119acc910eeb5fc4aadfb4185fa56b6a2cb5::suipump::SUIPUMP",
];

test("create-draft: a raise coin the app has offered never leaves the accepted set", () => {
  for (const type of SHIPPED_QUOTE_TYPES) {
    assert.ok(CREATE_QUOTE_TYPE_LIST.includes(type), `${type} has been offered, so it must stay accepted: a draft saved with it would stop opening. Retire it by keeping its type accepted while the picker drops it.`);
  }
});

test("create-draft: a coin outside the raise list cannot be read back, so retiring one must keep its type", () => {
  const retired = "0x1111111111111111111111111111111111111111111111111111111111111111::old::OLD";
  assert.ok(!CREATE_QUOTE_TYPE_LIST.includes(retired));
  assert.equal(createDraftSchema.shape.quote_type.safeParse(retired).success, false);
  assert.equal(createDraftResponseSchema.safeParse({
    draft_id: id, version: 1, created_at_ms: 0, updated_at_ms: 0, draft: { ...blankDraft(), quote_type: retired },
    logo_url: null, cover: null, published_presale_id: null, allowlist: null, issues: [],
    fee_policy: CREATE_DEFAULT_FEE_POLICY, quotes: CREATE_QUOTE_TYPE_LIST, sui_price: null,
  }).success, false);
});
parity("create-draft-request", createDraftRequestSchema, { version: 0, draft: blankDraft() }, [{ version: -1, draft: blankDraft() }]);
parity("create-draft-page", createDraftPageSchema, { items: [], next_cursor: null }, [{ items: [], next_cursor: "invalid" }]);
parity("blast-workspace-request", blastWorkspaceRequestSchema, { initialize_if_absent: true, writer_id: "writer", sequence: 1, workspace: emptyWorkspace() }, [{ initialize_if_absent: true, writer_id: "writer", sequence: 0, workspace: emptyWorkspace() }]);
parity("blast-workspace-response", blastWorkspaceResponseSchema, { account_id: id, revision: "0", saved_at_ms: null, workspace: null }, [{ account_id: id, revision: "0", saved_at_ms: 0, workspace: null }]);
parity("blast-workspace-acknowledgement", blastWorkspaceAcknowledgementSchema, { account_id: id, revision: "1", saved_at_ms: 1, sequence: 1 }, [{ account_id: id, revision: "0", saved_at_ms: 1, sequence: 1 }]);

parity("create-draft-response", createDraftResponseSchema, {
  draft_id: id, version: 1, created_at_ms: 0, updated_at_ms: 0, draft: blankDraft(),
  logo_url: null, cover: null, published_presale_id: null, allowlist: null, issues: [],
  fee_policy: CREATE_DEFAULT_FEE_POLICY, quotes: CREATE_QUOTES.map((quote) => quote.quote_type), sui_price: null,
}, [{ draft_id: id, version: 1 }]);
parity("blast-workspace-setup", blastWorkspaceSetupSchema, emptyWorkspace(), [{ ...emptyWorkspace(), schema_version: 2 }]);
