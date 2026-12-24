import assert from "node:assert/strict";
import test from "node:test";
import { mergedStreams, streamEdge } from "./wallet-streams.ts";

const at = (row: number) => row;
const page = (address: string, rows: number[], next: string | null) => ({ address, rows, next });

test("several wallets read as one list, and no later page can put a row above one already shown", () => {
  // A's oldest loaded trade is 70 and it has more to read, so B's 60 and 10 wait: A may still hold a 65.
  const first = [[page("a", [100, 70], "a1"), page("b", [90, 60, 10], null)]];
  assert.deepEqual(mergedStreams(first, at), [100, 90, 70]);
  assert.deepEqual(streamEdge(first, at), { edge: 70, cursor: { address: "a", before: "a1" } });
  const second = [...first, [page("a", [65, 20], null)]];
  assert.deepEqual(mergedStreams(second, at), [100, 90, 70, 65, 60, 20, 10]);
  assert.equal(streamEdge(second, at).cursor, null);
});

test("an empty page with a cursor holds the list back; a cursor that answers with itself ends it", () => {
  const waiting = [[page("a", [], "a1"), page("b", [90], null)]];
  assert.deepEqual(mergedStreams(waiting, at), []);
  assert.deepEqual(streamEdge(waiting, at).cursor, { address: "a", before: "a1" });
  const looped = [...waiting, [page("a", [], "a1")]];
  assert.deepEqual(mergedStreams(looped, at), [90]);
  assert.equal(streamEdge(looped, at).cursor, null);
});
