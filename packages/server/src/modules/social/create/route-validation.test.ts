import assert from "node:assert/strict";
import test from "node:test";

import type { SocialRequestContext, SocialRouteHandler, SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { SOCIAL_CREATE_DRAFT_SAVE_ROUTE } from "@blast/core/modules/social/contracts/create.ts";
import { listedType } from "../../../../../core/test/fixtures/modules/social/listed-coins.ts";
import { blankDraft } from "@blast/core/modules/social/create/model.ts";
import { offeredQuotes, createSocialCreateRoutes, type SocialCreateRoutesDependencies } from "@blast/server/modules/social/create/route.ts";

test("draft saves reject every unknown JSON key before accessing account storage", async () => {
  let save: SocialRouteHandler | undefined;
  const kit: Pick<SocialRouteKit, "route"> = {
    route(spec, handler) {
      if (spec.name === SOCIAL_CREATE_DRAFT_SAVE_ROUTE) save = handler;
      return async () => new Response();
    },
  };
  createSocialCreateRoutes({ kit } as SocialCreateRoutesDependencies);
  assert.ok(save);

  for (const key of ["extra", "__proto__", "constructor"]) {
    const body = { version: 0, draft: blankDraft(), [key]: {} };
    const request = new Request("https://blast.fun/api/social/me/drafts/00000000-0000-4000-8000-000000000001", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    await assert.rejects(save({ request } as SocialRequestContext), { code: "invalid_request" }, key);
  }
});

test("presale catalog requires opt-in and live admission for each coin", () => {
  const catalog = ["LEAF", "CENT", "OLDIE", "SOLO"].map(listedType);
  assert.deepEqual(offeredQuotes(null, catalog), []);
  assert.deepEqual(offeredQuotes(null, catalog, true), catalog);
  assert.deepEqual(offeredQuotes(null, catalog.slice(1), true), catalog.slice(1));
  assert.deepEqual(offeredQuotes(null, null, true), []);
  assert.deepEqual(offeredQuotes(null, [listedType("HARBOR"), ...catalog], true), catalog, "an admitted coin without a raise number is not offered");
  assert.deepEqual(offeredQuotes(null, undefined, true), offeredQuotes(null));
});
