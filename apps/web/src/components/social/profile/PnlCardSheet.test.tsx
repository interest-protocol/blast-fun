import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createRequire, registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { useState } from "react";
import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { coveredList, coverPictures } from "@blast/core/modules/social/coins/covered-pictures.ts";
import { installTestDom, pageHeld, recordAnimations } from "../../../../test/fixtures/social/test-dom.ts";

// As on a real page, which comes with its list.
coverPictures(coveredList([], Date.now()));
const { document } = installTestDom();
// Next's image component is verified in the browser; DOM tests need only its image.
const reactUrl = pathToFileURL(createRequire(import.meta.url).resolve("react")).href;
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === "next/image") return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(`import {createElement} from ${JSON.stringify(reactUrl)}; export default function Image({unoptimized, ...props}) { return createElement('img', props); }`)}` };
  return nextResolve(specifier, context);
} });
const motion = recordAnimations();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { default: PnlCardSheet } = await import("./PnlCardSheet");
const card = { callsign: "nova", figures: PROFILE_PNL.totals };

/** Answers every read of the page, and hands back what the server was asked. The still card's fonts are files of the site. */
function answer(t: TestContext, read: () => Response) {
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (path: string | URL | Request) => {
    if (!String(path).startsWith("/api/")) return new Response("font");
    paths.push(String(path));
    return read();
  });
  return paths;
}
/** An account whose trades leave no line to draw keeps the still card. */
const noLine = () => Response.json({ replay: "portfolio", range: "all", coin_type: null, start_ms: 0, end_ms: 1, points: [], trades: [] });
function mount(t: TestContext) {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); motion.all.length = 0; });
  return { container, root };
}

const buttonNamed = (container: HTMLElement, name: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === name);
/** A failed check on an element prints the whole page, so ask only whether it is there. */
const shows = (container: HTMLElement, selector: string) => container.querySelector(selector) !== null;
const STILL = 'img[src^="blob:"]';

test("a portfolio's failed read leaves its still card, says so, and Try again plays it", async t => {
  recordExports(t);
  let up = false;
  const paths = answer(t, () => up ? Response.json({
    replay: "portfolio", range: "1w", coin_type: null, start_ms: 0, end_ms: 86_400_000,
    points: [{ at_ms: 0, value_usd: 0 }, { at_ms: 86_400_000, value_usd: -170 }], trades: [],
  }) : new Response(null, { status: 503 }));
  const { container, root } = mount(t);
  // It has the week's daily marks, which must not stand in for the read quietly.
  const week = { ...card, days: 7 as const, values: [0, -50, -170] };
  await act(async () => root.render(<PnlCardSheet card={week} onClose={() => {}} />));
  const failed = () => {
    assert.equal(container.querySelector('[role="alert"]')?.textContent, "The trades could not load.");
    assert.deepEqual([shows(container, STILL), shows(container, "a[download]"), shows(container, 'input[type="range"]')], [true, true, false]);
  };
  failed();
  const again = buttonNamed(container, "Try again")!;
  again.focus();
  await act(async () => again.click());
  failed();
  assert.equal(document.activeElement === again, true, "a second failure leaves the focus on the button");
  assert.equal(paths.length, 2, "one read when it opens and one for each press");
  up = true;
  await act(async () => again.click());
  assert.deepEqual([shows(container, '[role="alert"]'), shows(container, STILL), shows(container, 'svg[role="img"][aria-label^="@nova portfolio PnL"]')], [false, false, true]);
  assert.equal(document.activeElement?.getAttribute("role"), "dialog", "the button is gone, and the focus stays in the sheet");
  assert.equal(paths.length, 3);
});

test("the answer after a failed read plays the position on the card", async t => {
  recordExports(t);
  const asset = { ...PROFILE_PNL.assets[0]!, open_trade: { invested_usd: "240.00", realized_usd: "0.00" } };
  let up = false;
  const paths = answer(t, () => up ? Response.json({
    replay: "coin", range: null, coin_type: asset.coin_type, start_ms: 0, end_ms: 86_400_000,
    points: [{ at_ms: 0, value_usd: 10_000, pnl_usd: 0 }, { at_ms: 43_200_000, value_usd: 11_000, pnl_usd: 24 }, { at_ms: 86_400_000, value_usd: 13_300, pnl_usd: 80 }],
    trades: [{ at_ms: 0, side: "buy", coin_type: asset.coin_type, symbol: asset.symbol, icon_url: null, usd: 240 }],
  }) : new Response(null, { status: 503 }));
  const { container, root } = mount(t);
  const position = { callsign: "nova", asset, figures: asset, period: "Open trade" as const, returnText: "+33.3%" };
  await act(async () => root.render(<PnlCardSheet card={position} onClose={() => {}} />));
  assert.equal(container.querySelector(STILL)?.getAttribute("alt"), "@nova · $KSTL · Open trade · +$80.00 · +33.3%");
  up = true;
  await act(async () => buttonNamed(container, "Try again")!.click());
  assert.deepEqual([shows(container, '[role="alert"]'), shows(container, 'svg[role="img"][aria-label^="@nova $KSTL PnL"]'), shows(container, 'input[type="range"]')], [false, true, true]);
  const [first, second] = paths.map(path => new URL(path, "https://blast.test").searchParams);
  assert.deepEqual([first!.get("replay"), first!.get("coin"), first!.get("trade"), first!.has("wallet")], ["coin", asset.coin_type, "open", false]);
  assert.equal(String(first), String(second));
});

test("closing a card finishes the sheet exit and restores the opener, including after a render failure", async (t) => {
  answer(t, noLine);
  const { container, root } = mount(t);
  function Page() {
    const [show, setShow] = useState(false);
    return <><ButtonBase onClick={() => setShow(true)}>Create card</ButtonBase>{show ? <PnlCardSheet card={card} onClose={() => setShow(false)} /> : null}</>;
  }
  await act(async () => root.render(<Page />));
  const opener = container.querySelector<HTMLButtonElement>("button")!;
  opener.focus();
  await act(async () => opener.click());
  assert.match(container.textContent!, /Card could not render/);
  assert.ok(document.querySelector('[role="dialog"]'));
  // Every profile is public now, so the note says only what Share on X does.
  assert.match(document.body.textContent!, /Share on X creates a public card link\./);
  assert.doesNotMatch(document.body.textContent!, /portfolio settings/);
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
  assert.ok(document.querySelector('[role="dialog"]'), "sheet stays mounted for its exit");
  await act(async () => motion.finishAll());
  assert.equal(document.querySelector('[role="dialog"]') === null, true);
  assert.equal(document.activeElement === opener, true);
  assert.ok(!pageHeld());
});


function recordExports(t: TestContext) {
  const sizes: number[][] = [];
  const canvas = Object.getPrototypeOf(document.createElement("canvas"));
  const getContext = Object.getOwnPropertyDescriptor(canvas, "getContext")!;
  const toBlob = Object.getOwnPropertyDescriptor(canvas, "toBlob")!;
  const toDataURL = Object.getOwnPropertyDescriptor(canvas, "toDataURL")!;
  const decoded: string[] = [];
  Object.defineProperty(globalThis, "Image", { configurable: true, value: class { src = ""; naturalWidth = 640; naturalHeight = 480; async decode() { decoded.push(this.src); } } });
  Object.defineProperty(canvas, "getContext", { configurable: true, value: () => ({ drawImage() {} }) });
  Object.defineProperty(canvas, "toBlob", { configurable: true, value: function(this: HTMLCanvasElement, done: BlobCallback) {
    sizes.push([this.width, this.height]);
    done(new Blob(["png"], { type: "image/png" }));
  } });
  Object.defineProperty(canvas, "toDataURL", { configurable: true, value: () => "data:image/png;base64,aGVsbG8=" });
  t.after(() => {
    Object.defineProperty(canvas, "getContext", getContext);
    Object.defineProperty(canvas, "toBlob", toBlob);
    Object.defineProperty(canvas, "toDataURL", toDataURL);
    Reflect.deleteProperty(globalThis, "Image");
  });
  return { decoded, sizes };
}

test("card photos prefer the original X image and fall back to the stored thumbnail only when needed", async t => {
  const { prepareCardAvatar } = await import("#web/components/blast-ui/social-card-icon.ts");
  const { decoded } = recordExports(t);
  const base = "https://pbs.twimg.com/profile_images/123/photo";
  const stored = base + "_normal.jpg";
  assert.ok(await prepareCardAvatar(stored, 432));
  assert.deepEqual(decoded, [base + ".jpg"]);
  decoded.length = 0;
  t.mock.method(Image.prototype, "decode", async function(this: HTMLImageElement) {
    decoded.push(this.src);
    if (this.src !== stored) throw new Error("Missing photo");
  });
  assert.ok(await prepareCardAvatar(stored, 432));
  assert.deepEqual(decoded, [base + ".jpg", base + "_400x400.jpg", stored]);
});

test("replay PNG rasterizes the full portrait at download resolution without resizing the preview", async t => {
  const { replayPng } = await import("#web/components/blast-ui/blocks/profile/replay-export.ts");
  const { decoded, sizes } = recordExports(t);
  const art = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  art.setAttribute("width", "360");
  art.setAttribute("height", "456");
  art.setAttribute("viewBox", "0 0 360 456");
  await replayPng(art);
  assert.deepEqual(sizes, [[2160, 2736]]);
  assert.match(decodeURIComponent(decoded[0]!), /width="2160" height="2736" viewBox="0 0 360 456"/);
  assert.equal(art.getAttribute("width"), "360");
  assert.equal(art.getAttribute("height"), "456");
});

test("sharing and cancellation always use the current card", async (t) => {
  answer(t, noLine);
  const { decoded, sizes } = recordExports(t);
  Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
  let complete = () => {};
  let cancel = () => {};
  let calls = 0;
  Object.defineProperty(navigator, "share", { configurable: true, value: (data: ShareData) => {
    assert.equal(data.url, `${window.location.origin}/?ref=nova`);
    assert.equal(data.files?.length, 1);
    calls += 1;
    return new Promise<void>((resolve, reject) => {
      complete = resolve;
      cancel = () => reject(new DOMException("Cancelled", "AbortError"));
    });
  } });
  t.after(() => {
    Reflect.deleteProperty(navigator, "canShare");
    Reflect.deleteProperty(navigator, "share");
  });
  const { container, root } = mount(t);
  await act(async () => root.render(<PnlCardSheet card={card} onClose={() => {}} />));
  const share = [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Share")!;
  const status = container.querySelector('[role="status"]')!;
  await act(async () => share.click());
  assert.equal(share.disabled, true);
  await act(async () => complete());
  assert.equal(status.textContent, "Card shared.");
  await act(async () => share.click());
  assert.equal(status.textContent, "", "a new attempt must not announce the previous share's success");
  await act(async () => cancel());
  assert.equal(status.textContent, "");
  assert.equal(share.disabled, false);
  assert.ok(container.querySelector("a[download]"), "cancelling preserves the download fallback");
  await act(async () => share.click());
  await act(async () => complete());
  assert.equal(calls, 3);
  assert.equal(status.textContent, "Card shared.");
  const gain = { ...card, figures: { realized_usd: "1000.00", unrealized_usd: "284.00", total_usd: "1284.00" } };
  await act(async () => root.render(<PnlCardSheet card={gain} onClose={() => {}} />));
  assert.ok(decodeURIComponent(decoded.at(-1)!).includes("+$1,284.00"));
  assert.ok(decodeURIComponent(decoded.at(-1)!).includes("@nova"));
  assert.ok(container.querySelector<HTMLAnchorElement>("a[download]")!.href);
  const zero = { ...card, figures: { realized_usd: "0.00", unrealized_usd: "0.00", total_usd: "0.00" } };
  await act(async () => root.render(<PnlCardSheet card={zero} onClose={() => {}} />));
  assert.ok(decodeURIComponent(decoded.at(-1)!).includes("$0.00"));

  const openWindow = Object.getOwnPropertyDescriptor(window, "open")!;
  const fetch = globalThis.fetch;
  t.after(() => { Object.defineProperty(window, "open", openWindow); globalThis.fetch = fetch; });
  const popup = { opener: window, closed: false, location: { href: "about:blank" }, close() { this.closed = true; } };
  const events: string[] = [];
  Object.defineProperty(window, "open", { configurable: true, value: () => { events.push("open"); return popup; } });
  globalThis.fetch = async (path, init) => {
    events.push("upload");
    assert.equal(path, "/api/social/me/pnl/card?pictures=", "no picture Blast stores is on it");
    assert.equal(init?.method, "POST");
    assert.equal(init?.credentials, "same-origin");
    assert.ok(init?.body instanceof File);
    assert.equal(init.body.type, "image/png");
    assert.equal(init.body.name, "blast-pnl-nova-since-launch.png");
    assert.equal(popup.location.href, "about:blank", "the card must be stored before opening the composer");
    return Response.json({ path: `/card/pnl/${"a".repeat(64)}?ref=nova` });
  };
  const shareOnX = [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Share on X")!;
  await act(async () => shareOnX.click());
  assert.deepEqual(events, ["open", "upload"], "open within the click to avoid popup blockers");
  assert.deepEqual(sizes.at(-1), [1200, 675], "X accepts only the wide preview");
  assert.equal(popup.opener, null);
  const intent = new URL(popup.location.href);
  assert.equal(intent.origin + intent.pathname, "https://x.com/intent/post");
  assert.equal(intent.searchParams.get("url"), `${window.location.origin}/card/pnl/${"a".repeat(64)}?ref=nova`);
  assert.match(status.textContent!, /Review your post and press Post/);
  assert.doesNotMatch(status.textContent!, /Card shared/, "opening a composer never claims a post was published");

  globalThis.fetch = async () => Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
  await act(async () => shareOnX.click());
  assert.equal(popup.closed, true);
  assert.match(status.textContent!, /Card link could not be prepared/);
  assert.ok(container.querySelector("a[download]"), "a failed upload preserves the card download");

  const requests: { path: string; headers: Headers }[] = [];
  globalThis.fetch = async (input, init) => {
    const path = String(input);
    if (!path.startsWith("/api/")) return new Response(null, { status: 404 });
    requests.push({ path, headers: new Headers(init?.headers) });
    return noLine();
  };
  await act(async () => root.render(<PnlCardSheet publicOnly avatar="/profile.jpg" card={{ ...gain, callsign: "mira" }} onClose={() => {}} />));
  assert.equal(container.querySelector("a[download]")?.getAttribute("download"), "blast-pnl-mira-since-launch.png");
  assert.doesNotMatch(container.textContent!, /Share|Your PnL/);
  const svg = decodeURIComponent(decoded.at(-1)!);
  assert.deepEqual(sizes.at(-1), [3600, 2025]);
  assert.match(svg, /width="3600" height="2025"/);
  assert.match(svg, /@mira/);
  assert.match(svg, /data:image\/png;base64,aGVsbG8=/);
  assert.doesNotMatch(svg, /@nova/);
  assert.deepEqual(requests.map(({ path }) => path), ["/api/social/profiles/mira/pnl?replay=all"], "a guest card reads that person's replay, never the viewer's");
  assert.equal(requests[0]!.headers.get("authorization"), null);
  const wallet = "0x" + "a".repeat(64);
  await act(async () => root.render(<PnlCardSheet publicOnly card={{ ...gain, callsign: "mira", wallet }} onClose={() => {}} />));
  assert.equal(requests.at(-1)!.path, `/api/social/wallets/${wallet}?replay=all`, "one chosen wallet is read by its address");
});

test("a card published on X names the coin's picture, and not one it left out as covered", async (t) => {
  let shared: string[] = [];
  answer(t, noLine);
  const read = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (path: string | URL | Request, init?: RequestInit) => {
    if (init?.method !== "POST") return String(path).startsWith("https://") ? new Response("picture") : read(path, init);
    shared.push(String(path));
    return Response.json({ path: `/card/pnl/${"a".repeat(64)}?ref=nova` });
  });
  recordExports(t);
  t.mock.method(window, "open", () => ({ closed: false, location: { href: "" }, close() {} }));
  const id = "c".repeat(32);
  const asset = { ...PROFILE_PNL.assets[0]!, icon_url: `https://h4swpwiztxadr5wd.public.blob.vercel-storage.com/create-logos/${id}${"0".repeat(32)}.webp` };
  const { container, root } = mount(t);
  t.after(() => coverPictures(coveredList([], Date.now() + 2)));
  for (const [covered, named] of [[[], id], [[id], ""]] as const) {
    shared = [];
    coverPictures(coveredList(covered, Date.now() + (covered.length ? 1 : 0)));
    await act(async () => root.render(<PnlCardSheet key={named} card={{ ...card, asset }} onClose={() => {}} />));
    await act(async () => buttonNamed(container, "Share on X")!.click());
    assert.deepEqual(shared, [`/api/social/me/pnl/card?pictures=${named}`]);
  }
});
