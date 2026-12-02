import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";

import { isAnonymousPageRequest } from "#web/lib/web-security/page-cache.ts";

import {
  SEED_HOLD_MAX_MS,
  SEED_STALE_ATTRIBUTE,
  SEED_STALE_BOOT_SCRIPT,
  SEED_STALE_MS,
  setSharedCopy,
  sharedCopyBuiltAt,
  STRICT_COOKIE,
  strictReload,
} from "./shared-copy.ts";

/** Runs the boot script as the parser would, with a copy built `age` ms ago. */
function bootRoot(age: number | null, timers: { fn: () => void; ms: number }[] = []) {
  const attributes = new Map<string, string>();
  const now = 1_800_000_000_000;
  runInNewContext(SEED_STALE_BOOT_SCRIPT, {
    Date: { now: () => now },
    Number,
    setTimeout: (fn: () => void, ms: number) => timers.push({ fn, ms }),
    document: {
      documentElement: {
        setAttribute: (name: string, value: string) => attributes.set(name, value),
        removeAttribute: (name: string) => attributes.delete(name),
      },
      currentScript: { getAttribute: (name: string) => (name === "data-built" && age !== null ? String(now - age) : null) },
    },
  });
  return attributes;
}

test("an old copy holds its seeded numbers before first paint; a fresh one paints them", () => {
  assert.equal(bootRoot(SEED_STALE_MS + 1).has(SEED_STALE_ATTRIBUTE), true, "over a minute old");
  assert.equal(bootRoot(60 * 60 * 1000).has(SEED_STALE_ATTRIBUTE), true, "an hour old");
  assert.equal(bootRoot(30_000).has(SEED_STALE_ATTRIBUTE), false, "30 s old");
  assert.equal(bootRoot(null).has(SEED_STALE_ATTRIBUTE), false, "no build time");
});

test("the boot script ends its own hold, so a bundle that never loads leaves no number hidden", () => {
  const timers: { fn: () => void; ms: number }[] = [];
  const root = bootRoot(SEED_STALE_MS + 1, timers);
  assert.deepEqual(timers.map((timer) => timer.ms), [SEED_HOLD_MAX_MS]);
  timers[0]!.fn();
  assert.equal(root.has(SEED_STALE_ATTRIBUTE), false);
});

test("the shared-copy mark turns soft refreshes off only while it is mounted", () => {
  setSharedCopy(1000);
  assert.equal(sharedCopyBuiltAt(), 1000);
  setSharedCopy(null);
  assert.equal(sharedCopyBuiltAt(), null);
});

test("a kind flip sets a session strict cookie and replaces the same address", () => {
  const replaced: string[] = [];
  const writes: string[] = [];
  const jar = { get cookie() { return writes.length ? `${STRICT_COOKIE}=1` : ""; }, set cookie(line: string) { writes.push(line); } };
  assert.equal(strictReload({ href: "https://blast.fun/coin/0xabc", replace: (url: string | URL) => replaced.push(String(url)) }, jar), true);
  assert.deepEqual(writes, [`${STRICT_COOKIE}=1; Path=/; SameSite=Lax; Secure`]);
  assert.doesNotMatch(writes[0]!, /Max-Age|Expires/, "a session cookie: it lasts until the browser closes");
  assert.deepEqual(replaced, ["https://blast.fun/coin/0xabc"]);
  const headers = new Headers({ cookie: `${STRICT_COOKIE}=1`, "sec-fetch-dest": "document" });
  assert.equal(isAnonymousPageRequest({ method: "GET", search: "", headers }), false, "the reload gets the strict page");
});

test("a browser that refuses the cookie keeps the copy instead of reloading forever", () => {
  const refused = { get cookie() { return ""; }, set cookie(_line: string) {} };
  let reloads = 0;
  assert.equal(strictReload({ href: "https://blast.fun/coin/0xabc", replace: () => reloads++ }, refused), false);
  assert.equal(reloads, 0);
});
