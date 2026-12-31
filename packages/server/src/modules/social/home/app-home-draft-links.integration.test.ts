import assert from "node:assert/strict";
import test from "node:test";

import { createPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { readAppHomeDetails } from "@blast/server/modules/social/home/app-home.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";

const objectId = (digit: string) => `0x${digit.repeat(64)}`;
const coinType = (digit: string) => `${objectId(digit)}::coin::COIN`;

test("a published launch's links read the same from the drafts on the primary and from 0180's view on the replica", async (t) => {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 1 });
  const web = createPool(urlAs(database.url, "blast_web"), { max: 1 });
  const replica = createPool(urlAs(database.url, "blast_replica"), { max: 1 });
  t.after(async () => {
    await Promise.all([admin.end(), web.end(), replica.end()]);
    await database.drop();
  });
  const account = "00000000-0000-0000-0000-000000000180";
  await admin.query("INSERT INTO social_accounts (account_id, privy_did, callsign) VALUES ($1, 'did:privy:draft-links-read', 'draftlinksread')", [account]);
  await admin.query(`INSERT INTO social_launch_drafts (draft_id, account_id, version, body, coin_type, published_launch_id, published_at)
    VALUES (gen_random_uuid(), $1, 1, '{"site":"https://coin.example","x_handle":"coinx","telegram":"coinchat"}', $2, $3, now())`,
  [account, coinType("b"), objectId("d")]);
  const coins = [{ coin_type: coinType("b"), launch_id: objectId("d"), presale_id: null, curve_lifecycle: "live", venue: "blast_curve", pool_id: null, graduated_ms: null, tracked_pool_only: false }];
  const read = { kinds: [], bounds: { marketCheckpoint: 0 } };
  const expected = { x: "https://x.com/coinx", telegram: "https://t.me/coinchat", website: "https://coin.example/" };
  const replicaDb = autocommitReader(replica, "social");
  const noPrimary: ReadableDatabase = { read: () => Promise.reject(new Error("the primary is not read")) };

  const viaView = await readAppHomeDetails({ replica: replicaDb, primary: noPrimary, draftLinks: "replica_view" }, coins, read);
  assert.deepEqual(viaView.get(coinType("b"))?.links, expected);
  // The live route's default: the drafts table on the primary, as the web role.
  const viaPrimary = await readAppHomeDetails({ replica: replicaDb, primary: autocommitReader(web, "social") }, coins, read);
  assert.deepEqual(viaPrimary.get(coinType("b"))?.links, expected);
});
