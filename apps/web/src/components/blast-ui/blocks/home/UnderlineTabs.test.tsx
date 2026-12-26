import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { UnderlineTabs, useTabMotion } = await import("../../kit/UnderlineTabs.tsx");

function Board({ phone, tab }: Readonly<{ phone: boolean; tab: string }>) {
  const shared = useTabMotion();
  return <UnderlineTabs label="Test tabs" key={phone ? tab : "desktop"} motion={phone ? shared : undefined}
    tabs={["a", "b"]} names={{ a: "First", b: "Second" }} tab={tab} onTab={() => {}} />;
}

for (const phone of [true, false]) {
  test(`${phone ? "Phone" : "Desktop"} measures the outgoing underline for tab changes only`, async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const show = (tab: string) => act(async () => root.render(<Board phone={phone} tab={tab} />));
    let reads = 0;
    function observeLine() {
      const line = host.querySelector<HTMLElement>('[role="tab"][aria-selected="true"] span span');
      assert.ok(line);
      const rect = line.getBoundingClientRect();
      line.getBoundingClientRect = () => { reads++; return rect; };
    }
    try {
      await show("a");
      observeLine();
      await show("b");
      assert.equal(reads, 1);
      observeLine();
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
    assert.equal(reads, 1);
  });
}
