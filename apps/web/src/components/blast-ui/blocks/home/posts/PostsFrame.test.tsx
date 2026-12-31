import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { feedTrades } from "./example-feed.tsx";
import { FeedTrades } from "./FeedTrades.tsx";
import { PostsFrame } from "./PostsFrame.tsx";

const none = () => undefined;
const text = (markup: string) => markup.replaceAll(/<[^>]+>/g, "|");

test("the pill says how many trades wait, and nothing while none do", () => {
  const frame = (waiting: number) => text(renderToStaticMarkup(<PostsFrame frame="desktop" grid={false} onShowNew={none} waiting={waiting}>{null}</PostsFrame>));
  assert.match(frame(1), /\b1\D*new\D*trade\b/);
  assert.match(frame(3), /\b3\D*new\D*trades\b/);
  assert.doesNotMatch(frame(0), /new/);
});

test("trades past the first few are one line that says how many, and opening it says how to fold them", () => {
  const rows = feedTrades("desktop");
  const run = (open: boolean, folded: number) => renderToStaticMarkup(<FeedTrades folded={folded} grid={false} onOpen={none} open={open} rows={open ? rows : rows.slice(0, 3)} />);
  assert.match(run(false, 2), /aria-expanded="false".*2 more trades/s);
  assert.match(run(false, 1), /1 more trade</);
  assert.match(run(true, 2), /aria-expanded="true".*Show fewer trades/s);
  assert.doesNotMatch(run(false, 0), /aria-expanded/);
  assert.equal(run(true, 2).match(/data-list-row/g)?.length, rows.length);
});
