import assert from "node:assert/strict";
import test from "node:test";
import { readCoverUpload } from "@blast/server/modules/social/sales/cover.ts";

test("a cover keeps its type when its file name has no extension", async () => {
  const webp = new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ");
  const read = (name: string, bytes: Uint8Array<ArrayBuffer>) => {
    const form = new FormData();
    form.set("cover", new Blob([bytes], { type: "image/webp" }), name);
    return readCoverUpload(
      new Request("https://backend.test/cover", { method: "POST", body: form }),
    );
  };
  assert.equal((await read("banner", webp)).declared, "image/webp");
  assert.equal((await read("banner.webp", webp)).declared, "image/webp");
  assert.notEqual(
    (await read("banner", new TextEncoder().encode("<svg></svg>"))).declared,
    "image/webp",
  );
});
