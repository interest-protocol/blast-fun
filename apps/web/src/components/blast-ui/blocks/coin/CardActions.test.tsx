import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import { copyImage, download, shareOrCopy } from "./card-sharing.ts";
import type { MadeCard } from "./use-card-file.ts";

installTestDom();
const { act, useRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CardActions } = await import("./CardActions.tsx");
const { useCardFile } = await import("./use-card-file.ts");

const TARGET = { symbol: "FROG", url: "https://blast.fun/c/frog", what: "Map link" };
const FILE = new File(["png"], "blast-frog-map.png", { type: "image/png" });
const MADE: MadeCard = { key: "a", file: FILE, url: "blob:a" };

/** Puts browser abilities on `navigator` for one test. */
function abilities(t: TestContext, values: Readonly<Record<string, unknown>>) {
  for (const [name, value] of Object.entries(values)) {
    const before = Object.getOwnPropertyDescriptor(navigator, name);
    Object.defineProperty(navigator, name, { configurable: true, value });
    t.after(() => {
      if (before) Object.defineProperty(navigator, name, before);
      else Reflect.deleteProperty(navigator, name);
    });
  }
}

async function mount(t: TestContext, element: React.ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const render = (next: React.ReactNode) => act(async () => root.render(next));
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await render(element);
  return { host, render };
}

test("Share sends the picture and its link, and closing the share sheet is no failure", async t => {
  const sent: ShareData[] = [];
  let fails: Error | null = null;
  abilities(t, { canShare: () => true, share: async (data: ShareData) => { if (fails) throw fails; sent.push(data); } });
  assert.equal(await shareOrCopy(MADE, TARGET), "");
  assert.deepEqual([sent[0]!.files, sent[0]!.url], [[FILE], TARGET.url]);
  fails = new DOMException("closed", "AbortError");
  assert.equal(await shareOrCopy(MADE, TARGET), "");
  fails = new Error("no");
  assert.equal(await shareOrCopy(MADE, TARGET), "Sharing failed. Try again.");
});

test("a browser that cannot share files copies the link", async t => {
  const copied: string[] = [];
  abilities(t, { canShare: undefined, clipboard: { writeText: async (text: string) => { copied.push(text); } } });
  assert.equal(await shareOrCopy(MADE, TARGET), "Map link copied.");
  assert.deepEqual(copied, [TARGET.url]);
});

test("copying the picture says what happened, refused or not", async t => {
  const written: unknown[] = [];
  let refuse = false;
  const before = globalThis.ClipboardItem;
  globalThis.ClipboardItem = class { constructor(readonly items: unknown) {} } as unknown as typeof ClipboardItem;
  t.after(() => { globalThis.ClipboardItem = before; });
  abilities(t, { clipboard: { write: async (items: unknown[]) => { if (refuse) throw new Error("no"); written.push(...items); } } });
  assert.match(await copyImage(MADE), /^Image copied/);
  assert.equal(written.length, 1);
  refuse = true;
  assert.match(await copyImage(MADE), /Download it instead/);
});

test("Download saves the picture under its name", t => {
  const saved: string[] = [];
  t.mock.method(Object.getPrototypeOf(document.createElement("a")), "click", function (this: HTMLAnchorElement) { saved.push(this.download, this.href); });
  assert.equal(download(MADE, "blast-frog-map.png"), "Download started.");
  assert.deepEqual(saved, ["blast-frog-map.png", "blob:a"]);
  assert.equal(download(null, "x.png"), "");
});

test("a picture that could not be drawn does not hide whether the link was copied", async t => {
  let refuse = false;
  abilities(t, { canShare: undefined, clipboard: { writeText: async () => { if (refuse) throw new Error("no"); } } });
  const { host } = await mount(t, <CardActions made={{ key: "a", file: null, url: null }} target={TARGET} name="x.png" />);
  const status = () => host.querySelector('[role="status"]')!.textContent!;
  const copy = () => act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Copy link")!.click());
  assert.match(status(), /could not be drawn/);
  await copy();
  assert.match(status(), /could not be drawn.*Map link copied\./);
  refuse = true;
  await copy();
  assert.match(status(), /could not be drawn.*Sharing failed/);
});

/** Draws as a browser would: each picture gets its own address, and `live` holds the ones that still work. */
function drawing(t: TestContext) {
  const live = new Set<string>();
  const state = { live, made: 0, fails: false };
  const image = globalThis.Image;
  globalThis.Image = class { src = ""; naturalWidth = 1200; naturalHeight = 675; async decode() { if (state.fails) throw new Error("no"); } } as unknown as typeof Image;
  const serializer = globalThis.XMLSerializer;
  globalThis.XMLSerializer = document.defaultView!.XMLSerializer;
  t.after(() => { globalThis.Image = image; globalThis.XMLSerializer = serializer; });
  t.mock.method(globalThis, "fetch", async () => new Response(new Uint8Array([1])));
  const canvas = Object.getPrototypeOf(document.createElement("canvas"));
  t.mock.method(canvas, "getContext", () => ({ drawImage() {} }));
  t.mock.method(canvas, "toBlob", (done: BlobCallback) => done(new Blob(["png"])));
  t.mock.method(URL, "createObjectURL", () => {
    const url = `blob:${++state.made}`;
    live.add(url);
    return url;
  });
  t.mock.method(URL, "revokeObjectURL", (url: string) => { live.delete(url); });
  return state;
}

function Card({ card }: Readonly<{ card: string }>) {
  const art = useRef<SVGSVGElement>(null);
  const made = useCardFile(art, card, "x.png");
  return <><svg ref={art} /><output>{made ? made.url ?? "failed" : "waiting"}</output></>;
}

test("going back to a card before the other is drawn never offers an address that stopped working", async t => {
  const state = drawing(t);
  const { host, render } = await mount(t, <Card card="coin" />);
  const url = () => host.querySelector("output")!.textContent!;
  await waitFor(() => url() === "blob:1", "the first picture", 5_000);
  await render(<Card card="risk" />);
  assert.equal(url(), "waiting");
  await render(<Card card="coin" />);
  assert.ok(state.live.has(url()), `${url()} still works`);
  await waitFor(() => url() === "blob:2", "the picture drawn again", 5_000);
  assert.deepEqual([...state.live], ["blob:2"], "the one it replaced is let go");
  await render(null);
  assert.equal(state.live.size, 0);
});

test("a picture that fails is said to have failed", async t => {
  drawing(t).fails = true;
  const { host } = await mount(t, <Card card="coin" />);
  await waitFor(() => host.querySelector("output")!.textContent === "failed", "the failure");
});
