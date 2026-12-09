import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, recordAnimations, testEvent, type TestElement } from "../../../../test/fixtures/social/test-dom.ts";
import type { UnlinkAttempt } from "./use-unlink-wallet";

/**
 * The unlink sheet. A wallet linked before Blast stored its app has no app
 * name, so the sheet asks which app holds it instead of a dead-end "Unlink"
 * the server can never verify. Once the wallet has signed and the request is
 * sending, the sheet stays put: Escape and Cancel cannot hide a live unlink.
 */

const { document } = installTestDom();
const motion = recordAnimations();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { UnlinkWalletSheet } = await import("./UnlinkWalletSheet");

const ADDRESS = `0x51c0ffee${"00".repeat(24)}1829e4d2`;

type Calls = { apps: (string | undefined)[]; attempts: UnlinkAttempt[]; resolves: ((failure: string | null) => void)[]; closes: number };

async function mount(t: TestContext, props: Readonly<{ app: string | null; name: string }>) {
  const calls: Calls = { apps: [], attempts: [], resolves: [], closes: 0 };
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  await act(async () =>
    root.render(
      <UnlinkWalletSheet
        address={ADDRESS}
        app={props.app}
        callsign="degen"
        closesAccount={false}
        deleteAccount={false}
        name={props.name}
        onClose={() => void calls.closes++}
        onConfirm={(app, attempt) => {
          calls.apps.push(app);
          calls.attempts.push(attempt);
          return new Promise<string | null>((resolve) => void calls.resolves.push(resolve));
        }}
      />,
    ),
  );
  await settle();
  const unmount = async () => {
    await act(async () => root.unmount());
    container.parentNode?.removeChild(container);
  };
  t.after(unmount);
  return { calls, unmount };
}

const sheet = () => document.querySelector<HTMLElement>('[role="dialog"]') as TestElement | null;
const buttons = () => [...(sheet()?.querySelectorAll<HTMLElement>("button") ?? [])] as TestElement[];
const button = (label: string) => buttons().find((element) => element.textContent.trim() === label) ?? null;

async function click(element: TestElement | null): Promise<void> {
  assert.ok(element !== null, "the control is on the page");
  element.focus();
  await act(async () => element.click());
}

async function escape(): Promise<void> {
  const target = document.activeElement ?? document.body;
  await act(async () => void target.dispatchEvent(testEvent("keydown", { key: "Escape", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false })));
}

async function settle(): Promise<void> {
  await act(async () => motion.finishAll());
}

test("a wallet with no app: the sheet asks which app holds it, with no dead-end Unlink", async (t) => {
  const { calls } = await mount(t, { app: null, name: "External wallet" });
  const text = sheet()!.textContent;
  assert.match(text, /Unlink wallet\?/);
  assert.match(text, /Pick the app that holds it\./);
  assert.doesNotMatch(text, /asks for one signature/);
  assert.equal(button("Unlink wallet"), null, "no danger button until an app is picked");

  await click(sheet()!.querySelector<HTMLElement>("button.wallet") as TestElement);
  assert.equal(calls.apps.length, 1);
  assert.equal(typeof calls.apps[0], "string", "the picked app's name reaches the unlink");
});

test("a wallet with its app: one Unlink, and the name never reads 'wallet wallet'", async (t) => {
  await mount(t, { app: "Phantom wallet", name: "Phantom wallet" });
  const text = sheet()!.textContent;
  assert.match(text, /Unlink Phantom wallet\?/);
  assert.doesNotMatch(text, /wallet wallet/);
  assert.match(text, /Phantom wallet asks for one signature, with no gas\./);
  assert.ok(button("Unlink wallet"));
  assert.equal(sheet()!.querySelector("button.wallet"), null, "no picker when the app is known");
});

test("Escape before the wallet signs cancels the attempt and closes", async (t) => {
  const { calls } = await mount(t, { app: "Slush", name: "Slush" });
  await click(button("Unlink wallet"));
  assert.equal(calls.attempts.length, 1);
  await escape();
  assert.equal(calls.attempts[0]!.cancelled, true, "a late wallet reply starts nothing");
  await act(async () => calls.resolves[0]!(null));
  await settle();
  assert.equal(calls.closes, 1);
});

test("once the unlink is sending, Escape and Cancel cannot hide it", async (t) => {
  const { calls } = await mount(t, { app: null, name: "External wallet" });
  await click(sheet()!.querySelector<HTMLElement>("button.wallet") as TestElement);
  await act(async () => {
    calls.attempts[0]!.sending = true;
    calls.attempts[0]!.onSend?.();
  });
  assert.equal((button("Cancel") as HTMLButtonElement | null)?.disabled, true);
  const busy = sheet()!.querySelector<HTMLElement>("button[aria-busy=true]");
  assert.ok(busy, "the picked app shows it is working");
  assert.match(busy.textContent + (busy.getAttribute("aria-label") ?? ""), /Unlinking wallet/);

  await escape();
  await settle();
  assert.ok(sheet(), "still open while sending");
  assert.equal(calls.attempts[0]!.cancelled, false);

  await act(async () => calls.resolves[0]!(null));
  await settle();
  assert.equal(calls.closes, 1, "it closes once the unlink lands");
});

test("leaving the page mid-attempt cancels a request that has not started sending", async (t) => {
  const { calls, unmount } = await mount(t, { app: "Slush", name: "Slush" });
  await click(button("Unlink wallet"));
  await unmount();
  assert.equal(calls.attempts[0]!.cancelled, true);
});
