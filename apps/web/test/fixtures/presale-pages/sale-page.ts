import type { TestContext } from "node:test";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { act, createElement, type ReactNode } from "react";

import { FIXTURE_NOW } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { installTestDom } from "../social/test-dom.ts";

const router = { bfcacheId: "test", push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {}, hmrRefresh() {} };

/** A page inside the app, whose sign-in buttons need its router. */
export const inApp = (node: ReactNode) => createElement(AppRouterContext, { value: router }, node);

/** A presale's page in a browser at the fixtures' time, with no server behind it, and a press that opens one of its rows by its name. */
export async function openSalePage(t: TestContext, node: ReactNode) {
  const { document, window } = installTestDom();
  const { createRoot } = await import("react-dom/client");
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  t.mock.method(Date, "now", () => FIXTURE_NOW);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(inApp(node)));
  const open = async (title: string) => {
    const row = [...container.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")].find((button) => button.textContent!.startsWith(title));
    await act(async () => row?.click());
    return row;
  };
  return { container, open, window };
}
