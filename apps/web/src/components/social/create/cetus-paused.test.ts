import assert from "node:assert/strict";
import test from "node:test";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";

import { createStore } from "./create-store.ts";

const offered = { cetusTiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]] as [number, number][] }, bluefinOptions: { status: "ready", min_tick: -443_636, max_tick: 443_636 } as const };

test("while Cetus is paused, a restored or stored Cetus presale draft opens on Bluefin", () => {
  createStore.reset({ quotes: [CREATE_SUI_QUOTE_TYPE], ...offered, cetusTiers: {} });
  const blank = createStore.get().draft;
  assert.equal(blank.venue, "bluefin", "a new draft starts on Bluefin");

  createStore.reset({ quotes: [CREATE_SUI_QUOTE_TYPE], ...offered, cetusTiers: {}, draft: { ...blank, venue: "cetus", pool_fee: 10_000 } });
  assert.equal(createStore.get().draft.venue, "bluefin", "a restored Cetus draft moves");

  const draftId = "00000000-0000-4000-8000-000000000201";
  createStore.reset({ quotes: [CREATE_SUI_QUOTE_TYPE], ...offered, cetusTiers: {}, draftId, phase: "ready" });
  const response = { draft_id: draftId, version: 2, draft: { ...blank, venue: "cetus" as const, pool_fee: 10_000 }, logo_url: null, cover: null, allowlist: null, fee_policy: createStore.get().fees, quotes: [CREATE_SUI_QUOTE_TYPE], cetus_tiers: offered.cetusTiers, bluefin_options: offered.bluefinOptions, sui_price: null, published_presale_id: null };
  createStore.adopt(response as never, false);
  assert.deepEqual(createStore.get().cetusTiers, {}, "the server's Cetus tiers never reach the page");
  assert.equal(createStore.get().draft.venue, "bluefin", "a stored Cetus draft moves");
  assert.equal(createStore.get().dirty, true, "and is saved back");
});

test("a moved presale draft says so, and a Cetus issue reads as the pause it is", async () => {
  const { issuesOf } = await import("./create-store.ts");
  createStore.reset({ quotes: [CREATE_SUI_QUOTE_TYPE], ...offered, cetusTiers: {} });
  const blank = createStore.get().draft;
  createStore.reset({ quotes: [CREATE_SUI_QUOTE_TYPE], ...offered, cetusTiers: {}, draft: { ...blank, venue: "cetus", pool_fee: 10_000 } });
  assert.equal(createStore.get().venueMoved, true);

  createStore.reset({ quotes: [CREATE_SUI_QUOTE_TYPE], cetusTiers: {}, bluefinOptions: { status: "unavailable" }, draft: { ...blank, venue: "cetus", pool_fee: 10_000 } });
  const venue = issuesOf(createStore.get()).find((issue) => issue.path === "venue" || issue.path === "pool_fee");
  assert.ok(venue && !/does not support/.test(venue.message), `paused wording, got: ${venue?.message}`);
});
