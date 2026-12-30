import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinHeadline, CoinScrollHeader } = await import("./CoinScrollHeader.tsx");
const { CoinTradePlacement } = await import("./CoinTerminal.tsx");

type Seen = Readonly<{ isIntersecting: boolean; boundingClientRect: { top: number } }>;
let see: (seen: readonly Seen[]) => void = () => {};
Object.assign(globalThis, { IntersectionObserver: class {
  constructor(callback: typeof see, options?: { rootMargin?: string }) { if (!options) see = callback; }
  observe() {}
  unobserve() {}
  disconnect() {}
} });

function mount() {
  const container = document.body.appendChild(document.createElement("div"));
  return { container, root: createRoot(container) };
}

const header = (phone: boolean) => <div data-coin-page="">
  <CoinScrollHeader coin={{ key: "lofi", iconUrl: null, symbol: "$LOFI" }} phone={phone}>{(back) => <>{back}<CoinHeadline><b>$4.65M</b></CoinHeadline></>}</CoinScrollHeader>
</div>;

test("a phone's small header comes once the coin's own row is gone, or while the table is open, and is out of reach until then", async () => {
  const { container, root } = mount();
  await act(async () => root.render(header(true)));
  const page = container.querySelector<HTMLElement>("[data-coin-page]")!;
  const bar = page.querySelector<HTMLElement>("[data-coin-bar]")!;
  const shown = () => [bar.dataset.coinBar, bar.hasAttribute("inert")];
  assert.match(bar.textContent!, /\$LOFI\$4\.65M$/, "the coin once, then the header's own figure");
  assert.deepEqual(shown(), ["", true]);
  await act(async () => see([{ isIntersecting: false, boundingClientRect: { top: -50 } }]));
  assert.deepEqual(shown(), ["shown", false]);
  await act(async () => see([{ isIntersecting: true, boundingClientRect: { top: 0 } }]));
  assert.deepEqual(shown(), ["", true]);
  await act(async () => { page.dataset.coinTable = "open"; });
  assert.deepEqual(shown(), ["shown", false]);
  await act(async () => { delete page.dataset.coinTable; });
  assert.deepEqual(shown(), ["", true]);
  await act(async () => root.unmount());
});

test("the arrow says where it goes, and goes Home when the visitor came from nowhere", async () => {
  const { container, root } = mount();
  await act(async () => root.render(header(false)));
  const arrow = container.querySelector<HTMLAnchorElement>("[data-coin-back] a")!;
  assert.deepEqual([arrow.getAttribute("href"), arrow.getAttribute("aria-label"), arrow.textContent], ["/", "Back to Home", ""]);
  assert.equal(container.querySelector("[data-coin-bar]"), null, "a wider screen keeps its own bars");
  await act(async () => root.unmount());
});

test("on a phone Buy and Sell open sign-in for a guest, and the ticket where none can open", async (t) => {
  t.mock.method(window, "matchMedia", (media: string) => ({ media, matches: media.includes("max-width: 760px"), addEventListener() {}, removeEventListener() {} }));
  const { container, root } = mount();
  let asked = 0;
  let opens = true;
  const Ticket = ({ open }: { open: boolean }) => <output>{open ? "ticket" : "closed"}</output>;
  await act(async () => root.render(<CoinTradePlacement execution="Trade" symbol="LOFI" sheet={Ticket} onSignIn={() => { asked++; return opens; }} />));
  const press = async (side: string) => act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === side)!.click());
  await press("Buy");
  await press("Sell");
  assert.deepEqual([asked, container.querySelector("output")!.textContent], [2, "closed"]);
  opens = false;
  await press("Buy");
  assert.equal(container.querySelector("output")!.textContent, "ticket");
  await act(async () => root.unmount());
});

test("a phone's coin page leaves out the top bar and the recent coins, never the bottom bar", () => {
  const shell = readFileSync(new URL("../../AppShell.module.css", import.meta.url), "utf8");
  const hidden = [...shell.matchAll(/data-coin-page=""[^{]*\[data-shell-(\w+)\]\) \{ display: none; \}/g)].map(([, part]) => part);
  assert.deepEqual(hidden, ["topbar", "strip"]);
});
