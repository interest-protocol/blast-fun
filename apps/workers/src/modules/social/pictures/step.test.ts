import assert from "node:assert/strict";
import test from "node:test";

import { PictureDayOver } from "./moderation.ts";
import { pictureStep } from "./step.ts";

const MIDNIGHT = 1_800_057_600_000;
const due = { picture: "1".repeat(32), url: "https://h4swpwiztxadr5wd.public.blob.vercel-storage.com/create-logos/1.webp" };

test("places saved in the last moment of a day are not used in the next one", async () => {
  assert.equal(MIDNIGHT % 86_400_000, 0);
  const asked: string[] = [];
  const step = pictureStep({ log: () => {}, check: async (url, mayAsk) => { if (!mayAsk()) throw new PictureDayOver(); asked.push(url); return false; } });
  let clock = MIDNIGHT - 1;
  let saving = () => { clock = MIDNIGHT; };
  const db = {
    read: async (sql: string) => ({ rows: sql.includes("social_worker_state") ? [] : [due] }),
    write: async () => { saving(); return { rows: [] }; },
  };
  const look = () => step.prepare!((async (work: (database: unknown) => unknown) => await work(db)) as never, {} as never, { now: () => clock } as never);
  await look();
  assert.deepEqual(asked, []);
  saving = () => {};
  await look();
  assert.deepEqual(asked, [due.url], "the next look takes places of the new day");
});

test("a picture whose day ended before it was sent has no answer, and the next look takes it again", async () => {
  let clock = MIDNIGHT - 1_000;
  const asked: string[] = [];
  let writes = 0;
  // Its frames take two seconds to read.
  const step = pictureStep({ log: () => {}, check: async (url, mayAsk) => {
    clock += 2_000;
    if (!mayAsk()) throw new PictureDayOver();
    asked.push(url);
    return false;
  } });
  const db = {
    read: async (sql: string) => ({ rows: sql.includes("social_worker_state") ? [] : [due] }),
    write: async () => { writes += 1; return { rows: [] }; },
  };
  const look = () => step.prepare!((async (work: (database: unknown) => unknown) => await work(db)) as never, {} as never, { now: () => clock } as never);
  await look();
  assert.deepEqual([asked, writes], [[], 1], "its place was saved, and nothing about the picture");
  await look();
  assert.deepEqual(asked, [due.url]);
});
