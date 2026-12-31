import assert from "node:assert/strict";
import test from "node:test";

import { coveredList } from "@blast/core/modules/social/coins/covered-pictures.ts";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinMark } = await import("../../CoinMark.tsx");
const { Tile } = await import("../../kit/Tile.tsx");
const { PostArt } = await import("../home/posts/PostArt.tsx");
const { MetadataIcon } = await import("../../../launchpad/primitives/MetadataIcon.tsx");
const { PAGE_COVERED_ID } = await import("#web/lib/page-coins.ts");
const { CoveredPictureButton } = await import("./CoveredPicture.tsx");

const id = (n: number) => String(n).padStart(12, "0").padEnd(32, "0");
const found = (n: number) => `https://h4swpwiztxadr5wd.public.blob.vercel-storage.com/create-logos/${id(n)}${"f".repeat(32)}.webp`;
/** The root layout's copy of what the check found. */
const written = document.head.appendChild(document.createElement("script"));
written.id = PAGE_COVERED_ID;
written.type = "application/json";
written.textContent = JSON.stringify(coveredList([id(1), "f30097331d60b2724794c82b3b8579b4"], Date.now()));

const surfaces = (src: string) => <div data-blast-ui="">
  <CoinMark coin={{ key: "nova", iconUrl: src }} size={55} /><CoveredPictureButton src={src} />
  <Tile symbol="NOVA" src={src} toneKey="nova" />
  <PostArt symbol="NOVA" toneKey="nova" logo={src} />
  <MetadataIcon src={src} identity="nova" />
</div>;

async function mounted(t: test.TestContext, src: string) {
  const parent = document.body.appendChild(document.createElement("div"));
  const root = createRoot(parent);
  t.after(async () => { await act(async () => root.unmount()); parent.remove(); });
  await act(async () => root.render(surfaces(src)));
  return {
    pictures: () => parent.querySelectorAll("img").length,
    blurred: () => parent.querySelectorAll("img[data-covered]").length,
    button: () => parent.querySelector("button"),
  };
}

test("a covered picture is blurred on every surface until someone asks, and can be covered again", async (t) => {
  const { pictures, blurred, button } = await mounted(t, "https://h4swpwiztxadr5wd.public.blob.vercel-storage.com/create-logos/f30097331d60b2724794c82b3b8579b4b44c55fb0c492b0724154fb54b8c41a5.webp");
  assert.equal(pictures(), 4);
  assert.equal(blurred(), 4);
  const press = button()!;
  assert.equal(press.getAttribute("aria-label"), "Show picture. It may show nudity or gore");
  await act(async () => press.click());
  assert.equal(blurred(), 0);
  assert.equal(button(), press, "the control and its focus stay");
  assert.equal(press.getAttribute("aria-label"), "Blur picture");
  await act(async () => press.click());
  assert.equal(blurred(), 4);
});

test("any other picture shows at once, with no control over it", async (t) => {
  const { pictures, blurred, button } = await mounted(t, "https://pictures.public.blob.vercel-storage.com/create-logos/nova.webp");
  assert.deepEqual([pictures(), blurred(), button()], [4, 0, null]);
});

test("the first drawing knows the page's list, and an open page hears about a new coin within a minute", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const asked: string[] = [];
  let status = 503;
  let answer: unknown = coveredList([id(1), id(2)], Date.now());
  t.mock.method(globalThis, "fetch", async (input: string) => { asked.push(input); return Response.json(answer, { status }); });
  const known = await mounted(t, found(1));
  assert.equal(known.blurred(), 4);
  const later = await mounted(t, found(2));
  assert.equal(later.blurred(), 0);
  const minute = () => act(async () => { t.mock.timers.tick(60_000); await new Promise((resolve) => setImmediate(resolve)); });
  await minute();
  assert.deepEqual([known.blurred(), later.blurred()], [4, 0], "a failed read keeps the list the page has");
  status = 200;
  await minute();
  assert.deepEqual([known.blurred(), later.blurred()], [4, 4]);
  assert.deepEqual(asked, ["/api/social/coins/covered", "/api/social/coins/covered"], "one read a minute for the whole page");
  for (answer of [{}, null, [], { pictures: [id(2)] }, { pictures: id(2) }, { pictures: found(1) }]) {
    await minute();
    assert.deepEqual([known.blurred(), later.blurred()], [4, 4], `an answer that is not a list uncovers nothing: ${JSON.stringify(answer)}`);
  }
  // An image people share leaves a covered picture out, so nothing is even fetched for it.
  let loaded = 0;
  Object.assign(globalThis, { Image: class { constructor() { loaded += 1; } } });
  const { prepareCoinIcon } = await import("../../social-card-icon.ts");
  await prepareCoinIcon(found(1));
  assert.equal(loaded, 0);
  await prepareCoinIcon(found(3));
  assert.equal(loaded, 1);
  answer = coveredList([], Date.now());
  await minute();
  assert.deepEqual([known.blurred(), later.blurred()], [0, 0], "a person's correction arrives");
});
