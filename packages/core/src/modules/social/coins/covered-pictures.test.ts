import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { coveredList, coverPictures, pictureCovered } from "./covered-pictures.ts";

const id = (n: number) => createHash("sha256").update(String(n)).digest("hex").slice(0, 32);
const address = (n: number) => `https://h4swpwiztxadr5wd.public.blob.vercel-storage.com/create-logos/${id(n)}${"0".repeat(32)}.webp`;
const ids = (count: number) => Array.from({ length: count }, (_, n) => id(n));

test("however many there are, the list stays small and every picture on it starts covered", (t) => {
  t.after(() => coverPictures(coveredList([])));
  for (const count of [0, 1, 10_000, 10_001, 20_000, 83_333, 150_000]) {
    const list = coveredList(ids(count));
    assert.ok(JSON.stringify(list).length < 121_000, `${count}`);
    coverPictures(JSON.parse(JSON.stringify(list)));
    for (let n = 0; n < count; n += 97) assert.ok(pictureCovered(address(n)), `${n} of ${count}`);
    const others = Array.from({ length: 1_000 }, (_, n) => address(1_000_000 + n)).filter(pictureCovered).length;
    if (count <= 10_001) assert.equal(others, 0);
    if (count === 20_000) assert.ok(others < 10, `${others}`);
  }
});

test("a list that is not whole is refused, and the one from before stays", (t) => {
  t.after(() => coverPictures(coveredList([])));
  coverPictures(coveredList([id(1)]));
  for (const wrong of [null, {}, { pictures: "" }, { by: 12, pictures: "abc" }, { by: 0, pictures: "" }, { by: 40, pictures: "" }, { by: 2, pictures: "zz" }]) {
    assert.throws(() => coverPictures(wrong), TypeError, JSON.stringify(wrong));
  }
  assert.equal(pictureCovered(address(1)), true);
});
