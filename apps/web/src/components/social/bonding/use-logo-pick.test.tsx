import assert from "node:assert/strict";
import test from "node:test";
import { useState } from "react";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import type { LogoPick } from "#web/components/blast-ui/blocks/coin/coin-fields.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useLogoPick } = await import("./use-logo-pick.ts");

const gif = (bytes = 10) => new File([new Uint8Array(bytes)], "logo.gif", { type: "image/gif" });

test("a stored logo becomes the draft's; a failed one says so, keeps the last logo and never blocks the form", async (t) => {
  const answers: (() => Promise<Response>)[] = [];
  t.mock.method(globalThis, "fetch", () => answers.shift()!());
  let logo!: LogoPick;
  let link = "";
  let type!: (url: string) => void;
  function Form() {
    const [iconUrl, setIconUrl] = useState("https://old.example/a.png");
    link = iconUrl;
    type = setIconUrl;
    logo = useLogoPick(async () => "token", iconUrl, setIconUrl);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(<Form />));

  let answer!: (response: Response) => void;
  answers.push(() => new Promise(resolve => { answer = resolve; }));
  await act(async () => logo.onPick(gif()));
  assert.equal(logo.uploading, true);
  assert.ok(logo.preview);
  await act(async () => answer(Response.json({ logo_url: "https://blob.example/b.webp" })));
  assert.deepEqual([link, logo.uploading, logo.preview, logo.error], ["https://blob.example/b.webp", false, null, ""]);

  answers.push(() => Promise.reject(new TypeError("offline")));
  await act(async () => logo.onPick(gif()));
  assert.deepEqual([link, logo.uploading], ["https://blob.example/b.webp", false]);
  assert.match(logo.error, /connection/);
  await act(async () => type("https://new.example/c.png"));
  assert.equal(logo.error, "", "a link typed after a refusal clears it");
});
