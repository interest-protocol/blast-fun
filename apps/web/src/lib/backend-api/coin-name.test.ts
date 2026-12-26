import assert from "node:assert/strict";
import test from "node:test";

import { coinKeyForName } from "./coin-name.ts";

const NOGAS = `0x${"eb".repeat(32)}`;

/** A backend where `nogas` is bought: `bought` can change between two visits, as a purchase does. */
function backend(bought: Record<string, string>, status = 200, leftMs = 60_000) {
  const paths: string[] = [];
  return {
    paths,
    read: {
      origin: "https://blast.test",
      headers: async () => new Headers(),
      relay: async (request: Request) => {
        const { pathname } = new URL(request.url);
        paths.push(pathname);
        const name = pathname.split("/").at(-1)!;
        const key = bought[name];
        return Response.json({ offer: null, name: key ? { name, coin_key: key, ends_at_ms: Date.now() + leftMs } : null }, { status });
      },
    },
  };
}

test("a bought name opens its coin, however it is typed, and from the visit after it is bought", async () => {
  const bought: Record<string, string> = {};
  const { paths, read } = backend(bought);
  assert.equal(await coinKeyForName("nogas", read), null, "nobody owns it yet");
  bought.nogas = NOGAS;
  assert.equal(await coinKeyForName("nogas", read), NOGAS);
  assert.equal(await coinKeyForName("NOGAS", read), NOGAS);
  assert.deepEqual(new Set(paths), new Set(["/api/launchpad/coin-names/nogas"]));
});

test("what cannot be a name asks the backend nothing, and a failed read is a missing page", async () => {
  const { paths, read } = backend({ nogas: NOGAS }, 503);
  for (const raw of ["no-gas", "0xabc", "%E0%A4%A", "a".repeat(21)]) assert.equal(await coinKeyForName(raw, read), null, raw);
  assert.deepEqual(paths, []);
  assert.equal(await coinKeyForName("nogas", read), null);
});

test("a name whose year is over opens nothing, also while the backend still shares its last answer", async () => {
  assert.equal(await coinKeyForName("nogas", backend({ nogas: NOGAS }, 200, -1).read), null);
});
