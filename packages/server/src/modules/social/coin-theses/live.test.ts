import assert from "node:assert/strict";
import test from "node:test";
import type { QueryResultRow } from "pg";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { coinThesisLiveSchema } from "@blast/core/modules/social/contracts/coin-theses.ts";
import { LIVE_SQL, liveLineOf, readLivePositions } from "./live.ts";
import { walletsDigest } from "./stamp.ts";

const COIN = `0x${"c0".repeat(32)}::coin::COIN`;
const A = `0x${"a".repeat(64)}`;
const B = `0x${"b".repeat(64)}`;
const DIGEST = walletsDigest([A]);
const stamp = (balance_atoms: string) => ({ balance_atoms, wallets_digest: DIGEST });
const now = (balance: string, digest = DIGEST) => ({ balance, digest });

test("every live state, from the stamp and the position now", () => {
  const cases = [
    [stamp("1000"), now("1000"), { state: "still_holds" }],
    [stamp("1000"), now("0"), { state: "exited" }],
    [stamp("1000"), now("400"), { state: "sold", change_pct: 60 }],
    [stamp("1000"), now("2500"), { state: "added", change_pct: 150 }],
    [stamp("0"), now("1"), { state: "back_in" }],
    [stamp("0"), now("0"), null],
    [stamp("1000"), now("1000", walletsDigest([A, B])), { state: "wallets_changed" }],
    [stamp("1000"), null, null],
  ] as const;
  for (const [before, after, want] of cases) {
    const line = liveLineOf(before, after);
    assert.deepEqual(line, want, JSON.stringify([before, after]));
    if (line) coinThesisLiveSchema.parse(line);
  }
});

test("inside 5% either way still holds; 5% is a move, floored", () => {
  assert.deepEqual(liveLineOf(stamp("1000"), now("951")), { state: "still_holds" }, "-4.9%");
  assert.deepEqual(liveLineOf(stamp("1000"), now("1049")), { state: "still_holds" }, "+4.9%");
  assert.deepEqual(liveLineOf(stamp("1000"), now("950")), { state: "sold", change_pct: 5 }, "-5%");
  assert.deepEqual(liveLineOf(stamp("1000"), now("1050")), { state: "added", change_pct: 5 }, "+5%");
  assert.deepEqual(liveLineOf(stamp("1000"), now("1"), ), { state: "sold", change_pct: 99 }, "99.9% floors to 99");
  const huge = liveLineOf(stamp("1"), now("100000000000000000000"));
  assert.deepEqual(huge, { state: "added", change_pct: 9_999 }, "a move past 9,999% answers 9,999");
  assert.equal(coinThesisLiveSchema.safeParse(huge).success, true);
  // Exact on token amounts past 2^53.
  assert.deepEqual(liveLineOf(stamp("100000000000000000000"), now("95000000000000000001")), { state: "still_holds" });
});

test("a not-ready author has no live line, before any wallet change counts", () => {
  assert.equal(liveLineOf(stamp("1000"), null), null);
});

/** `LIVE_SQL` answered as Postgres would: per author, `bool_and(status IS NOT DISTINCT FROM 'ready')` over every wallet. */
function chain(sync: Readonly<Record<string, string>>, balances: Readonly<Record<string, string>>) {
  const statements: unknown[][] = [];
  const db: ReadableDatabase = {
    async read<Row extends QueryResultRow>(sql: string, values: readonly unknown[] = []) {
      assert.equal(sql, LIVE_SQL);
      statements.push([...values]);
      const [authors, owners] = values as [string[], string[]];
      const byAuthor = new Map<string, string[]>();
      authors.forEach((author, index) => byAuthor.set(author, [...(byAuthor.get(author) ?? []), owners[index]!]));
      const rows = [...byAuthor].map(([author, wallets]) => ({
        author,
        ready: wallets.every((owner) => sync[owner] === "ready"),
        balance: wallets.reduce((sum, owner) => sum + BigInt(balances[owner] ?? "0"), 0n).toString(),
      }));
      return { rows: rows as unknown as Row[], rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    },
  };
  return { db, statements };
}

test("the live statement reads a wallet without a sync row as not ready", () => {
  assert.match(LIVE_SQL, /bool_and\(s\.status IS NOT DISTINCT FROM 'ready'\)/);
  assert.match(LIVE_SQL, /GROUP BY w\.author/);
});

test("one ready wallet plus one with no sync row gives live: null", async () => {
  const { db, statements } = chain({ [A]: "ready" }, { [A]: "1000" });
  const positions = await readLivePositions(db, new Map([["maya", [A, B]], ["leo", [A]]]), COIN);
  assert.equal(positions.get("maya"), null);
  assert.deepEqual(positions.get("leo"), { balance: "1000", digest: DIGEST });
  assert.equal(statements.length, 1, "one grouped statement for every author on the page");
  // Maya's stamp names both wallets, so only the sync state keeps her line off.
  assert.equal(liveLineOf({ balance_atoms: "1000", wallets_digest: walletsDigest([A, B]) }, positions.get("maya")!), null);
});

test("an author with no linked wallet now has no live line, and no statement runs for none", async () => {
  const { db, statements } = chain({}, {});
  const positions = await readLivePositions(db, new Map([["maya", []]]), COIN);
  assert.equal(positions.get("maya"), null);
  assert.equal(statements.length, 0);
});
