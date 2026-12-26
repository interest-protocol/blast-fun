import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
const hooks = registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === "next/navigation") return { url: 'data:text/javascript,export function redirect(path){throw new Error(`redirect:${path}`)};export function notFound(){throw new Error("not-found")};export function usePathname(){return "/presale"};export function useRouter(){return {}}', shortCircuit: true };
  return nextResolve(specifier, context);
} });
const { default: NewAllowlistPage } = await import("./(tools)/allowlists/new/page");
const { default: PresaleReceiptPage } = await import("./(tools)/[presaleId]/receipt/[wallet]/page");
hooks.deregister();
test("legacy allowlist creation opens the supported Create workflow", () => {
  assert.throws(NewAllowlistPage, /redirect:\/create/);
});
test("an old receipt link opens its presale", async () => {
  const id = `0x${"1".repeat(64)}`;
  await assert.rejects(PresaleReceiptPage({ params: Promise.resolve({ presaleId: id, wallet: "unused" }) }), new RegExp(`redirect:/presale/${id}`));
  await assert.rejects(PresaleReceiptPage({ params: Promise.resolve({ presaleId: "invalid", wallet: "unused" }) }), /not-found/);
});
