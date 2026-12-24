import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { presalePreviewUrl } from "#web/modules/presale/share/metadata.ts";
import { fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { useSaleLink } from "./use-sale-link.ts";

test("a presale is shared by the name bought for it, and by its own page without one", (t) => {
  process.env.NEXT_PUBLIC_BLAST_COIN_NAMES = "1";
  t.after(() => { delete process.env.NEXT_PUBLIC_BLAST_COIN_NAMES; });
  const sale = fixtureDetail("mrdn").presale;
  const client = createTestQueryClient();
  let link = "";
  function Probe() {
    link = useSaleLink(sale, null);
    return null;
  }
  const shared = () => {
    renderToStaticMarkup(withQueryClient(client, <Probe />));
    return link;
  };
  assert.equal(shared(), presalePreviewUrl({ ...sale, metadata: null }));
  client.setQueryData(["coin-name", sale.presale_id], { sale: null, offer: null, name: { name: "mrdn", coin_key: sale.presale_id, ends_at_ms: Date.now() + 60_000 } });
  assert.equal(shared(), `${SITE_ORIGIN}/coin/mrdn`);
  client.clear();
});
