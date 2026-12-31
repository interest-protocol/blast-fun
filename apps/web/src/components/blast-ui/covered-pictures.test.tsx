import assert from "node:assert/strict";
import test from "node:test";

import { coveredList } from "@blast/core/modules/social/coins/covered-pictures.ts";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinMark } = await import("./CoinMark.tsx");
const { useCardLogo } = await import("./card-coin.tsx");

const id = (n: number) => String(n).padStart(32, "0");
const stored = (n: number) => `https://h4swpwiztxadr5wd.public.blob.vercel-storage.com/create-logos/${id(n)}${"f".repeat(32)}.webp`;

test("a page that came without a list blurs what Blast stores until one arrives, and an open share card follows it", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.now() });
  Object.assign(globalThis, { Image: class { naturalWidth = 8; naturalHeight = 8; async decode() {} } });
  t.mock.method(window.HTMLCanvasElement.prototype, "getContext", () => ({ drawImage() {} }));
  t.mock.method(window.HTMLCanvasElement.prototype, "toDataURL", () => "data:image/png;base64,AAAA");
  let answer: unknown;
  t.mock.method(globalThis, "fetch", async () => Response.json(answer ?? {}, { status: answer ? 200 : 503 }));
  // Opened in a background tab: the first list is worth reading there too.
  t.mock.getter(document, "hidden", () => true);
  const parent = document.body.appendChild(document.createElement("div"));
  const root = createRoot(parent);
  t.after(async () => { await act(async () => root.unmount()); parent.remove(); });
  const card: ReturnType<typeof useCardLogo>[] = [];
  function Page() {
    card.push(useCardLogo("0x1::nova::NOVA", stored(1)));
    return <>{[stored(1), "https://pictures.example/a.webp"].map((iconUrl) => <CoinMark key={iconUrl} coin={{ key: iconUrl, iconUrl }} size={55} />)}</>;
  }
  const settle = () => act(async () => { for (let n = 0; n < 5; n += 1) await new Promise((resolve) => setImmediate(resolve)); });
  const minute = async () => { await act(async () => t.mock.timers.tick(60_000)); await settle(); };
  const blurred = () => [...parent.querySelectorAll("img")].map((img) => img.hasAttribute("data-covered"));

  await act(async () => root.render(<Page />));
  await settle();
  assert.deepEqual(blurred(), [true, false], "another site's picture is not ours to check");
  assert.deepEqual([card.at(-1)!.png, card.at(-1)!.pending], [undefined, false], "and the card is drawn without it");

  answer = coveredList([], Date.now());
  await minute();
  assert.deepEqual(blurred(), [false, false]);
  assert.ok(card.at(-1)!.png, "the open card takes the picture in");

  t.mock.getter(document, "hidden", () => false);
  answer = coveredList([id(1)], Date.now());
  await minute();
  assert.deepEqual(blurred(), [true, false]);
  assert.deepEqual([card.at(-1)!.png, card.at(-1)!.pending], [undefined, false], "and lets it go when it is covered, so the file is made again");

  answer = coveredList([], Date.now());
  await minute();
  assert.deepEqual(blurred(), [false, false]);
  answer = undefined;
  // The last list was a minute old when it came.
  for (let n = 0; n < 8; n += 1) await minute();
  assert.deepEqual(blurred(), [false, false], "an outage of minutes blurs nothing");
  await minute();
  assert.deepEqual(blurred(), [true, false], "a longer one does");
  answer = coveredList([], Date.now());
  // A tab that rested asks the moment someone is back, not at the next minute.
  await act(async () => { t.mock.timers.setTime(Date.now() + 60_000); document.dispatchEvent(new window.Event("visibilitychange")); });
  await settle();
  assert.deepEqual(blurred(), [false, false]);
});
