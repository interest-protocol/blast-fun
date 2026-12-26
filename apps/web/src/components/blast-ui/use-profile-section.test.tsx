import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act, useInsertionEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { useProfileSection } = await import("./use-profile-section.ts");

function Section() {
  return <output>{useProfileSection() ?? "none"}</output>;
}

/** Next's router writes the URL in an insertion effect: after rendering, before effects, with no event. */
function Page({ href }: Readonly<{ href: string }>) {
  useInsertionEffect(() => window.history.pushState(null, "", href), [href]);
  const pathname = new URL(href, window.location.href).pathname;
  return <PathnameContext value={pathname}><Section /></PathnameContext>;
}

test("a mounted reader picks up the fragment a Next navigation writes after rendering", async (t) => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(() => act(() => root.unmount()));
  window.history.replaceState(null, "", "/");
  await act(async () => root.render(<Page href="/" />));
  assert.equal(document.querySelector("output")?.textContent, "none");
  await act(async () => root.render(<Page href="/@kai#settings" />));
  assert.equal(document.querySelector("output")?.textContent, "#settings");
});
