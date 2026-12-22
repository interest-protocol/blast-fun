import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ClaimsSection, ClaimsSummary, ClaimsTallyProvider } = await import("./ClaimsSection.tsx");

afterEach(() => { document.body.innerHTML = ""; });

async function render(ready: Readonly<Record<string, number | undefined>>) {
  const container = document.createElement("div");
  document.body.append(container);
  await act(async () => createRoot(container).render(
    <ClaimsTallyProvider>
      <ClaimsSummary />
      {Object.entries(ready).map(([id, count]) => <ClaimsSection id={id} key={id} ready={count} title={id}><p>body</p></ClaimsSection>)}
    </ClaimsTallyProvider>,
  ));
  return container;
}

test("the claim tally waits for section reports and pending reads before showing a confirmed zero", async () => {
  for (const ready of [{}, { presale: 0, fees: undefined }]) {
    const container = await render(ready);
    const line = container.querySelector('[aria-live="polite"]');
    assert.match(line!.textContent!, /Checking your claims/);
    assert.doesNotMatch(line!.textContent!, /Nothing to claim/);
  }
  const complete = await render({ presale: 0, fees: 0 });
  assert.match(complete.querySelector('[aria-live="polite"]')!.textContent!, /Nothing to claim right now/);
});

test("a known claim remains visible while other sections are pending", async () => {
  const container = await render({ presale: 1, fees: undefined });
  assert.match(container.textContent!, /1 ready to claim/);
});

test("with nothing to claim, the top line says it once and each row only shows its 0", async () => {
  const container = await render({ fees: 0, earnings: 0 });
  assert.equal(container.textContent!.match(/Nothing to claim/g)?.length, 1);
  const rows = [...container.querySelectorAll("summary")].map((row) => row.textContent);
  assert.ok(rows.length >= 2 && rows.every((row) => /0 to claim$/.test(row!)), JSON.stringify(rows));
});

test("one section ready: the line says how many and the section's header says where, with no chip repeating it", async () => {
  const container = await render({ fees: 2 });
  assert.match(container.textContent!, /2 ready to claim/);
  assert.equal(container.querySelectorAll("[class*=summaryChips]").length, 0);
});

test("several sections ready: each gets a chip that jumps to it", async () => {
  const container = await render({ fees: 2, earnings: 1 });
  assert.match(container.textContent!, /3 ready to claim/);
  assert.match(container.querySelector("[class*=summaryChips]")!.textContent!, /Launch fees\s*2.*Creator earnings\s*1/);
});

