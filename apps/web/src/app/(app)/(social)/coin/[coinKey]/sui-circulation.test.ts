import assert from "node:assert/strict";
import test from "node:test";
import { readSuiCirculation } from "./sui-circulation.ts";

test("the SUI header accepts only current-month circulation, never total supply or an old month", async t => {
  const now = new Date();
  const valid = { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, circulatingSupplyValue: 4_100_000_000.25, circulatingSupplyPercentage: .410000000025 };
  const fetcher = t.mock.method(globalThis, "fetch", async () => Response.json(valid));
  assert.deepEqual(await readSuiCirculation(), { atoms: "4100000000250000000", expiresAt: Date.UTC(valid.year, valid.month, 1) });
  for (const bad of [{ year: 2000 }, { month: 0 }, { circulatingSupplyValue: 0 }, { circulatingSupplyValue: 10_000_000_001 }, { circulatingSupplyPercentage: 1 }, { circulatingSupplyValue: "4B" }]) {
    fetcher.mock.mockImplementation(async () => Response.json({ ...valid, ...bad }));
    assert.equal(await readSuiCirculation(), null);
  }
  fetcher.mock.mockImplementation(async () => { throw new Error("offline"); });
  assert.equal(await readSuiCirculation(), null);
});
