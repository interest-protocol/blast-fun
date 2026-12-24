import assert from "node:assert/strict";
import test from "node:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { EXAMPLE_NOW } from "./example-posts.ts";
import { PostsLoading, ThesesLoading } from "./PostsFrame.tsx";
import { PostsPanel } from "./PostsPanel.tsx";

const none = () => undefined;
/** The markup without the ids React numbers by place. */
const markup = (node: ReactNode) => renderToStaticMarkup(node).replaceAll(/_R_\w+_/g, "id");

test("the tab stands the same before its code as before its theses, so neither moves it", () => {
  for (const [frame, view] of [["desktop", "list"], ["desktop", "grid"], ["phone", undefined]] as const) {
    const panel = <PostsPanel empty={null} frame={frame} handlers={{ onToggle: none, onRocket: none, onShare: none, onBuy: none }}
      theses={{ list: <ThesesLoading frame={frame} grid={view === "grid"} />, ready: false }} loading more={false} newPosts={null} now={EXAMPLE_NOW} onShowNew={none} posts={[]} view={view} />;
    assert.equal(markup(<PostsLoading frame={frame} view={view} />), markup(panel), `${frame} ${view}`);
  }
});
