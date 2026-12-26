import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, testEvent } from "../../../../../test/fixtures/social/test-dom.ts";
import { useBubbleDrag } from "./use-bubble-drag.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

type Wallet = Readonly<{ id: string; x: number; y: number; r: number }>;
const [ann, bob]: [Wallet, Wallet] = [{ id: "ann", x: 20, y: 50, r: 5 }, { id: "bob", x: 80, y: 50, r: 5 }];

function Plot({ wallets }: Readonly<{ wallets: readonly Wallet[] }>) {
  const { bubbles, grip } = useBubbleDrag(wallets, 100);
  return <svg><g {...grip}>{bubbles.map(({ id, x, y, r }, index) => <circle key={id} id={id} data-wallet="" data-index={index} cx={x} cy={y} r={r} />)}</g></svg>;
}

test("a refresh during a pull never moves the wallet that took the held one's place", async t => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const show = (wallets: readonly Wallet[]) => act(async () => root.render(<Plot wallets={wallets} />));
  const x = (id: string) => Number(host.querySelector("#" + id)!.getAttribute("cx"));
  await show([ann, bob]);
  const held = host.querySelector("#ann")!;
  held.setPointerCapture = () => undefined;
  const point = (type: string, clientX: number) => act(async () => {
    held.dispatchEvent(testEvent(type, { pointerId: 1, isPrimary: true, button: 0, clientX, clientY: 50 }));
    await new Promise(requestAnimationFrame);
  });
  await point("pointerdown", 20);
  await point("pointermove", 40);
  assert.equal(x("ann"), 40);
  await show([bob, ann]);
  assert.deepEqual([x("ann"), x("bob")], [20, 80]);
  await point("pointermove", 50);
  assert.deepEqual([x("ann"), x("bob")], [20, 80]);
});
