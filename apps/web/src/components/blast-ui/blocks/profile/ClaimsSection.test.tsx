import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ClaimsSection, ClaimsSummary, ClaimsTallyProvider } = await import("./ClaimsSection.tsx");

afterEach(() => { document.body.innerHTML = ""; });

async function render(ready: Readonly<Record<string, number>>) {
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

