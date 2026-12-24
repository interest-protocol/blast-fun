import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import type { ReactNode } from "react";

import { installTestDom, waitFor } from "../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act, Component } = await import("react");
const { createRoot } = await import("react-dom/client");

// `next/font` exists only in the bundler; the page needs its class names, not the files.
const fonts = "const font = () => ({ variable: 'font' }); export { font as Geist, font as Geist_Mono, font as Bricolage_Grotesque }; export default font;";

// The bundler gives every page under `app/` this one; the bare name is the older router's, which draws a failed load itself.
registerHooks({ resolve: (specifier, context, next) => next(specifier === "next/dynamic" ? "next/dist/shared/lib/app-dynamic.js" : specifier, context) });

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

test("a frame that cannot load hands the page to the error page above, not to a blank one", async (t) => {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.endsWith("/PublicPage.tsx")) throw new Error("connection lost");
      return next(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  t.mock.method(console, "error", () => {});
  // Its own copy of the page: the first test's has its frame already.
  const { default: RootError }: typeof import("./error.tsx") = await import(`${"./error.tsx"}?offline=.tsx`);
  class Above extends Component<{ children: ReactNode }, { failed: boolean }> {
    override state = { failed: false };
    static getDerivedStateFromError() { return { failed: true }; }
    override render() { return this.state.failed ? "the global error page" : this.props.children; }
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(() => act(() => root.unmount()));
  await act(async () => root.render(<Above><RootError error={new Error("broken")} retry={() => {}} /></Above>));
  await waitFor(() => container.textContent === "the global error page", "the page above");
});

test("the message and its two ways on stand there while the frame is on its way", async (t) => {
  let arrive!: () => void;
  Object.assign(globalThis, { frameArrives: new Promise<void>((resolve) => { arrive = resolve; }) });
  const slow = "await globalThis.frameArrives; export const PublicPage = ({ children }) => ['the frame', children];";
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.endsWith("/PublicPage.tsx")) return { url: `data:text/javascript,${encodeURIComponent(slow)}`, shortCircuit: true };
      return next(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  const { default: RootError }: typeof import("./error.tsx") = await import(`${"./error.tsx"}?slow=.tsx`);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(() => act(() => root.unmount()));
  await act(async () => root.render(<RootError error={new Error("broken")} retry={() => {}} />));
  const shown = () => [container.querySelector("[data-blast-ui] h1")?.textContent, ...Array.from(container.querySelectorAll("main :is(a, button)"), (control) => control.textContent)];
  assert.deepEqual(shown(), ["This page could not load", "Try again", "Back to Home"]);
  await act(async () => arrive());
  await waitFor(() => container.textContent?.startsWith("the frame"), "the frame");
  assert.equal(container.querySelectorAll("main").length, 1, "the message is there once");
});
