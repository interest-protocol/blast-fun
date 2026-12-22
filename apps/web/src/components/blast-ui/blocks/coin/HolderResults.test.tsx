import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { HolderResults } from "./HolderResults.tsx";

const dev = { address: "0x" + "d".repeat(64), symbol: "AUG" };
const line = (holding?: Parameters<typeof HolderResults>[0]["dev"]) =>
  renderToStaticMarkup(<HolderResults data={undefined} dev={holding} isError={false} isPending retry={undefined} />);

// The line used to arrive with the balance and leave with the last sale, and the holders jumped each time.
test("the dev's line keeps its place whether the balance is unknown, held or sold", () => {
  assert.match(line({ ...dev, balance: null }), /Dev holding.*Balance not available/);
  assert.match(line({ ...dev, balance: BigInt(1_000), decimals: 0, share: 500 }), /Dev holding.*1K.*AUG.*5%/);
  const sold = line({ ...dev, balance: BigInt(0), decimals: 0, share: 0 });
  assert.match(sold, /Dev holding.*>0<.*AUG/);
  assert.doesNotMatch(sold, /%/, "nothing held has no share to show");
  assert.doesNotMatch(line(), /Dev holding/, "a coin without a known dev has no line");
});
