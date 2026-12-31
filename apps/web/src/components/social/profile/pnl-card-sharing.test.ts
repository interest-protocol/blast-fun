import assert from "node:assert/strict";
import test from "node:test";

import { publishPnlCard } from "./pnl-card-sharing.ts";

test("a published card names each picture on it that Blast stores, once, and nobody else's", async (t) => {
  let path = "";
  t.mock.method(globalThis, "fetch", async (input: string) => { path = input; return Response.json({ path: `/card/pnl/${"a".repeat(64)}` }); });
  const [cat, dog] = ["c", "d"].map((letter) => `https://h4swpwiztxadr5wd.public.blob.vercel-storage.com/create-logos/${letter.repeat(64)}.webp`);
  const file = new File(["png"], "card.png", { type: "image/png" });
  assert.equal((await publishPnlCard(file, [cat, null, dog, `${cat}?v=2`, "https://pictures.example/a.webp?owner=nova", undefined], { getAccessToken: async () => "token" })).status, "ok");
  assert.equal(path, `/api/social/me/pnl/card?pictures=${"c".repeat(32)},${"d".repeat(32)}`);
});
