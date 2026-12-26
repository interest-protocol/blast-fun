import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "@blast/core/lib/zod.ts";

test("the browser's zod parses without asking for eval", async (t) => {
  const compile = t.mock.method(globalThis, "Function");
  await import("./zod-without-eval.ts");
  assert.deepEqual(z.object({ price: z.number() }).parse({ price: 1 }), { price: 1 });
  assert.equal(compile.mock.callCount(), 0);
});
