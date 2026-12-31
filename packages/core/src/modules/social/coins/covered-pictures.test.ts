import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { COVERED_LIST_STANDS_MS, coveredList, coveredListNow, coverPictures, pictureCanBeCovered, pictureCovered } from "./covered-pictures.ts";

const id = (n: number) => createHash("sha256").update(String(n)).digest("hex").slice(0, 32);
const address = (n: number) => `https://h4swpwiztxadr5wd.public.blob.vercel-storage.com/create-logos/${id(n)}${"0".repeat(32)}.webp`;
let read = 0;
/** What the database holds, read after every list before it. */
const covered = (...pictures: string[]) => coveredList(pictures, read = Math.max(read + 1, Date.now()));
const ids = (count: number) => Array.from({ length: count }, (_, n) => id(n));

test("until a list arrives, every picture Blast stores is covered, and no other", (t) => {
  t.after(() => coverPictures(covered()));
  assert.equal((coveredListNow() !== null), false);
  assert.equal(pictureCovered(address(1)), true);
  assert.equal(pictureCovered("https://pictures.example/a.webp"), false);
  assert.throws(() => coverPictures(null), TypeError);
  assert.equal(pictureCovered(address(1)), true, "an answer that is no list uncovers nothing");
  coverPictures(covered());
  assert.deepEqual([(coveredListNow() !== null), pictureCovered(address(1))], [true, false]);
});

test("a picture is known however its address is written", (t) => {
  t.after(() => coverPictures(covered()));
  coverPictures(covered(id(1)));
  const plain = address(1);
  for (const same of [
    `${plain}?v=2`, `${plain}#x`, `${plain}?a=/b/c`, ` ${plain} `, plain.replace("https", "HTTPS"), plain.replace("h4swp", "H4SWP"), plain.replace(".com/", ".com:443/"), plain.replace(".com/", ".com./"),
    plain.replace("create-logos", "%63reate-logos"), plain.replace("/create-logos", "//create-logos"), plain.replace("/create-logos", "/x/../create-logos"), plain.replace("https:", "http:"), plain.replace("https:", ""),
    plain.replace("https://", "https://someone@"), plain.replace(".webp", ".poster.webp"), plain.replace(".webp", ".motion.webp"),
  ]) assert.deepEqual([pictureCovered(same), pictureCanBeCovered(same)], [true, true], same);
  for (const other of [address(2), `https://pictures.example/?${plain}`, `/create-logos/${id(1)}${"0".repeat(32)}.webp`, "data:image/png;base64,AAAA", "https://%", "", null]) assert.equal(pictureCovered(other), false, String(other));
  assert.equal(pictureCanBeCovered(address(2)), true, "it can be covered later");
  assert.equal(pictureCanBeCovered("https://pictures.example/a.webp"), false);
});

test("however many there are, the list stays small and every picture on it starts covered", (t) => {
  t.after(() => coverPictures(covered()));
  for (const count of [0, 1, 10_000, 10_001, 20_000, 83_333, 150_000]) {
    const list = coveredList(ids(count), read = Math.max(read + 1, Date.now()));
    assert.ok(JSON.stringify(list).length < 121_000, `${count}`);
    coverPictures(JSON.parse(JSON.stringify(list)));
    for (let n = 0; n < count; n += 97) assert.ok(pictureCovered(address(n)), `${n} of ${count}`);
    const others = Array.from({ length: 1_000 }, (_, n) => address(1_000_000 + n)).filter(pictureCovered).length;
    if (count <= 10_001) assert.equal(others, 0);
    if (count === 20_000) assert.ok(others < 10, `${others}`);
  }
});

test("a list nobody could read again stands ten minutes, and then every stored picture is covered", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.after(() => { t.mock.timers.reset(); coverPictures(covered()); });
  coverPictures(covered());
  t.mock.timers.tick(COVERED_LIST_STANDS_MS - 1);
  assert.deepEqual([(coveredListNow() !== null), pictureCovered(address(1))], [true, false]);
  t.mock.timers.tick(1);
  assert.deepEqual([(coveredListNow() !== null), pictureCovered(address(1)), pictureCovered("https://pictures.example/a.webp")], [false, true, false]);
  coverPictures(covered());
  assert.equal(pictureCovered(address(1)), false);
});

test("a list that is not whole is refused, and the one from before stays", (t) => {
  t.after(() => coverPictures(covered()));
  coverPictures(covered(id(1)));
  for (const wrong of [null, {}, { pictures: "" }, { by: 12, pictures: "abc", at: 1 }, { by: 0, pictures: "", at: 1 }, { by: 40, pictures: "", at: 1 }, { by: 2, pictures: "zz", at: 1 }, { by: 12, pictures: "" }, { by: 12, pictures: "", at: 0 }, { by: 12, pictures: "", at: "1" }]) {
    assert.throws(() => coverPictures(wrong), TypeError, JSON.stringify(wrong));
  }
  assert.equal(pictureCovered(address(1)), true);
});

test("a list read before the one in force changes nothing, whichever answer arrives last", (t) => {
  t.after(() => coverPictures(covered()));
  const [older, newer] = [covered(), covered(id(1))];
  coverPictures(newer);
  coverPictures(older);
  assert.equal(pictureCovered(address(1)), true, "a picture covered since stays covered");
  coverPictures({ ...older, at: newer.at });
  assert.equal(pictureCovered(address(1)), true, "also when both were read in one millisecond");
  assert.deepEqual(coveredListNow(), newer);
});

test("the ten minutes run from the database's read, through every cache and page the list goes by", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 3_600_000 });
  t.after(() => { t.mock.timers.reset(); coverPictures(covered()); });
  const list = covered();
  t.mock.timers.tick(COVERED_LIST_STANDS_MS - 1_000);
  coverPictures(list);
  // Handed on as it is, never as a new one.
  coverPictures(JSON.parse(JSON.stringify(coveredListNow())));
  assert.equal(pictureCovered(address(1)), false);
  t.mock.timers.tick(1_000);
  assert.deepEqual([coveredListNow(), pictureCovered(address(1))], [null, true]);
});

test("on a device whose clock is behind, a list still goes ten minutes after it came", (t) => {
  const real = Date.now() + 7_200_000;
  t.mock.timers.enable({ apis: ["Date"], now: real });
  t.after(() => { t.mock.timers.reset(); coverPictures(covered()); });
  const list = covered();
  t.mock.timers.setTime(real - 3_600_000);
  coverPictures(list);
  assert.equal(pictureCovered(address(1)), false);
  t.mock.timers.tick(COVERED_LIST_STANDS_MS - 1);
  coverPictures(list);
  assert.equal(pictureCovered(address(1)), false);
  t.mock.timers.tick(1);
  coverPictures(list);
  assert.equal(pictureCovered(address(1)), true, "however often it came again");
});
