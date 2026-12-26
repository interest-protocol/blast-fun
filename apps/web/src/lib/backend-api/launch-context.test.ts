import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

let body: unknown = null;
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
  if (specifier === "./private-page-read.ts") return { url: "data:text/javascript,export const readPrivateBackendPage = async (path) => globalThis.__launchContextResponse(path)", shortCircuit: true };
  return next(specifier, context);
} });
(globalThis as { __launchContextResponse?: (path: string) => Response }).__launchContextResponse = (path) => {
  assert.equal(path, "/api/social/launch-context?catalog_quotes=1&launch_fee=1");
  return new Response(JSON.stringify(body));
};
const { readLaunchContextFromBackend } = await import("./launch-context.ts");

test("the launch page offers no Cetus tier while Cetus is paused, so drafts fall back to Bluefin", async () => {
  body = { rules: { cetus_tiers: { "0x2::sui::SUI": [[200, 10_000]] }, bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 } }, publish: { available: true, reasons: [] } };
  const context = await readLaunchContextFromBackend();
  assert.deepEqual(context.rules?.cetus_tiers, {});
  assert.deepEqual(context.rules?.bluefin_options, { status: "ready", min_tick: -443_636, max_tick: 443_636 });
  assert.equal(context.publish.available, true);
});

test("a launch context without rules passes through unchanged", async () => {
  body = { rules: null, publish: { available: false, reasons: ["launch_config"] } };
  assert.deepEqual(await readLaunchContextFromBackend(), body);
});
