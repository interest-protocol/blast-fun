import assert from "node:assert/strict";
import test from "node:test";

import { catalogFraming } from "./enabled.ts";

test("only the catalog's own pages get same-origin framing, and never with the catalog off", () => {
  assert.equal(catalogFraming("/dev/ui", true), "embed");
  assert.equal(catalogFraming("/dev/ui/frame/spinner-default", true), "embedded");
  for (const path of ["/", "/dev/ui/", "/dev/ui/frame", "/dev/ui/frame/a/b", "/dev/ui/other", "/dev/launchpad"]) {
    assert.equal(catalogFraming(path, true), null, path);
  }
  assert.equal(catalogFraming("/dev/ui", false), null);
  assert.equal(catalogFraming("/dev/ui/frame/spinner-default", false), null);
});
