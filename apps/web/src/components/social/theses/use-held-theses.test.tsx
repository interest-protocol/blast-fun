import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { thesisCard, thesisHoldings } from "../../../../test/fixtures/social/bonding/coin-theses-fixtures.ts";

const { document } = installTestDom();
const { environmentManager } = await import("@tanstack/react-query");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { makeQueryClient } = await import("#web/lib/query/client.ts");
const { withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { useHeldTheses } = await import("./use-theses.ts");

// It took this process for a server, where a query sets no timer.
environmentManager.setIsServer(() => false);

const MANY = Array.from({ length: 400 }, (_, at) => ({ ...thesisCard(at + 1, `author${at + 1}`), position: { state: "holds" as const } }));
const idOf = (at: number) => MANY[at]!.thesis_id;

/** What the list says of each thesis, and of how many that is known. */
function List({ count, all }: Readonly<{ count: number; all: boolean }>) {
  const listed = MANY.slice(0, count);
  const { theses, observe, checked, enough } = useHeldTheses(listed, 0, true, all);
  return <ol data-checked={checked} data-enough={enough}>{theses?.map(({ thesis_id: id, position }) => <li data-stat={id} key={id} ref={observe}>{position?.state}</li>)}</ol>;
}

/** A list on a page whose screen and clock the test moves. */
function openList(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: Date.now() });
  let cross!: (entries: readonly object[]) => void;
  class TestObserver {
    constructor(report: typeof cross) { cross = report; }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  const previous = globalThis.IntersectionObserver;
  Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: TestObserver, writable: true });
  const questions: string[][] = [];
  let failing = false;
  /** From now on every question fails at its first try. */
  const failFirst = () => { failing = true; };
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    questions.push(new URL(String(input), "http://localhost").searchParams.get("theses")!.split(","));
    return failing && questions.length % 2 ? new Response(null, { status: 503 }) : Response.json(thesisHoldings(MANY));
  });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = makeQueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: previous, writable: true });
  });
  /** An answer passes through a few turns, and the query tells its readers on a timer. */
  const pass = async (ms: number) => {
    await act(async () => t.mock.timers.tick(ms));
    for (let turn = 0; turn < 8; turn += 1) await act(async () => { await new Promise((resolve) => setImmediate(resolve)); t.mock.timers.tick(0); });
  };
  const show = async (count: number, all = false) => {
    await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn={false}><List all={all} count={count} /></SocialViewerProvider>)));
    await pass(0);
  };
  const row = (at: number) => container.querySelectorAll("li")[at]!;
  const see = async (at: number, isIntersecting: boolean, rows = 1) => {
    cross(Array.from({ length: rows }, (_, more) => ({ target: row(at + more), isIntersecting })));
    await pass(200);
    await pass(100);
  };
  const again = async () => { void client.refetchQueries(); await pass(0); };
  return { container, questions, pass, show, row, see, again, failFirst };
}

// Fails if every thesis of a long list is asked about at every refresh, or one question asks about more than fifty.
test("a long list is asked about fifty at a time, then only the theses on screen, and one that comes into view late at once", async (t) => {
  const { container, questions, pass, show, row, see, again } = openList(t);
  await show(50);
  assert.equal(row(49).textContent, "holds", "the first page");
  await see(0, true);
  await show(70);
  assert.equal(row(69).textContent, "holds", "the second");
  assert.deepEqual(questions.map((ids) => ids.length), [50, 21], "the new ones and the one on screen");
  await again();
  assert.deepEqual(questions[2], [idOf(0)], "a refresh asks about the one on screen");

  // Six minutes on, only that one has been asked about since.
  await pass(200_000);
  await again();
  await pass(200_000);
  assert.deepEqual([row(0), row(60)].map(({ textContent }) => textContent), ["holds", ""], "nobody has said the other for six minutes");
  questions.length = 0;
  await see(0, false);
  await see(60, true);
  assert.equal(row(60).textContent, "holds", "the one that came into view");
  assert.deepEqual(questions, [[idOf(60)]]);

  // Still holding has to know of them all.
  await show(120, true);
  for (let question = 0; question < 3; question += 1) await pass(100);
  assert.equal(container.querySelector("ol")!.dataset.checked, "120", "every one of them");
  assert.ok(questions.length <= 5 && questions.every((ids) => ids.length <= 50), "in as few questions as it takes");
});

// Fails if Still holding goes through every page a reader has loaded, or leaves what is on screen for later.
test("Still holding asks about what is on screen first and at most three times at once, and the refreshes bring the rest", async (t) => {
  const { container, questions, pass, show, see, again } = openList(t);
  await show(400);
  await see(320, true);
  questions.length = 0;
  // A refresh, then long enough for it to want the next one.
  await pass(75_000);
  await pass(35_000);
  questions.length = 0;
  await show(400, true);
  for (let wait = 0; wait < 10; wait += 1) await pass(100);
  assert.ok(questions.length <= 3, `${questions.length} questions`);
  assert.equal(questions[0]?.[0], idOf(320), "what is on screen first");
  const { checked, enough } = container.querySelector("ol")!.dataset;
  assert.ok(Number(checked) >= 150 && Number(checked) < 400, `${checked} checked`);
  assert.equal(enough, "true", "enough to say who of these still holds");
  const before = questions.length;
  await again();
  for (let wait = 0; wait < 10; wait += 1) await pass(100);
  assert.equal(questions.length, before + 1, "one refresh, one question");
});

// Fails if the rows on screen, asked about a moment ago, go out again with every question and the others never do.
test("with a screen full of theses Still holding gets to the others", async (t) => {
  const { container, questions, pass, show, see } = openList(t);
  await show(400);
  await see(0, true, 60);
  questions.length = 0;
  await pass(80_000);
  await show(400, true);
  for (let wait = 0; wait < 20; wait += 1) await pass(100);
  assert.ok(questions.length <= 6, `${questions.length} questions`);
  const { checked, enough } = container.querySelector("ol")!.dataset;
  assert.ok(Number(checked) >= 150, `${checked} checked`);
  assert.equal(enough, "true");
});

// Fails if anything can be missing for so long that the questions go on without end.
test("no more than five questions go out early in one minute, however many rows wait", async (t) => {
  const { questions, pass, show, see } = openList(t);
  await show(400);
  await see(0, true, 400);
  await pass(50_000);
  questions.length = 0;
  await pass(30_000);
  for (let wait = 0; wait < 50; wait += 1) await pass(100);
  assert.ok(questions.length >= 3 && questions.length <= 6, `${questions.length} questions`);
});

// Fails if a screen full of theses takes every question for itself and the ones off screen are never asked about.
test("with 150 theses on screen the 250 behind them are asked about too, and the 150 keep their refresh", async (t) => {
  const { container, questions, pass, show, see } = openList(t);
  await show(400, true);
  await see(0, true, 150);
  for (let wait = 0; wait < 300; wait += 1) await pass(1_000);
  const asked = new Set(questions.flat());
  assert.equal(asked.size, 400, "every one of them was asked about");
  assert.equal(container.querySelector("ol")!.dataset.checked, "400");
  const late = questions.slice(-10).flat();
  assert.ok(Array.from({ length: 150 }, (_, at) => idOf(at)).every((id) => late.includes(id)), "the ones on screen in the last two minutes");
});

// Fails if a question that failed is not counted, and its second try goes out on top of the five.
test("failed questions and their second tries count toward the five", async (t) => {
  const { questions, pass, show, see, failFirst } = openList(t);
  await show(400);
  await see(0, true, 400);
  await pass(50_000);
  questions.length = 0;
  failFirst();
  await pass(25_000);
  for (let wait = 0; wait < 100; wait += 1) await pass(200);
  assert.ok(questions.length >= 4 && questions.length <= 6, `${questions.length} questions`);
});

// Fails if a thesis that missed its refresh off screen keeps its old position until six minutes have passed.
test("a thesis that comes back into view is asked about at once if it missed a refresh", async (t) => {
  const { questions, pass, show, row, see } = openList(t);
  await show(50);
  await see(0, true);
  await see(0, false);
  questions.length = 0;
  await see(0, true);
  assert.deepEqual(questions, [], "not a moment after it was asked about");
  await see(0, false);
  await see(1, true);
  await pass(80_000);
  await see(1, false);
  questions.length = 0;
  await see(0, true);
  assert.deepEqual(questions, [[idOf(0)]]);
  assert.equal(row(0).textContent, "holds");
});
