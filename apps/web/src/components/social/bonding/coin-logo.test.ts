import assert from "node:assert/strict";
import test from "node:test";

import { uploadCoinLogo } from "./coin-logo.ts";

const stored = "https://blob.example/create-logos/a.webp";
const picked = (type: string, bytes: number) => new File([new Uint8Array(bytes)], "logo", { type });

function server(answer: () => Response) {
  const sent: { path: string; type: string | undefined; size: number }[] = [];
  const fetch = (async (path: string, init: RequestInit) => {
    sent.push({ path, type: (init.headers as Record<string, string>)["content-type"], size: (init.body as Blob).size });
    return answer();
  }) as typeof globalThis.fetch;
  return { sent, options: { fetch, getAccessToken: async () => "token" } };
}

test("a GIF is sent as picked, so it keeps moving, and its stored address comes back", async () => {
  const { sent, options } = server(() => Response.json({ logo_url: stored }));
  assert.deepEqual(await uploadCoinLogo(options, picked("image/gif", 2_000_000)), { url: stored });
  assert.deepEqual(sent, [{ path: "/api/social/me/coin-logo", type: "image/gif", size: 2_000_000 }]);
});

test("a file that can't be a logo is refused before anything is sent", async () => {
  const { sent, options } = server(() => Response.json({ logo_url: stored }));
  assert.deepEqual(await uploadCoinLogo(options, picked("image/svg+xml", 10)), { error: "Use a PNG, JPG, WebP or GIF image." });
  assert.deepEqual(await uploadCoinLogo(options, picked("image/png", 10_000_001)), { error: "Use an image under 10 MB." });
  assert.deepEqual(await uploadCoinLogo(options, picked("image/gif", 3_000_000)), { error: "Use a GIF or WebP under 2 MB." });
  assert.deepEqual(sent, []);
});

test("a refused or missing upload route says what to do next", async () => {
  const refused = (code: string, status: number) => server(() => Response.json({ error: { code, message: "" } }, { status })).options;
  assert.match(JSON.stringify(await uploadCoinLogo(refused("invalid_logo", 422), picked("image/webp", 10))), /Try a PNG or JPG/);
  assert.match(JSON.stringify(await uploadCoinLogo(refused("not_found", 404), picked("image/webp", 10))), /use a link/);
});
