import assert from "node:assert/strict";
import test from "node:test";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { renderToStaticMarkup } from "react-dom/server";

import type { ThesisFeed, ThesisHoldings } from "@blast/core/web/contracts/coin-theses.ts";
import { PRESET_DEFAULT_PREFS } from "#web/components/blast-ui/preset-prefs.ts";
import { PresetPrefsProvider } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { THESES, thesisFeed, thesisHoldings } from "../../../../test/fixtures/social/bonding/coin-theses-fixtures.ts";
import AuthorTheses from "./AuthorTheses.tsx";

function words(feed: ThesisFeed, answer?: ThesisHoldings) {
  const client = createTestQueryClient();
  const ids = feed.theses.map(({ thesis_id }) => thesis_id).toSorted();
  if (answer) client.setQueryData(queryKeys.me.thesisHoldings("", false, ids), {
    said: new Map(ids.map((id) => [id, { position: answer.positions?.[id], holding: answer.holdings[id], atMs: Date.now() }])), byList: false, atMs: Date.now(), asks: [],
  });
  client.setQueryData(queryKeys.home.theses("new", { author: "mika" }), { pages: [feed], pageParams: [null] });
  return renderToStaticMarkup(withQueryClient(client,
    <AppRouterContext value={{} as AppRouterInstance}>
      <PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><AuthorTheses callsign="mika" /></PresetPrefsProvider>
    </AppRouterContext>)).replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'");
}

test("an author's list says how all their theses did, the deleted ones too, and names each coin", () => {
  assert.match(words({ ...thesisFeed(THESES.slice(0, 1)), record: { theses: 12, up: 7, best: "8.04" } }), /^12 theses · 7 up · best 8\.0×.*Mika.*\$MANIFEST/);
  assert.match(words({ ...thesisFeed([]), record: { theses: 1, up: 0, best: "0.4" } }), /^1 thesis · 0 up · best −60\.0%No theses yet/);
  assert.match(words({ ...thesisFeed([]), record: { theses: 0, up: 0, best: null } }), /^No theses yet/);
});

test("an author's list says what became of a position only from the viewer's own answer", () => {
  const list = { ...thesisFeed(), theses: [...THESES] };
  assert.doesNotMatch(words(list), /still holds|added|sold/i, "the list everybody shares says it, and nobody told this viewer");
  assert.match(words(list, thesisHoldings([THESES[0]!])), /still holds/);
});
