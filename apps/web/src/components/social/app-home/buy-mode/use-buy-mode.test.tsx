import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { BuyModeFace } = await import("#web/components/blast-ui/blocks/home/desktop/BuyMode.tsx");
const { BuyModeFaces } = await import("#web/components/blast-ui/blocks/home/desktop/buy-mode-faces.ts");
const { useBuyMode } = await import("./use-buy-mode.ts");
const { SETTLE_MS } = await import("./buy-mode-press.ts");

type Mode = ReturnType<typeof useBuyMode>;

async function open(t: { after: (run: () => unknown) => void }) {
  const sent: number[] = [];
  const said: string[] = [];
  let mode!: Mode;
  const side = { steps: ["Buy 2 SUI"], covered: 1, send: (step: number) => { sent.push(step); } };
  function Page({ ready = true, guest = false }: Readonly<{ ready?: boolean; guest?: boolean }>) {
    mode = useBuyMode({ place: true, ready, guest, onSignIn: () => said.push("sign in") });
    return <BuyModeFaces value={mode.register}><div><a href="/coin/cat">Cat</a><BuyModeFace coin={{ key: "cat", symbol: "CAT", buy: side, sell: side }} /></div></BuyModeFaces>;
  }
  const page = document.createElement("div");
  document.body.replaceChildren(page);
  const root = createRoot(page);
  t.after(() => act(async () => root.unmount()));
  const draw = (props: Parameters<typeof Page>[0] = {}) => act(async () => root.render(<Page {...props} />));
  await draw();
  return {
    draw, page, said, sent,
    on: () => mode.on,
    face: () => page.querySelector("[data-buy-mode-face]"),
    toggle: async () => { let words: string | null = ""; await act(async () => { words = mode.toggle(); }); return words; },
  };
}

test("the key turns the mode on and off, and a coin takes a press only while it is on", async (t) => {
  t.mock.method(document, "hasFocus", () => true);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const { face, on, page, sent, toggle } = await open(t);
  assert.equal(face(), null);
  assert.equal(await toggle(), "Buy mode on");
  const element = face();
  assert.ok(element);
  const mouse = (type: string, buttons: number) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { pointerId: 1, pointerType: "mouse", clientX: 5, clientY: 5, button: 0, buttons });
    element.dispatchEvent(event as unknown as Event);
  };
  mouse("pointerover", 0);
  now += SETTLE_MS;
  await act(async () => { mouse("pointerdown", 1); mouse("pointerup", 0); });
  assert.deepEqual(sent, [0]);
  assert.equal(element.textContent, "Buy 2 SUICAT", "the amount and the coin it buys");
  assert.equal(await toggle(), "Buy mode off");
  assert.equal(on(), false);
  assert.equal(page.querySelector("[data-buy-mode-face]"), null);
});

test("signing out, another tab and a hidden page turn it off, and it stays off after", async (t) => {
  const { draw, on, toggle } = await open(t);
  await toggle();
  await draw({ ready: false });
  assert.equal(on(), false);
  await draw();
  assert.equal(on(), false);
  await toggle();
  t.mock.getter(document, "hidden", () => true);
  await act(async () => document.dispatchEvent(new window.Event("visibilitychange") as unknown as Event));
  assert.equal(on(), false);
});

test("signed out it asks to sign in, and where it has no place the key does nothing", async (t) => {
  const { draw, on, said, toggle } = await open(t);
  await draw({ ready: false, guest: true });
  assert.equal(await toggle(), "Sign in");
  assert.deepEqual(said, ["sign in"]);
  await draw({ ready: false });
  assert.equal(await toggle(), null);
  assert.equal(on(), false);
});
