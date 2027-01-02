import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { COIN_PICTURES_BOOT_SCRIPT, settledImage } from "./coin-images.ts";

test("an artwork download failure cannot change another root's initial hydration markup", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot, hydrateRoot } = await import("react-dom/client");
  const { renderToString } = await import("react-dom/server");
  const { useCoinImages } = await import("./coin-images.ts");
  const url = "/missing-fixture-coin.png";
  function ArtworkState() {
    const { failed, fail } = useCoinImages();
    return <button onClick={() => fail(url)}>{failed(url) ? "missing" : "artwork"}</button>;
  }

  const first = document.body.appendChild(document.createElement("div"));
  const second = document.body.appendChild(document.createElement("div"));
  second.innerHTML = renderToString(<ArtworkState />);
  const owner = createRoot(first);
  await act(async () => owner.render(<ArtworkState />));
  await act(async () => first.querySelector("button")!.click());
  assert.equal(first.textContent, "missing");

  const errors: unknown[] = [];
  const hydrated = hydrateRoot(second, <ArtworkState />, { onRecoverableError: (error) => errors.push(error) });
  t.after(async () => {
    await act(async () => { hydrated.unmount(); owner.unmount(); });
    first.remove();
    second.remove();
  });
  await act(async () => {});
  assert.deepEqual(errors, []);
  assert.equal(second.textContent, "missing");
});

/**
 * The failure that `onError` never reports.
 *
 * `onError` only fires for a load that happens while the handler is on the element. An image out of
 * the HTTP cache, or one already in server-rendered markup, can be finished before React arrives —
 * and the broken-image icon then sits there at the picture's full size, because nothing ever told
 * the component to fall back. On a grid card that was a 156px broken square where a coin should be.
 */
test("an image that failed before React arrived is still reported, and one that loaded is marked ready", () => {
  installTestDom();
  const failed: string[] = [];
  const image = (complete: boolean, naturalWidth: number) =>
    ({ complete, naturalWidth, dataset: {} as Record<string, string> }) as unknown as HTMLImageElement;

  const broken = image(true, 0);
  settledImage(broken, "/gone.png", (url) => failed.push(url));
  assert.deepEqual(failed, ["/gone.png"], "a finished image with no pixels has failed");
  assert.equal(broken.dataset.ready, undefined);

  const loaded = image(true, 64);
  settledImage(loaded, "/there.png", (url) => failed.push(url));
  assert.deepEqual(failed, ["/gone.png"], "a decoded image is not a failure");
  assert.equal(loaded.dataset.ready, "", "and it is marked ready, which is what fades it in");

  // Still loading, and no element at all: both are for `onError` to report later, not for this.
  settledImage(image(false, 0), "/slow.png", (url) => failed.push(url));
  settledImage(null, "/none.png", (url) => failed.push(url));
  assert.deepEqual(failed, ["/gone.png"]);
});

test("before the page's code runs, a picture shows once it has pixels; a brand tile and a broken one wait", () => {
  const { window } = new JSDOM("", { runScripts: "outside-only" });
  const { document } = window;
  window.eval(COIN_PICTURES_BOOT_SCRIPT);
  const arrive = (attributes: Record<string, string>, naturalWidth: number) => {
    const image = document.body.appendChild(document.createElement("img"));
    for (const [name, value] of Object.entries(attributes)) image.setAttribute(name, value);
    Object.defineProperty(image, "naturalWidth", { value: naturalWidth });
    image.dispatchEvent(new window.Event("load"));
    image.remove();
    return image.hasAttribute("data-ready");
  };
  assert.equal(arrive({ "data-coin-img": "" }, 64), true);
  assert.equal(arrive({ "data-coin-img": "" }, 0), false);
  assert.equal(arrive({ "data-coin-img": "", "data-coin-brand": "glyph" }, 64), false);
  assert.equal(arrive({}, 64), false, "any other picture is left alone");
});
