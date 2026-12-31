import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { useRef, useState, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinHeadline, CoinScrollHeader } = await import("./CoinScrollHeader.tsx");
const { CoinTradePlacement } = await import("./CoinTerminal.tsx");
const { useTradeSideRequest } = await import("./coin-trade-visibility.ts");
const { CoinHeaderRow } = await import("./CoinMetadataRow.tsx");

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

const header = (phone: boolean, delayed = false) => <div data-coin-page="">
  <CoinScrollHeader coin={{ key: "lofi", iconUrl: null, symbol: "$LOFI" }} phone={phone}>{(back) => <>{back}<CoinHeadline delayed={delayed}><b>$4.65M</b></CoinHeadline></>}</CoinScrollHeader>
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

test("the small header says that prices are delayed, as the full one that scrolled away does", async () => {
  const { container, root } = mount();
  await act(async () => root.render(header(true, true)));
  assert.equal(container.querySelector("[data-coin-bar] [role=img]")?.getAttribute("aria-label"), "Prices delayed");
  await act(async () => root.render(header(true)));
  assert.equal(container.querySelector("[data-coin-bar] [role=img]"), null);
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

test("on a phone Buy and Sell open the ticket on the side that was pressed, for a guest too", async (t) => {
  t.mock.method(window, "matchMedia", (media: string) => ({ media, matches: media.includes("max-width: 760px"), addEventListener() {}, removeEventListener() {} }));
  const { container, root } = mount();
  const Ticket = ({ open, children }: { open: boolean; children: ReactNode }) => <>{open && <output>ticket</output>}{children}</>;
  const Form = () => {
    const [side, setSide] = useState("none");
    useTradeSideRequest(setSide, useRef(null));
    return <i>{side}</i>;
  };
  await act(async () => root.render(<CoinTradePlacement execution={<Form />} symbol="LOFI" sheet={Ticket} />));
  const press = async (side: string) => act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === side)!.click());
  for (const [label, side] of [["Sell", "sell"], ["Buy", "buy"]] as const) {
    await press(label);
    assert.ok(container.querySelector("output"), "the ticket is open");
    assert.equal(container.querySelector("i")!.textContent, side);
  }
  await act(async () => root.unmount());
});

test("a phone's header keeps its service warning, and no copy of it draws a move that is only held space", () => {
  const css = readFileSync(new URL("./bonding-coin.module.css", import.meta.url), "utf8");
  assert.match(css, /^\.priceChange\[data-held\] \{ visibility: hidden; \}$/m, "held wherever it is drawn, so in the small header too");
  assert.match(css, /\.terminalHeader > :is\(\.headerMetadata, \.headerPromote\) \{ display: none; \}/);
  const row = renderToStaticMarkup(<CoinHeaderRow narrow meta={{ addresses: null, chips: null, status: <em>late</em>, actions: <b>share</b>, promote: <u>promote</u> }} />);
  assert.match(row, /<em>late<\/em><\/div><div[^>]*data-coin-actions=""><b>share/);
  assert.doesNotMatch(row, /promote/i);
});

test("a phone's coin page leaves out the top bar and the recent coins, never the bottom bar", () => {
  const shell = readFileSync(new URL("../../AppShell.module.css", import.meta.url), "utf8");
  const hidden = [...shell.matchAll(/data-coin-page=""[^{]*\[data-shell-(\w+)\]\) \{ display: none; \}/g)].map(([, part]) => part);
  assert.deepEqual(hidden, ["topbar", "strip"]);
});
