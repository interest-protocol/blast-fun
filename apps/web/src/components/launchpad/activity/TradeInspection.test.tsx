import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { isTradeUnderDollar } from "./small-trades.ts";

const dom = installTestDom();
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TradeInspection, TradeTools, useFillFilter } = await import("./TradeInspection.tsx");
const { WalletFilter } = await import("../../blast-ui/blocks/coin/WalletFilter.tsx");
const { CompactTradeList, useTradeVisibility } = await import("./CompactTradeList.tsx");
const wallet = "0x" + "1".repeat(64);
const other = "0x" + "2".repeat(64);
const trade = (position: string, address = wallet, usd = "2") => ({ position, address, usd });
type Row = ReturnType<typeof trade>;

function Tape({ rows }: Readonly<{ rows: Row[] }>) {
  const filter = useFillFilter((row: Row) => ({
    ...row, id: row.position, timestampMs: 100, side: "buy", atoms: "1", decimals: 0,
  }));
  const visibility = useTradeVisibility(rows, undefined, isTradeUnderDollar, useState(true), filter);
  return <>
    <TradeTools active />
    <WalletFilter address={wallet} label />
    <WalletFilter address={wallet} name="@nova" />
    <WalletFilter address={other} />
    <WalletFilter address="0x1…" />
    <CompactTradeList marketSide={() => "buy"} visibility={visibility}>{row => <li key={row.position}>{row.position}</li>}</CompactTradeList>
  </>;
}

test("hold reconciles once, wallet selection overrides dust, reset restores the live feed", async t => {
  const container = dom.document.createElement("div");
  container.setAttribute("data-activity-panel", "trades");
  dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const render = (rows: Row[], coin = "a") => act(async () => root.render(
    <TradeInspection key={coin} coin={null} dev={wallet}><Tape rows={rows} /></TradeInspection>));
  const click = async (label: string) => {
    const button = [...container.querySelectorAll("button")].find(node => node.textContent === label);
    assert.ok(button, label);
    await act(async () => button.click());
  };
  const ids = () => [...container.querySelectorAll("li")].map(row => row.textContent);
  const rows = [trade("3"), trade("2", other), trade("1", wallet, "0.20")];
  const next = [trade("5"), trade("4", other), ...rows];
  await render(rows);
  const pointer = async (name: string) => {
    const event = new dom.window.MouseEvent(name, { bubbles: true });
    Object.defineProperty(event, "pointerType", { value: "mouse" });
    await act(async () => { container.querySelector("ol")!.dispatchEvent(event); });
  };
  await pointer("pointerover");
  await render(next);
  assert.deepEqual(ids(), ["3", "2"]);
  await click("Paused");
  await pointer("pointerout");
  assert.deepEqual(ids(), ["3", "2"]);
  const dust = container.querySelector<HTMLButtonElement>('[role="switch"]')!;
  await act(async () => dust.click());
  assert.deepEqual(ids(), ["3", "2", "1"]);
  await act(async () => dust.click());
  await click("Resume");
  assert.deepEqual(ids(), ["5", "4", "3", "2"]);
  const scroll = (top: number) => act(async () => {
    container.scrollTop = top;
    container.dispatchEvent(new dom.window.Event("scroll"));
  });
  await scroll(115);
  const funnels = () => [...container.querySelectorAll<HTMLButtonElement>("[data-wallet-filter]")];
  assert.equal(funnels().length, 2);
  assert.match(funnels()[0]!.getAttribute("aria-label") ?? "", /Filter by wallet/);
  await act(async () => funnels()[0]!.click());
  assert.deepEqual(funnels().map(el => el.getAttribute("aria-pressed")), ["true", "false"]);
  assert.match(container.textContent ?? "", /Showing 3 trades by@nova/);
  assert.equal(container.scrollTop, 0);
  assert.deepEqual(ids(), ["5", "3", "1"]);
  await click("Pause");
  await render([trade("6"), ...next]);
  assert.deepEqual(ids(), ["5", "3", "1"], "the manual hold preserves the live feed");
  await render(next);
  await click("Resume");
  await scroll(65);
  await render([trade("6"), ...next]);
  assert.match(container.textContent ?? "", /1 new trade/);
  assert.deepEqual(ids(), ["5", "3", "1"]);
  await click("Reset");
  assert.equal(container.scrollTop, 115);
  assert.deepEqual(ids(), ["5", "4", "3", "2"]);
  await click("Filter by wallet");
  await act(async () => funnels()[0]!.click());
  assert.deepEqual(ids(), ["5", "4", "3", "2"]);
  await click("Filter by wallet");
  await render(rows, "b");
  assert.deepEqual(ids(), ["3", "2"]);
});
