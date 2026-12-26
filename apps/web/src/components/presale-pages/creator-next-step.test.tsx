import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { FIXTURE_NOW, fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { creatorNextStep } from "./creator-next-step.tsx";

function step(detail: ReturnType<typeof fixtureDetail>, now = FIXTURE_NOW) {
  const next = creatorNextStep(detail, now);
  return next && [renderToStaticMarkup(<>{next.say}</>).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), next.share];
}

test("the creator's next step follows the contract and the keeper: share while it raises, never a close or launch button", () => {
  const live = fixtureDetail("mrdn");
  const ended = FIXTURE_NOW + 7 * 3_600_000;
  const raised = (atoms: string) => ({ ...live, presale: { ...live.presale, raised_atoms: atoms } });

  assert.deepEqual(step(raised("1")), ["Share it to fill it. Once full, Blast launches it on Cetus .", true]);
  assert.deepEqual(step(raised(live.presale.target_atoms)), ["When it closes, Blast launches it on Cetus for you.", true]);
  assert.match(String(step(fixtureDetail("sabl"))), /^Opens .*\. Share it so buyers are ready\.,true$/);
  assert.match(String(step(fixtureDetail("cblt"))), /^Blast launches it on .* for you\.,false$/);

  // Past its end an open sale is closed until the keeper settles it, and what it took says how.
  assert.deepEqual(step(raised(live.presale.target_atoms), ended), ["Blast launches it on Cetus for you.", false]);
  assert.deepEqual(step(raised("1"), ended), ["It is not full, so buyers get all their money back.", false]);

  // A trading coin has its own page and a cancelled sale its refunds.
  assert.equal(step(fixtureDetail("kstl")), null);
  assert.equal(step(fixtureDetail("hlcn")), null);
});
