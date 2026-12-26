import assert from "node:assert/strict";
import test from "node:test";

import { missingAt } from "./MissingPage.tsx";

test("a missing page names what the address asked for, and an address that names nothing keeps the plain words", () => {
  const title = (path: string | null) => missingAt(path)?.title;
  assert.equal(title("/@kai"), "Nobody here");
  assert.equal(title("/crew/kai"), "Nobody here");
  assert.equal(title("/coin/abc"), "Coin not found");
  assert.equal(title("/p/t-1"), "Post not found");
  assert.equal(title("/presale/0x1"), "Presale not found");
  assert.equal(title("/vesting/0x1"), "Vesting not found");
  assert.equal(title("/no-such-page"), undefined);
  assert.equal(title("/presales"), undefined);
  assert.equal(title(null), undefined);
});
