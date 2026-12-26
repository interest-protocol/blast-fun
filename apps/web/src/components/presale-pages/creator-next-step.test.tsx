import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { FIXTURE_NOW, fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { creatorNextStep } from "./creator-next-step.tsx";

const words = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(<>{node}</>).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

test("the creator's next step follows the contract and the keeper: share while it raises, never a close or launch button", () => {
  const live = creatorNextStep(fixtureDetail("mrdn"), FIXTURE_NOW)!;
  assert.deepEqual([live.title, live.tone, live.share], ["Live", "open", true]);
  assert.match(words(live.say), /Share it to fill it\. At the target Blast launches the pool on .*under it, backers are refunded\./);

  const pending = creatorNextStep(fixtureDetail("sabl"), FIXTURE_NOW)!;
  assert.deepEqual([pending.title, pending.tone, pending.share], ["Opens soon", "upcoming", true]);

  const funded = creatorNextStep(fixtureDetail("cblt"), FIXTURE_NOW)!;
  assert.deepEqual([funded.title, funded.tone, funded.share], ["Funded", "funded", false]);
  assert.match(words(funded.say), /Blast launches the pool on .* for you\./);

  // Past its end an open sale is closed until the keeper settles it.
  const ended = creatorNextStep(fixtureDetail("mrdn"), FIXTURE_NOW + 7 * 3_600_000)!;
  assert.deepEqual([ended.title, ended.share], ["Closed", false]);

  // A trading coin has its own page and a missed sale its refunds: no creator card.
  assert.equal(creatorNextStep(fixtureDetail("kstl"), FIXTURE_NOW), null);
  assert.equal(creatorNextStep(fixtureDetail("hlcn"), FIXTURE_NOW), null);
  for (const key of ["mrdn", "sabl", "cblt"]) assert.doesNotMatch(words(creatorNextStep(fixtureDetail(key), FIXTURE_NOW)!.say), /price/i);
});
