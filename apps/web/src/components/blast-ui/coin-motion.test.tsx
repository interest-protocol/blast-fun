import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act, createRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinMark } = await import("../social/create/fields.tsx");
const { CoinMedia } = await import("./CoinMedia.tsx");
const { cancelCoinMotion, playCoinCue } = await import("./coin-motion.ts");
const { installMotionMode, motionMode, setMotionMode } = await import("../ui-libraries/motion-mode.ts");

test("a broken loop keeps its poster and releases its place for another logo", async t => {
  const parent = document.createElement("div");
  document.body.append(parent);
  const root = createRoot(parent);
  const old = globalThis.IntersectionObserver;
  Object.assign(globalThis, { IntersectionObserver: class {
    callback: IntersectionObserverCallback;
    constructor(callback: IntersectionObserverCallback) { this.callback = callback; }
    observe() { this.callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
    disconnect() {}
  } });
  t.after(async () => {
    await act(async () => root.unmount());
    parent.remove();
    globalThis.IntersectionObserver = old;
  });
  const image = createRef<HTMLImageElement>();
  const poster = "/dev/ui/frame/coin-art?asset=" + "1".repeat(64) + ".poster.webp";
  const logos = (count: number) => Array.from({ length: count }, (_, i) =>
    <CoinMedia key={i} alt="" detail ref={i === 0 ? image : undefined} src={poster} />);
  await act(async () => root.render(logos(2)));
  assert.equal(image.current, parent.firstElementChild);
  assert.match(image.current!.src, /motion\.webp$/);
  await act(async () => { image.current!.dispatchEvent(new window.Event("error")); });
  await act(async () => root.render(logos(3)));
  assert.match(image.current!.src, /poster\.webp$/);
  assert.equal(parent.querySelectorAll('img[src$="motion.webp"]').length, 2);
});

test("a saved Launch logo plays in the editor and follows motion settings", async t => {
  const parent = document.createElement("div");
  document.body.append(parent);
  const root = createRoot(parent);
  const old = globalThis.IntersectionObserver;
  const previous = motionMode();
  Object.assign(globalThis, { IntersectionObserver: class {
    callback: IntersectionObserverCallback;
    constructor(callback: IntersectionObserverCallback) { this.callback = callback; }
    observe() { this.callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
    disconnect() {}
  } });
  t.after(async () => {
    await act(async () => root.unmount());
    setMotionMode(previous);
    parent.remove();
    globalThis.IntersectionObserver = old;
  });
  const poster = "https://p7ns5xeckaua4oov.public.blob.vercel-storage.com/create-logos/cf9acd32-0659-4bf1-9a7f-df55adcb550e/" + "a".repeat(64) + ".poster.webp";
  await act(async () => {
    setMotionMode("Full");
    root.render(<CoinMark draft={{ name: "Sun Daze" }} logo={poster} size="s112" />);
  });
  assert.equal(parent.querySelector("img")?.src, poster.replace(".poster.", ".motion."));
  await act(async () => setMotionMode("Off"));
  assert.equal(parent.querySelector("img")?.src, poster);
});

test("a visible arrival still permits a chime when the visual budget is full", t => {
  const lane = document.createElement("div");
  document.body.append(lane);
  Object.assign(globalThis, { innerWidth: 1200, innerHeight: 800 });
  t.after(() => {
    cancelCoinMotion();
    lane.remove();
    Reflect.deleteProperty(globalThis, "innerWidth");
    Reflect.deleteProperty(globalThis, "innerHeight");
  });
  for (let i = 0; i < 3; i++) {
    const row = document.createElement("div");
    const logo = document.createElement("span");
    logo.className = "k-tile";
    logo.getBoundingClientRect = () => new window.DOMRect(30, 30, 40, 40);
    row.append(logo);
    lane.append(row);
    assert.equal(playCoinCue(row, "spawn"), true);
  }
  assert.equal(lane.querySelectorAll(".blast-energy").length, 2);
});

test("a remounted shell reads the choice made in another tab while away", () => {
  setMotionMode("Subtle");
  installMotionMode()();
  localStorage.setItem("blast.animations", JSON.stringify("Off"));
  const off = installMotionMode();
  assert.equal(motionMode(), "Off");
  assert.equal(document.documentElement.dataset.blastMotion, "Off");
  off();
  setMotionMode("Full");
});
