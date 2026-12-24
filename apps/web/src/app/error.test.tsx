import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { installTestDom, waitFor } from "../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

// `next/font` exists only in the bundler; the page needs its class names, not the files.
const fonts = "const font = () => ({ variable: 'font' }); export { font as Geist, font as Geist_Mono, font as Bricolage_Grotesque }; export default font;";

test("the error page loads its frame when something failed, not with every page", async (t) => {
  let frames = 0;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith("next/font/")) return { url: `data:text/javascript,${encodeURIComponent(fonts)}`, shortCircuit: true };
      if (specifier.endsWith("/PublicPage.tsx")) frames += 1;
      return next(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  const { default: RootError } = await import("./error.tsx");
  assert.equal(frames, 0);

  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(() => act(() => root.unmount()));
  await act(async () => root.render(<RootError error={new Error("broken")} retry={() => {}} />));
  await waitFor(() => container.querySelector('header a[aria-label="Blast home"]'), "the frame");
  assert.match(container.querySelector("main")?.textContent ?? "", /This page could not load/);
  assert.equal(frames, 1);
});
