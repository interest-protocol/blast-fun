import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";
import type { RailTalk } from "./post.ts";
import { PostsRail } from "./PostsRail.tsx";
import standout from "../Standout.module.css";

function talk(key: string, dir: "up" | "down"): RailTalk {
  return {
    key, symbol: key, logo: null, toneKey: key, href: `/coin/${key}`, posts: 2, marketCap: "$10K",
    change: { text: dir === "up" ? "+40%" : "−40%", dir }, standout: { change: true, marketCap: true }, label: key,
  };
}

/** Emphasize gains only: a big fall is never marked, however far it moved. */
test("the rail marks a standout rise in bold and leaves a standout fall plain", async () => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");

  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<PostsRail calls={[]} onOpenCall={() => {}} talk={[talk("UP", "up"), talk("DOWN", "down")]} />));
  const [up, down] = [...host.querySelectorAll(".hp-rv")];
  const emphasizedIn = (cell: Element) => [...cell.querySelectorAll(`.${standout.emphasis}`)].map((el) => el.textContent);
  assert.deepEqual(emphasizedIn(up!), ["$10K", "+40%"]);
  assert.deepEqual(emphasizedIn(down!), ["$10K"], "the falling change stays plain; the cap is still a standout");
  await act(async () => root.unmount());
  host.remove();
});
