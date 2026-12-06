import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";
import type { SearchPanelGroup, SearchPanelRow } from "./SearchPanel.tsx";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SearchPanel } = await import("./SearchPanel.tsx");

test("Search keeps the selected link visible when preceding results arrive", async (t) => {
  const scrolled: string[] = [];
  t.mock.method(window.HTMLElement.prototype, "scrollIntoView", function (this: HTMLElement) { scrolled.push(this.id); });
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(() => act(() => root.unmount()));
  const row = (key: string): SearchPanelRow => ({
    key, name: key, sub: key, label: key, href: "/" + key, face: { kind: "person", name: key },
  });
  const people = { id: "people", title: "People", rows: [row("alice")] };
  const coins = { id: "coins", title: "Coins", rows: [row("sui")] };
  const render = (groups: readonly SearchPanelGroup[], active: number) => act(() => root.render(
    <SearchPanel listId="search" topic="all" topicKeys={{ all: "1", coins: "2", people: "3", posts: "4" }}
      groups={groups} active={active} typed onTopic={() => {}} onActive={() => {}} onOpen={() => {}} />,
  ));

  await render([people], 0);
  const selected = container.querySelector('[role="option"][aria-selected="true"]');
  assert.ok(selected);
  assert.deepEqual(scrolled, ["search-o-0"]);
  await render([coins, people], 1);
  assert.ok(container.querySelector("#search-o-1") === selected);
  assert.deepEqual(scrolled, ["search-o-0", "search-o-1"]);
  await render([coins, people], 1);
  assert.equal(scrolled.length, 2);
});
