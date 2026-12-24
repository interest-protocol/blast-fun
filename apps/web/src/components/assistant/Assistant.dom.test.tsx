import assert from "node:assert/strict";
import test from "node:test";

import type { ChatEvent, ChatRequest } from "@blast/core/modules/assistant/contract.ts";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";

import { ANSWERS, JOEY } from "../../../test/fixtures/assistant/answers.ts";
import { installTestDom, testEvent, waitFor } from "../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ShellActionsProvider, useShellAction } = await import("#web/components/blast-ui/shell-actions.tsx");
const { Assistant } = await import("./Assistant.tsx");

/** The agent's side of one question: what it was asked, and a hand to answer with. */
type Line = Readonly<{ request: ChatRequest; send: (event: ChatEvent) => void; cut: () => void; signal: AbortSignal }>;
const lines: Line[] = [];
const opened: string[] = [];
const pages: string[] = [];
const router = { push: (page: string) => { pages.push(page); }, replace: () => {}, prefetch: () => {}, refresh: () => {}, back: () => {}, forward: () => {} };
const coin = { coin_type: JOEY.id, symbol: "JOEY", name: "Joey", decimals: 9, icon_url: null, usd_price: null, presale_id: null };

globalThis.fetch = (async (url: string, init?: RequestInit) => {
  if (!String(url).startsWith("/api/agent/")) return Response.json({ coins: [coin], next_cursor: null });
  let hand!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (controller) => { hand = controller; } });
  lines.push({
    request: JSON.parse(String(init?.body)), signal: init!.signal!, cut: () => hand.close(),
    send: (event) => hand.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`)),
  });
  return new Response(body);
}) as typeof fetch;

function TradeForm() {
  useShellAction("openTrade", (argument) => { opened.push(argument ?? ""); });
  return null;
}

async function open() {
  lines.length = 0;
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host);
  test.after(async () => { await act(async () => root.unmount()); host.remove(); });
  await act(async () => root.render(<AppRouterContext value={router}><PathnameContext value={`/coin/${encodeURIComponent(JOEY.id)}`}>
    <ShellActionsProvider><TradeForm /><Assistant /></ShellActionsProvider>
  </PathnameContext></AppRouterContext>));
  const button = (name: string) => [...host.querySelectorAll("button")].find(({ textContent }) => textContent === name);
  const press = async (name: string) => act(async () => { button(name)!.click(); });
  await press("Ask Blast");
  return { host, button, press };
}

test("a question goes out with the coin on screen, and its answer replaces the thinking line", async () => {
  const { host, button, press } = await open();
  assert.equal(lines.length, 0, "an open chat asks nothing by itself");
  await press("Is this coin safe?");
  const line = await waitFor(() => lines[0], "the question");
  assert.equal(dom.document.activeElement?.tagName, "TEXTAREA", "the pressed question is gone, so the field has the focus");
  assert.deepEqual(line.request.context, { page: "coin", coin: JOEY });
  assert.match(host.textContent!, /Thinking…/);
  await act(async () => line.send({ kind: "doing", doing: ANSWERS.coin.doing }));
  await waitFor(() => host.textContent!.includes("Checking JOEY…"), "what it checks");

  await act(async () => { line.send({ kind: "answer", parts: [...ANSWERS.trade.parts] }); line.send({ kind: "done", at: 1, usedUsd: null, spoken: false }); });
  await waitFor(() => button("Buy JOEY for 5 SUI")?.classList.contains("pri"), "the written answer");
  await waitFor(() => !host.querySelector("[role=status]"), "the line to go");
  await press("Buy JOEY for 5 SUI");
  await waitFor(() => opened.length, "the trade form");
  assert.deepEqual(JSON.parse(opened[0]!), { side: "buy", coin, amount: "5", payKey: "sui" });
});

test("a button that names another coin than it holds opens that coin's page, not the form", async () => {
  const { button, press } = await open();
  const forms = opened.length;
  await press("Is this coin safe?");
  const line = await waitFor(() => lines[0], "the question");
  await act(async () => { line.send({ kind: "answer", parts: [{ ...ANSWERS.trade.parts[2], symbol: "SUI" }] }); line.send({ kind: "done", at: 1, usedUsd: null, spoken: false }); });
  await waitFor(() => button("Buy SUI for 5 SUI"), "the button");
  await press("Buy SUI for 5 SUI");
  await waitFor(() => pages.length, "the coin's page");
  assert.equal(opened.length, forms);
  assert.match(pages[0]!, /joey/i);
});

test("a broken line shows no half answer and asks for the same turn again", async () => {
  const { host, press } = await open();
  await press("Who holds this coin?");
  const first = await waitFor(() => lines[0], "the question");
  await act(async () => { first.send({ kind: "answer", parts: [{ kind: "words", text: "Ten wallets" }] }); first.cut(); });
  const reason = await waitFor(() => host.querySelector("[role=alert]"), "the reason");
  assert.equal(reason.textContent, "The connection broke. Try again. Code: agent_connection_lost.");
  assert.doesNotMatch(host.textContent!, /Ten wallets/);
  await press("Try again");
  const second = await waitFor(() => lines[1], "the same question");
  assert.deepEqual(second.request, first.request);
});

test("Stop ends the agent's work, and Escape closes the panel with focus back on its button", async () => {
  const { host, button, press } = await open();
  await press("What happened to it today?");
  const line = await waitFor(() => lines[0], "the question");
  await press("Stop");
  assert.equal(line.signal.aborted, true);
  await waitFor(() => host.textContent!.includes("Stopped"), "the end of it");
  const panel = host.querySelector("aside")!;
  await act(async () => { panel.querySelector("textarea")!.dispatchEvent(testEvent("keydown", { key: "Escape" })); });
  assert.equal(panel.hasAttribute("inert"), true);
  assert.equal(dom.document.activeElement, button("Ask Blast"));
});
