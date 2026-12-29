import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DesktopHeader, DesktopMoney } = await import("./DesktopHeader.tsx");

/** Another component than the header's own stand-in, as the shell's money is. */
const Money = () => <DesktopMoney />;

test("Launch keeps the keyboard's place when the money beside it arrives, and takes it from nothing else", async (t) => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  const launch = () => host.querySelector<HTMLElement>("[data-header-launch]")!;
  const show = (money?: React.ReactNode) => act(async () => root.render(<DesktopHeader account={null} accountState="loading" buy={null} money={money} />));

  await show();
  const waiting = launch();
  waiting.focus();
  await show(<Money />);
  assert.notEqual(launch(), waiting);
  assert.equal(document.activeElement, launch());

  await act(async () => root.render(null));
  await show();
  assert.equal(document.activeElement, document.body);
});
