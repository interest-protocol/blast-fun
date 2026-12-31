import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { ChartInterval } from "./chart-model.ts";
import type { LandedDate, ScaleChoice } from "./ChartRow.tsx";

// A viewer 14 hours ahead of UTC, so a time in their own zone is never UTC's by chance.
process.env.TZ = "Pacific/Kiritimati";
installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { askedMoment } = await import("./chart-date.ts");
const { ChartRow } = await import("./ChartRow.tsx");
const { CoinPageRanges } = await import("../../blast-ui/blocks/coin/coin-returns.ts");

async function mounted(scale: ScaleChoice | undefined, onDate?: (at: number) => void, page: Record<string, number> | null = { "24h": 1_250 }, interval: ChartInterval = "5m", landed: LandedDate | null = null) {
  const host = document.body.appendChild(document.createElement("div"));
  host.setAttribute("data-blast-ui", "");
  const root = createRoot(host);
  await act(async () => root.render(<CoinPageRanges value={page}><ChartRow active="24h" interval={interval} landed={landed} scale={scale} onDate={onDate} onRange={() => {}} /></CoinPageRanges>));
  const button = (name: string) => host.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;
  return { host, button, done: () => act(async () => { root.unmount(); host.remove(); }) };
}

const choice = (over: Partial<ScaleChoice> = {}): ScaleChoice => ({ value: "plain", set: () => {}, auto: true, setAuto: () => {}, ready: true, ...over });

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
  assert.equal(field.max, `${field.value.slice(0, 10)}T23:59`, "it opens on now, and the calendar ends today");
  const future = new Date(Date.now() + 3 * 86_400_000);
  field.value = `${future.getFullYear()}-${String(future.getMonth() + 1).padStart(2, "0")}-${String(future.getDate()).padStart(2, "0")}T10:00`;
  field.removeAttribute("max");
  await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  assert.deepEqual([asked, field.validationMessage], [[], "This is in the future."]);
  field.value = "2026-12-24T18:30";
  await act(async () => { field.dispatchEvent(new Event("input", { bubbles: true })); });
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

test("days are asked for in UTC, as the chart draws them, and seconds can be asked for on seconds", async () => {
  const asked: number[] = [];
  const days = await mounted(choice(), at => asked.push(at), undefined, "1d");
  await act(async () => days.button("Go to date").click());
  const form = await waitFor(() => document.querySelector("form"), "the date box");
  const field = form.querySelector<HTMLInputElement>('[name="at"]')!;
  assert.deepEqual([field.type, form.querySelector("label")!.textContent], ["date", "Go to a day (UTC)"]);
  field.value = "2026-12-24";
  await act(async () => form.requestSubmit());
  assert.deepEqual(asked, [Date.UTC(2026, 11, 24)]);
  await days.done();
  const seconds = await mounted(choice(), () => {}, undefined, "1s");
  await act(async () => seconds.button("Go to date").click());
  assert.equal((await waitFor(() => document.querySelector<HTMLInputElement>('form [name="at"]'), "the box")).step, "1");
  await seconds.done();
});

test("a time that clocks skipped is no time", () => {
  const zone = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const now = Date.UTC(2026, 11, 31);
    assert.match((askedMoment("2026-03-08T02:30", false, now) as { problem: string }).problem, /does not exist/);
    assert.deepEqual(askedMoment("2026-03-08T03:30", false, now), { at: Date.UTC(2026, 2, 8, 7, 30) });
    assert.deepEqual(askedMoment("2026-11-01T01:30", false, now), { at: Date.UTC(2026, 10, 1, 5, 30) }, "the first of two");
    assert.deepEqual(askedMoment("2026-03-08", true, now), { at: Date.UTC(2026, 2, 8) });
  } finally { process.env.TZ = zone; }
});

test("the row says where the chart went, and that a date has no candle", async () => {
  const candle = Date.UTC(2026, 11, 24);
  for (const [asked, said] of [[candle + 3_600_000, /^The chart shows 24 Dec 2026\.$/], [candle - 9 * 86_400_000, /^No candle at 15 Dec 2026\. The chart shows 24 Dec 2026\.$/]] as const) {
    const row = await mounted(choice(), () => {}, undefined, "1d", { asked, candle });
    assert.match(row.host.querySelector('[role="status"]')!.textContent!, said);
    await row.done();
  }
});

test("before there is an axis its switches cannot be pressed", async () => {
  const row = await mounted(choice({ ready: false }));
  for (const name of ["Percent scale", "Logarithmic scale", "Automatic price range"]) assert.equal(row.button(name).disabled, true, name);
  await row.done();
});
