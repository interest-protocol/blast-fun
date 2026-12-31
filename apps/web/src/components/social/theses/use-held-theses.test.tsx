import assert from "node:assert/strict";
import test from "node:test";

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

const MANY = Array.from({ length: 120 }, (_, at) => ({ ...thesisCard(at + 1, `author${at + 1}`), position: { state: "holds" as const } }));
const idOf = (at: number) => MANY[at]!.thesis_id;

/** What the list says of each thesis, and whether all of them are known. */
function List({ count, all }: Readonly<{ count: number; all: boolean }>) {
  const listed = MANY.slice(0, count);
  const { theses, observe, known } = useHeldTheses(listed, 0, true, all);
  return <ol data-known={known}>{theses?.map(({ thesis_id: id, position }) => <li data-stat={id} key={id} ref={observe}>{position?.state}</li>)}</ol>;
}

// Fails if every thesis of a long list is asked about at every refresh, or one question asks about more than fifty.
test("a long list is asked about fifty at a time, then only the theses on screen, and one that comes into view late at once", async (t) => {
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
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    questions.push(new URL(String(input), "http://localhost").searchParams.get("theses")!.split(","));
    return Response.json(thesisHoldings(MANY));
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
  const see = async (at: number, isIntersecting: boolean) => {
    cross([{ target: row(at), isIntersecting }]);
    await pass(200);
    await pass(100);
  };
  const again = async () => { void client.refetchQueries(); await pass(0); };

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
  assert.equal(container.querySelector("ol")!.dataset.known, "true", "every one of them");
  assert.ok(questions.length <= 5 && questions.every((ids) => ids.length <= 50), "in as few questions as it takes");
});
