import type { HomeTrendingWindow } from "@blast/core/modules/social/contracts/home.ts";
import type { AsOf } from "@blast/core/modules/social/contracts/items.ts";

import { SHARED_READ_TTL_MS, type SharedPublicRead } from "../read-cache.ts";
import type { FactsRow } from "./coins.ts";
import type { HomeBounds, SideRow } from "./sql.ts";

export type DiscoverSnapshot = Readonly<{
  window: HomeTrendingWindow;
  asOf: AsOf;
  bounds: HomeBounds;
  requestMs: number;
  /** Quiet rows fetched by id, absent from the organic facts. Keep across cache hits. */
  promotedOnly?: readonly string[];
}>;

type DiscoverRead = Readonly<{
  snapshot: DiscoverSnapshot;
  facts: ReadonlyMap<string, FactsRow>;
  sides: Promise<readonly SideRow[]>;
}>;

type FactsTable = Readonly<{
  columns: readonly (keyof FactsRow)[];
  rows: readonly (readonly (FactsRow[keyof FactsRow])[])[];
}>;

// The SQL selects the same columns for every row in a given scope. Store their
// names once. The scope determines which optional columns are present.
function pack(facts: ReadonlyMap<string, FactsRow>): FactsTable {
  const first = facts.values().next().value;
  const columns = first ? Object.keys(first) as (keyof FactsRow)[] : [];
  const rows = Array.from(facts.values(), (fact) => columns.map((column) => fact[column]));
  return { columns, rows };
}

function unpack({ columns, rows }: FactsTable): ReadonlyMap<string, FactsRow> {
  return new Map(rows.map((row) => {
    const fact = Object.fromEntries(columns.map((column, i) => [column, row[i]])) as FactsRow;
    return [fact.presale_id ?? fact.coin_type, fact];
  }));
}

/** Share the database facts and their clock. Each process keeps its own activity rows. */
export async function readDiscoverFacts(
  { shared, now, readAt }: Readonly<{ shared: SharedPublicRead; now: () => number; readAt: (ms: number) => void }>,
  key: string,
  load: () => Promise<DiscoverRead>,
  sidesOf: (snapshot: DiscoverSnapshot, facts: ReadonlyMap<string, FactsRow>) => Promise<readonly SideRow[]>,
): Promise<DiscoverRead> {
  let local: DiscoverRead | undefined;
  const stored = await shared(`home.discover-facts:v1:${key}`, async () => {
    const readAtMs = now();
    // The cold loader retains its own activity read while the facts become available to peers.
    local = await load();
    return { version: 1, readAtMs, snapshot: local.snapshot, table: pack(local.facts) };
  }, SHARED_READ_TTL_MS, (value) => value.readAtMs);
  if (local) {
    readAt(stored.readAtMs);
    return local;
  }
  if (stored?.version !== 1 || !Number.isFinite(stored.readAtMs) || now() - stored.readAtMs >= SHARED_READ_TTL_MS) return load();
  readAt(stored.readAtMs);
  const facts = unpack(stored.table);
  return { snapshot: stored.snapshot, facts, sides: sidesOf(stored.snapshot, facts) };
}
