import test from "node:test";
import assert from "node:assert/strict";
import { accountPage, accountResults } from "./feed.ts";
import { accountSample, accountScore, miraResults, sample, winner } from "./example-board.ts";

test("an account's page keeps only its own rows, without any address", () => {
  const page = accountSample("mira", "cursor");
  assert.equal(accountPage("mira", page), page);
  for (const other of [
    { ...page, wallets: [...page.wallets, { ...accountScore, wallet: winner.wallet }] },
    { ...page, trades: [{ ...page.trades[0]!, wallet: winner.wallet }] },
    { ...page, trades: [{ ...page.trades[0]!, callsign: "kai" }] },
    accountSample("kai", "cursor"),
  ]) assert.deepEqual(accountPage("mira", other), { ...other, wallets: [], trades: [], next: null });
});

test("one read of an account's results serves ten seconds; a missing list is no failure and a failure is read again", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: sample.asOfMs });
  const asked: string[] = [];
  let answer = () => Response.json(miraResults);
  t.mock.method(globalThis, "fetch", async (path: string) => {
    asked.push(path);
    return answer();
  });
  const { signal } = new AbortController();
  // The press warms the read that the opened row then joins.
  const [warm, opened] = await Promise.all([accountResults("mira", signal), accountResults("mira", signal)]);
  assert.equal(warm, opened);
  assert.deepEqual(asked, ["/api/social/home/traders?results=mira"]);
  t.mock.timers.tick(10_000);
  await accountResults("mira", signal);
  assert.equal(asked.length, 2);

  answer = () => Response.json({}, { status: 404 });
  assert.equal(await accountResults("late", signal), null);
  answer = () => Response.json({}, { status: 503 });
  await assert.rejects(accountResults("kai", signal));
  // An API without this read answers the board.
  answer = () => Response.json({ traders: [] });
  await assert.rejects(accountResults("kai", signal));
  answer = () => Response.json(miraResults);
  assert.deepEqual(await accountResults("kai", signal), miraResults);
});
