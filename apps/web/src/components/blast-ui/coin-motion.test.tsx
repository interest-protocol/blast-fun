import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act, createRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinMark } = await import("../social/create/fields.tsx");
const { CoinMedia } = await import("./CoinMedia.tsx");
const { RankMotion } = await import("./blocks/home/RankMotion.tsx");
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

test("a graduate stays in its new place while a press buys", async (t) => {
  const row = document.createElement("div");
  row.dataset.listRow = "moon";
  const logo = document.createElement("span");
  logo.className = "k-tile";
  row.append(logo);
  document.body.append(row);
  Object.assign(globalThis, { innerWidth: 1200, innerHeight: 800 });
  const previous = motionMode();
  setMotionMode("Full");
  const moves: unknown[] = [];
  row.animate = ((frames: Keyframe[]) => {
    moves.push(frames[0]!.translate);
    const animation = { cancel() { animation.oncancel?.(); }, oncancel: null as (() => void) | null };
    return animation;
  }) as never;
  t.after(() => {
    cancelCoinMotion();
    row.remove();
    setMotionMode(previous);
    Reflect.deleteProperty(globalThis, "innerWidth");
    Reflect.deleteProperty(globalThis, "innerHeight");
  });
  const at = (left: number) => () => new window.DOMRect(left, 30, 40, 40);
  row.getBoundingClientRect = logo.getBoundingClientRect = at(630);
  const bonding = document.body.appendChild(document.createElement("div"));
  const root = createRoot(bonding);
  const list = (coins: readonly string[]) => act(async () => root.render(<RankMotion group="bonding" order={coins.join()}>
    {coins.map((coin) => <div data-list-row={coin} key={coin} />)}
  </RankMotion>));
  t.after(async () => {
    await act(async () => root.unmount());
    bonding.remove();
  });
  const graduate = async (stay: boolean) => {
    await list(["moon", "sun"]);
    await list(["sun"]);
    moves.length = 0;
    assert.equal(playCoinCue(row, "graduation", 0, stay), true);
    return moves.filter(Boolean);
  };
  assert.deepEqual(await graduate(true), [], "it lights up where it now is");
  assert.deepEqual(await graduate(false), ["-630px -30px"], "it crosses over from Bonding");

  let bought = 0;
  bonding.addEventListener("click", () => bought++);
  const under = bonding.querySelector("[data-list-row]")!;
  const send = (type: string, x: number, detail = 1) => under.dispatchEvent(
    new window.MouseEvent(type, { bubbles: true, cancelable: true, detail: type === "click" ? detail : 0, clientX: x, clientY: 40 }));
  const press = (x: number) => { send("pointerdown", x); send("click", x); };
  press(640);
  assert.equal(bought, 0, "a press where the crossing coin is drawn is not the coin's under it");
  press(100);
  assert.equal(bought, 1, "a press beside it is");
  send("click", 640, 0);
  assert.equal(bought, 2, "the keyboard presses the coin it is on");
  send("pointerdown", 640);
  cancelCoinMotion();
  send("click", 640);
  assert.equal(bought, 2, "a press that began on it ends as nothing after it has landed");
  press(640);
  assert.equal(bought, 3);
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

test("all visible Home logos loop without a pointer and return to posters offscreen", async t => {
  const parent = document.createElement("div");
  document.body.append(parent);
  const root = createRoot(parent);
  const previous = motionMode();
  const old = globalThis.IntersectionObserver;
  const visibility = new Map<Element, (visible: boolean) => void>();
  Object.assign(globalThis, { IntersectionObserver: class {
    callback: IntersectionObserverCallback;
    constructor(callback: IntersectionObserverCallback) { this.callback = callback; }
    observe(node: Element) {
      visibility.set(node, visible => this.callback([{ isIntersecting: visible } as IntersectionObserverEntry], this as unknown as IntersectionObserver));
    }
    disconnect() {}
  } });
  t.after(async () => {
    await act(async () => root.unmount());
    setMotionMode(previous);
    parent.remove();
    globalThis.IntersectionObserver = old;
  });
  const poster = "/dev/ui/frame/coin-art?asset=" + "2".repeat(64) + ".poster.webp";
  await act(async () => {
    setMotionMode("Full");
    root.render(<>
      <div data-list-row="a" data-list-lane="new"><CoinMedia alt="" src={poster} /></div>
      <div data-desktop-home=""><CoinMedia alt="" src={poster} /></div>
      <div data-phone-home=""><CoinMedia alt="" src={poster} /></div>
      <aside><CoinMedia alt="" src={poster} /></aside>
    </>);
  });
  const count = () => parent.querySelectorAll('img[src$="motion.webp"]').length;
  assert.equal(count(), 0);
  await act(async () => visibility.forEach(show => show(true)));
  assert.equal(count(), 3);
  await act(async () => visibility.get(parent.querySelector("img")!)!(false));
  assert.equal(count(), 2);
  await act(async () => setMotionMode("Subtle"));
  assert.equal(count(), 0);
});
