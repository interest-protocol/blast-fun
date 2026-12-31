import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { ScaleChoice } from "./ChartRow.tsx";

// A viewer 14 hours ahead of UTC, so a time in their own zone is never UTC's by chance.
process.env.TZ = "Pacific/Kiritimati";
installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ChartRow } = await import("./ChartRow.tsx");
const { CoinPageRanges } = await import("../../blast-ui/blocks/coin/coin-returns.ts");

async function mounted(scale: ScaleChoice | undefined, onDate?: (at: number) => void, page: Record<string, number> | null = { "24h": 1_250 }) {
  const host = document.body.appendChild(document.createElement("div"));
  host.setAttribute("data-blast-ui", "");
  const root = createRoot(host);
  await act(async () => root.render(<CoinPageRanges value={page}><ChartRow active="24h" interval="5m" scale={scale} onDate={onDate} onRange={() => {}} /></CoinPageRanges>));
  const button = (name: string) => host.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;
  return { host, button, done: () => act(async () => { root.unmount(); host.remove(); }) };
}

const choice = (over: Partial<ScaleChoice> = {}): ScaleChoice => ({ value: "plain", set: () => {}, auto: true, setAuto: () => {}, ...over });

test("percent and log are switches of one scale, and Auto is its own", async () => {
  const sets: unknown[] = [], autos: boolean[] = [];
  const row = await mounted(choice({ value: "log", set: next => sets.push(next), setAuto: next => autos.push(next) }));
  assert.deepEqual(["Percent scale", "Logarithmic scale", "Automatic price range"].map(name => row.button(name).getAttribute("aria-pressed")), ["false", "true", "true"]);
  for (const name of ["Percent scale", "Logarithmic scale", "Automatic price range"]) await act(async () => row.button(name).click());
  assert.deepEqual([sets, autos], [["percent", "plain"], [false]], "the scale in use goes back to a plain one");
  await row.done();
});

test("the ranges are names alone on a wide row, and still say their move", async () => {
  const row = await mounted(choice());
  const ranges = [...row.host.querySelectorAll<HTMLButtonElement>("[data-return-window]")];
  assert.deepEqual(ranges.map(({ textContent }) => textContent), ["1D", "1W", "1M", "3M", "1Y", "All"]);
  assert.match(ranges[0]!.getAttribute("aria-label")!, /Price change \+12\.50%/);
  await row.done();
  const phone = await mounted(undefined);
  assert.equal(phone.host.querySelector("[data-chart-row]"), null, "a phone has only the ranges, with their moves");
  assert.match(phone.host.querySelector('[data-return-window="24h"]')!.textContent!, /12\.5/);
  await phone.done();
  const elsewhere = await mounted(choice(), undefined, null);
  assert.equal(elsewhere.host.textContent, "", "a chart off a coin page has no such row");
  await elsewhere.done();
});

test("a date in the viewer's zone is asked for once, and the box closes", async () => {
  const asked: number[] = [];
  const row = await mounted(choice(), at => asked.push(at));
  await act(async () => row.button("Go to date").click());
  const form = await waitFor(() => document.querySelector("form"), "the date box");
  const field = form.querySelector<HTMLInputElement>('[name="at"]')!;
  assert.equal(field.max, field.value, "it opens on now, the latest there is");
  field.value = "2026-12-24T18:30";
  await act(async () => form.requestSubmit());
  assert.deepEqual(asked, [new Date(2026, 11, 24, 18, 30).getTime()]);
  assert.equal(row.button("Go to date").getAttribute("aria-expanded"), "false");
  await row.done();
});

test("without a chart to move, the date cannot be asked for", async () => {
  const row = await mounted(choice());
  assert.equal(row.button("Go to date").disabled, true);
  await row.done();
});
