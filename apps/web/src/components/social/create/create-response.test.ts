import assert from "node:assert/strict";
import test from "node:test";
import { blankDraft, CREATE_DEFAULT_FEE_POLICY } from "@blast/core/modules/social/create/model.ts";
import { CREATE_QUOTES } from "@blast/core/modules/social/contracts/create.ts";
import { deleteDraft, fetchDraft, fetchLatestDraftId, recordPublished, removeCover, requestPublish, saveDraft, uploadCover, uploadLogo } from "./create-client.ts";

const id = "11111111-1111-4111-8111-111111111111";
const draft = {
  draft_id: id, version: 1, created_at_ms: 1, updated_at_ms: 1, draft: blankDraft(),
  logo_url: null, cover: null, published_presale_id: null, allowlist: null, issues: [],
  fee_policy: CREATE_DEFAULT_FEE_POLICY, quotes: [], sui_price: null,
};
const options = (body: unknown, status = 200) => ({
  getAccessToken: async () => "token",
  fetch: (async () => Response.json(body, { status, headers: { "X-Request-ID": "create-reference" } })) as typeof fetch,
});

test("draft reads validate their response and preserve request diagnostics", async () => {
  assert.deepEqual(await fetchDraft(options(draft), id), { status: "ok", body: draft, httpStatus: 200 });
  assert.deepEqual(await fetchDraft(options({ ...draft, version: -1 }), id), {
    status: "error", code: "invalid_response", httpStatus: 200, requestId: "create-reference",
  });
});

test("malformed draft pages return a diagnostic instead of dereferencing items", async () => {
  assert.deepEqual(await fetchLatestDraftId(options({})), {
    status: "error", code: "invalid_response", httpStatus: 200, requestId: "create-reference",
  });
});

test("draft conflicts preserve the stored draft and diagnostic unchanged", async () => {
  const error = { code: "draft_conflict", draft };
  assert.deepEqual(await fetchDraft(options({ error }, 409), id), {
    status: "refused", code: "draft_conflict", error, httpStatus: 409, requestId: "create-reference",
  });
});

test("published metadata must satisfy the shared response contract", async () => {
  assert.deepEqual(await recordPublished(options({ presale_id: "invalid", metadata: {}, editable: true }), id, "sale"), {
    status: "error", code: "invalid_response", httpStatus: 200, requestId: "create-reference",
  });
});

test("every presale draft operation opts in to catalog quotes and keeps resume filters", async () => {
  const urls: URL[] = [];
  const blub = CREATE_QUOTES.find((coin) => coin.symbol === "BLUB")!;
  const saved = { ...draft, quotes: [blub.quote_type], draft: { ...blankDraft(blub.quote_type), target: 1_234_567_890_123.45 } };
  const client = {
    getAccessToken: async () => "token",
    fetch: (async (input) => {
      urls.push(new URL(String(input), "https://blast.test"));
      return Response.json(saved);
    }) as typeof fetch,
  };
  await fetchLatestDraftId(client);
  const loaded = await fetchDraft(client, id);
  assert.deepEqual(loaded, { status: "ok", body: saved, httpStatus: 200 });
  await saveDraft(client, id, 1, saved.draft);
  await uploadLogo(client, id, new Blob());
  await uploadCover(client, id, new Blob());
  await removeCover(client, id);
  await requestPublish(client, id, 1, "creator", "10000000000");
  await recordPublished(client, id, "sale");
  await deleteDraft(client, id);
  assert.equal(urls.length, 9);
  assert.equal(urls[0]!.searchParams.get("limit"), "1");
  assert.equal(urls[0]!.searchParams.get("resume"), "true");
  for (const url of urls) assert.deepEqual(url.searchParams.getAll("catalog_quotes"), ["1"], url.pathname);
});
