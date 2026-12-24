import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { HolderResults } from "./HolderResults.tsx";

const dev = { address: "0x" + "d".repeat(64), symbol: "AUG" };
const line = (holding?: Parameters<typeof HolderResults>[0]["dev"]) =>
  renderToStaticMarkup(<HolderResults data={undefined} dev={holding} isError={false} isPending retry={undefined} />);

// The line used to arrive with the balance and leave with the last sale, and the holders jumped each time.
// Jose, 2026-12-23: "use both in both components and label them correctly".
test("a coin whose fee cap moved names the Dev and the launcher, each with its own balance and wallet", () => {
  const launcher = { address: "0x" + "a".repeat(64), symbol: "AUG", balance: BigInt(30), decimals: 0, share: 160 };
  const html = renderToStaticMarkup(<HolderResults data={undefined} dev={{ ...dev, balance: BigInt(1_000), decimals: 0, share: 500 }} launcher={launcher} isError={false} isPending retry={undefined} />);
  assert.match(html, /Dev holding.*0xdddd.*>1K<.*5%.*Launcher holding.*0xaaaa.*>30<.*1\.6%/);
});

test("a coin whose first count is running is loading, never a coin that nobody holds", () => {
  const none = { holders: [], as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } };
  const draw = (counting: boolean, isError = false) => renderToStaticMarkup(<HolderResults data={none} isError={isError} isPending={false} counting={counting} retry={() => {}} />);
  assert.match(draw(true), /Holders are loading.*Still counting this coin’s holders\./);
  assert.doesNotMatch(draw(true), /No holders reported|Retry/);
  assert.match(draw(true, true), /Still counting this coin’s holders\..*Holders delayed\. Showing the last update\..*Retry/, "a refresh that failed still says so");
  assert.match(draw(false), /No holders reported/);
});

test("the dev's line keeps its place whether the balance is unknown, held or sold", () => {
  assert.match(line({ ...dev, balance: null }), /Dev holding.*—.*No figure/, "a failed read has no figure to wait for");
  const unread = line({ ...dev, balance: null, waiting: true });
  assert.match(unread, /Dev holding.*aria-hidden="true"[^>]*>000\.0K AUG<.*Reading balance/);
  assert.doesNotMatch(unread, /—/, "a dash says there is none, and this one is only on its way");
  assert.match(line({ ...dev, balance: BigInt(1_000), decimals: 0, share: 500 }), /Dev holding.*1K.*AUG.*5%/);
  const sold = line({ ...dev, balance: BigInt(0), decimals: 0, share: 0 });
  assert.match(sold, /Dev holding.*>0<.*AUG/);
  assert.doesNotMatch(sold, /%/, "nothing held has no share to show");
  assert.doesNotMatch(line(), /Dev holding/, "a coin without a known dev has no line");
});
