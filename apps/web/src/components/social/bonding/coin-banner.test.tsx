import assert from "node:assert/strict";
import test from "node:test";

import { createTestQueryClient, settleQueries } from "#web/lib/query/test-client.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { CoinBanner } = await import("./CoinBanner.tsx");
const { uploadCoinBanner } = await import("./coin-banner.ts");

const launchId = `0x${"3".repeat(64)}`;
const picture = (type = "image/png", bytes = 10) => new File([new Uint8Array(bytes)], "banner", { type });
const bitmap = (width: number, height: number) => ({ width, height, close() {} }) as ImageBitmap;

/** A browser that decodes any file to this size and can write WebP. */
function decodes(t: test.TestContext, width: number, height: number) {
  const drawn: number[][] = [];
  const before = globalThis.createImageBitmap;
  globalThis.createImageBitmap = async () => bitmap(width, height);
  t.after(() => { globalThis.createImageBitmap = before; });
  Object.assign(globalThis, { Image: document.defaultView!.Image });
  const canvas = document.defaultView!.HTMLCanvasElement.prototype;
  t.mock.method(canvas, "getContext", (() => ({ drawImage: (_: unknown, ...at: number[]) => drawn.push(at) })) as never);
  t.mock.method(canvas, "toBlob", ((done: BlobCallback, type: string) => done(new Blob(["small"], { type }))) as never);
  return drawn;
}

test("a banner is cut from the middle at its own shape before it is sent; what can't be one never leaves the browser", async (t) => {
  const sent: { path: string; file: File }[] = [];
  const options = {
    getAccessToken: async () => "token",
    fetch: (async (path: string, init: RequestInit) => {
      sent.push({ path, file: (init.body as FormData).get("cover") as File });
      return Response.json({ launch_id: launchId, cover: null });
    }) as typeof globalThis.fetch,
  };
  const call = { launchId, options };
  const drawn = decodes(t, 4000, 3000);
  assert.deepEqual(await uploadCoinBanner(call, picture("image/jpeg")), { stored: null });
  assert.deepEqual(drawn, [[0, (3000 - 4000 / 3) / 2, 4000, 4000 / 3, 0, 0, 1536, 512]]);
  assert.deepEqual(sent.map(({ path, file }) => [path, file.type, file.size]), [[`/api/social/me/creator-banner?launch_id=${launchId}`, "image/webp", 5]]);

  assert.deepEqual(await uploadCoinBanner(call, picture("image/gif")), { error: "Use a PNG, JPG or WebP image." });
  assert.deepEqual(await uploadCoinBanner(call, picture("image/png", 10_000_001)), { error: "Use an image under 10 MB." });
  globalThis.createImageBitmap = async () => bitmap(300, 300);
  assert.deepEqual(await uploadCoinBanner(call, picture()), { error: "Use a larger image, at least 384 × 128 px." });
  assert.equal(sent.length, 1);
});

test("the creator replaces and removes the live banner; a server that can't change one shows no box", async (t) => {
  decodes(t, 1536, 512);
  const cover = (name: string) => ({ url: `https://blob.example/${name}.webp`, width: 1536, height: 512, source: { width: 1536, height: 512 } });
  let answer: { cover?: ReturnType<typeof cover> | null } = {};
  const unmounts: (() => void)[] = [];
  const clients: ReturnType<typeof createTestQueryClient>[] = [];
  let changed: () => Response | Promise<Response> = () => Response.json({ launch_id: launchId, cover: cover("new") });
  let slow: Promise<void> | null = null;
  const links = () => Response.json({ launch_id: launchId, site: "", x_handle: "", telegram: "", docs_url: "", audit_url: "", ...answer });
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const path = new URL(input, "http://localhost").pathname;
    if (path.endsWith("/creator-caps")) return Response.json({ launch_id: launchId, claimant: launchId });
    if (path.endsWith("/creator-links") && slow) {
      const before = links();
      await slow;
      return before;
    }
    if (path.endsWith("/creator-links")) return links();
    return init.method === "DELETE" ? Response.json({ launch_id: launchId, cover: null }) : changed();
  });
  let refreshed = 0;
  const router = { bfcacheId: "test", push() {}, replace() {}, back() {}, forward() {}, prefetch() {}, hmrRefresh() {}, refresh() { refreshed += 1; } };

  async function mount() {
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const client = createTestQueryClient();
    clients.push(client);
    unmounts.push(() => root.unmount());
    t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
    await act(async () => root.render(<AppRouterContext.Provider value={router}><QueryProvider client={client}>
      <SocialViewerProvider signedIn sessionIdentity="creator" getAccessToken={async () => "creator"}>
        <CoinBanner gate={{ launchId, visible: true, recipientPending: true, capId: null }} />
      </SocialViewerProvider></QueryProvider></AppRouterContext.Provider>));
    await act(async () => settleQueries(client));
    return container;
  }

  assert.equal((await mount()).innerHTML, "");

  answer = { cover: cover("old") };
  const box = await mount();
  const shown = () => box.querySelector("img")?.getAttribute("src") ?? null;
  const pick = () => act(async () => {
    const input = box.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { configurable: true, value: [picture()] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  assert.equal(shown(), cover("old").url);
  await pick();
  await waitFor(() => shown() === cover("new").url, "the stored banner");
  assert.equal(refreshed, 1, "the page rereads its banner");

  answer = { cover: cover("new") };
  let reread = () => {};
  slow = new Promise<void>((resolve) => { reread = resolve; });
  changed = () => Response.json({ error: { code: "rate_limited" } }, { status: 429 });
  await pick();
  await waitFor(() => /Too many changes/.test(box.textContent ?? ""), "the refusal");
  assert.equal(shown(), cover("new").url, "a refused picture leaves the banner as it was");

  await act(async () => box.querySelector<HTMLButtonElement>('button[aria-label="Remove banner"]')!.click());
  await waitFor(() => box.querySelector('button[aria-label="Upload banner"]'), "the empty box");
  assert.doesNotMatch(box.textContent ?? "", /Too many changes/);
  assert.equal(refreshed, 2);
  await act(async () => { reread(); await settleQueries(clients.at(-1)!); });
  assert.equal(shown(), null, "a reread from before the removal does not bring the banner back");

  let answered: (answer: Response) => void = () => {};
  const late = new Promise<Response>((resolve) => { answered = resolve; });
  changed = () => late;
  await pick();
  await act(async () => unmounts.at(-1)!());
  await act(async () => answered(Response.json({ launch_id: launchId, cover: cover("late") })));
  await waitFor(() => refreshed === 3, "an upload that goes on after its window closes");
});
