import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import type { ToDo } from "../signals/signals-model.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { ClaimsView } = await import("#web/app/(app)/(social)/claims/ClaimsView.tsx");
type Props = Parameters<typeof ClaimsView>[0];

const router = { bfcacheId: "test", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch: async () => {} };
const row = (symbol: string, rest: Partial<ToDo> = {}): ToDo => ({
  key: symbol, isNew: false, mark: { key: symbol, coinType: null, symbol, icon: null }, name: "Creator fees", detail: `2 SUI`, usd: 12.5, href: "/coin", act: { kind: "open" }, ...rest,
});
const PAGE: Props["page"] = { rows: [], rights: [], elsewhere: [], pending: false, failed: false, retry() {}, more: null, loadingMore: false };
let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; });
async function render(page: Partial<Props["page"]> = {}, rest: Partial<Props> = {}) {
  await close?.();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  close = async () => { await act(async () => root.unmount()); container.remove(); };
  await act(async () => root.render(<AppRouterContext value={router}>
    <ClaimsView act={({ mark }) => <button>{`Claim ${mark.symbol}`}</button>} hidden={false} mode="ready" page={{ ...PAGE, ...page }} {...rest} />
  </AppRouterContext>));
  return container;
}
const lists = (container: HTMLElement) => [...container.querySelectorAll('section[aria-label]')].map(list => list.getAttribute("aria-label"));
const total = (container: HTMLElement) => container.querySelector('[aria-live="polite"]')?.textContent ?? null;

test("a visitor and an unfinished account each get their next step inside the message", async () => {
  const step = (container: HTMLElement) => container.querySelector("[data-empty-state] a")?.textContent;
  assert.equal(step(await render({}, { mode: "visitor" })), "Sign in");
  assert.equal(step(await render({}, { mode: "no-account" })), "Continue setup");
});

test("the dollars that wait lead; creator rights and other wallets are never in that sum, and no empty group shows", async () => {
  const rights = row("NEW", { name: "Creator rights", detail: "Earn its fees, edit its details", usd: null });
  const container = await render({ rows: [row("WAF"), row("PIX", { usd: 7.5 }), rights], rights: [rights], elsewhere: [row("FAR", { usd: 900 })] });
  assert.equal(total(container), "$20.00 to claim");
  assert.deepEqual(lists(container), ["Claims", "Creator rights", "In your other wallets"]);
  assert.deepEqual([...container.querySelectorAll("button")].map(({ textContent }) => textContent).filter(text => text?.startsWith("Claim")), ["Claim WAF", "Claim PIX", "Claim NEW"]);
  assert.deepEqual(lists(await render({ rows: [row("WAF")] })), ["Claims"]);
});

test("claims without a price are counted, never summed to a zero", async () => {
  const container = await render({ rows: [row("ONE", { usd: null, floor: true, detail: "40K ONE" })] });
  assert.equal(total(container), "1 to claim");
  assert.match(container.textContent!, /Creator fees · 40K ONE/);
});

test("nothing is said only after every read answered; a failed one offers another try", async () => {
  assert.match((await render()).textContent!, /Nothing to claim right now/);
  let tries = 0;
  const failed = await render({ failed: true, retry: () => { tries += 1; } });
  assert.doesNotMatch(failed.textContent!, /Nothing to claim/);
  await act(async () => failed.querySelector("button")!.click());
  assert.equal(tries, 1);
  const some = await render({ failed: true, rows: [row("WAF")] });
  assert.equal(total(some), "$12.50 to claim so far");
  assert.match(some.textContent!, /Some claims couldn’t load/);
  const pending = await render({ pending: true, rows: [row("WAF")] });
  assert.doesNotMatch(pending.textContent!, /Nothing|WAF/);
});

test("the eye hides every amount", async () => {
  const container = await render({ rows: [row("WAF")], elsewhere: [row("FAR")] }, { hidden: true });
  assert.doesNotMatch(container.textContent!, /12\.5|2 SUI/);
});
