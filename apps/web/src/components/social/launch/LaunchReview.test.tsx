import assert from "node:assert/strict";
import test from "node:test";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import { LAUNCH_PUBLISH_STEPS } from "@blast/core/web/contracts/launch.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { handClock } from "../../../../test/fixtures/workspace/live-clock.ts";

const dom = installTestDom();
// jsdom has no AnimationEvent constructor; React otherwise uses a vendor event.
Object.defineProperty(dom.window, "AnimationEvent", { value: dom.window.Event });
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");
const { LaunchAside, LaunchSheet } = await import("./LaunchReview");
const { initialLaunchState, launchPublishAction, launchStore } = await import("./launch-store");
type LaunchState = import("./launch-store").LaunchState;

const RULES: LaunchRules = {
  meme_decimals: [6, 9],
  quote_fee_bps: 100,
  meme_fee_bps: 50,
  protocol_meme_bps: 250,
  protocol_quote_bps: 150,
  creation_fee: "1000000000",
  protocol_fee_share_bps: 6_500,
  pool_fee_meme_bps: 5_000,
  pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE],
  cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]] },
  bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};

function review(change: Partial<LaunchState> = {}): LaunchState {
  const base = initialLaunchState({ rules: RULES, publish: { available: true, reasons: [] } });
  return { ...base, selfAddress: "0x" + "a".repeat(64), phase: "ready", step: "review", draftId: "00000000-0000-4000-8000-000000000101", version: 2, logoUrl: "https://blob.example/pip.webp", draft: { ...base.draft, virtual_quote: 1_694, graduation_target: 4_800, name: "Pip", symbol: "PIP" }, amountsFor: null, ...change };
}

/** Review's Launch on the page, with a count of launches the page ran. */
async function mountLaunch(t: import("node:test").TestContext) {
  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.append(container);
  const root = createRoot(container);
  const sent = { launches: 0 };
  const launch = () => {
    sent.launches += 1;
  };
  launchPublishAction.set(launch);
  const render = (state: LaunchState) => act(async () => root.render(<LaunchAside placement="page" state={state} />));
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    launchPublishAction.set(null);
  });
  const button = () => container.querySelector<HTMLButtonElement>("[data-launch]")!;
  return { container, sent, render, button };
}

test("Launch: the money sentence sits right above Launch; one press starts the launch immediately", async (t) => {
  const screen = await mountLaunch(t);
  const state = review();
  await screen.render(state);
  const cost = screen.container.querySelector(".cr-cost");
  assert.equal(cost?.textContent, "You pay a 1\u00a0SUI creation fee. Launching locks the curve and pool.");
  assert.equal(cost?.nextElementSibling, screen.button(), "the sentence is directly above Launch");
  await act(async () => screen.button().click());
  assert.equal(screen.sent.launches, 1);
});

test("Launch: the ticker in the money sentence takes the shared class, so a long one wraps inside the rail", async (t) => {
  const screen = await mountLaunch(t);
  const base = review();
  await screen.render(review({ draft: { ...base.draft, first_buy: 1 } }));
  const cost = screen.container.querySelector(".cr-cost")!;
  assert.match(cost.textContent!, /and get at least .+\u00a0PIP\. Launching locks the curve and pool\.$/);
  assert.deepEqual([...cost.querySelectorAll(".ticker")].map((node) => node.textContent), ["PIP"]);
});

test("the launch sheet shows progress and wallet prompts only: no second Launch and no money sentence", () => {
  const state = review({ sheetOpen: true, publishStep: LAUNCH_PUBLISH_STEPS[0]! });
  const running = renderToStaticMarkup(<LaunchSheet onLaunch={() => undefined} state={state} />);
  assert.doesNotMatch(running, />Launch</);
  assert.doesNotMatch(running, /You pay/);
  assert.match(running, /Follow your wallet’s prompts/);
  const failed = renderToStaticMarkup(<LaunchSheet onLaunch={() => undefined} state={{ ...state, publishError: "Rejected in the wallet." }} />);
  assert.match(failed, />Resume launching</);
  assert.match(failed, /class="cr-launch-error[^"]*" role="alert"/);
  // A no in the wallet pauses calmly: a status, not an alert, and Resume stays.
  const cancelled = renderToStaticMarkup(<LaunchSheet onLaunch={() => undefined} state={{ ...state, publishError: "Launch cancelled. Nothing was sent.", publishCancelled: true }} />);
  assert.match(cancelled, />Resume launching</);
  assert.match(cancelled, /class="cr-launch-error[^"]*" role="status"/);
  assert.doesNotMatch(cancelled, /role="alert"/);
});

test("Launch and Resume explain a missing publishing wallet until it is verified", async (t) => {
  const page = await mountLaunch(t);
  await page.render(review({ selfAddress: null }));
  const launch = page.container.querySelector<HTMLButtonElement>("[data-launch]")!;
  assert.ok(launch.disabled);
  assert.equal(page.container.querySelector(".cr-note")?.textContent, "Verify your selected wallet to launch.");
  const paused = review({ selfAddress: null, sheetOpen: true, publishError: "Request expired.", publishStep: "publish_coin" });
  const sheet = (state: LaunchState) => renderToStaticMarkup(<LaunchSheet onLaunch={() => undefined} state={state} />);
  assert.match(sheet(paused), /Verify your selected wallet to resume launching/);
  assert.match(sheet(paused), /Request expired/);
  assert.doesNotMatch(sheet({ ...paused, selfAddress: review().selfAddress }), /Verify your selected wallet/);
});

test("the gas sheet copies the full launching address and resumes the same draft", async (t) => {
  const address = `0x${"b7".repeat(32)}`;
  const state = review({ selfAddress: address, sheetOpen: true, publishStep: "publish_coin",
    deposit: { address, title: "Deposit 1.98 SUI", quoted: true }, publishError: "You have 0.02 SUI. You need 2 SUI for the launch gas reserve. Code: insufficient_gas." });
  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  let copied = "";
  let retries = 0;
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { copied = value; } } });
  t.after(() => Reflect.deleteProperty(navigator, "clipboard"));
  await act(async () => root.render(<LaunchSheet state={state} onLaunch={() => retries++} />));
  assert.equal(container.querySelector("h2")?.textContent, "Deposit 1.98 SUI");
  assert.match(container.textContent ?? "", /Scan to deposit SUI on the Sui network/);
  // Every error shown keeps its code, on its own quieter line.
  assert.match(container.querySelector(".err-code")?.textContent ?? "", /insufficient_gas/);
  assert.ok(container.querySelector('svg[aria-label="Deposit address QR code"]'));
  const copy = container.querySelector<HTMLButtonElement>('[title="Copy deposit address"]');
  assert.ok(copy);
  await act(async () => copy.click());
  assert.equal(copied, address);
  const resume = [...container.querySelectorAll("button")].find((button) => button.textContent === "Resume launching");
  assert.ok(resume);
  resume.focus();
  await act(async () => resume.click());
  assert.equal(retries, 1);
  await act(async () => root.render(<LaunchSheet state={{ ...state, deposit: null, publishError: null }} onLaunch={() => retries++} />));
  assert.equal(dom.document.activeElement, container.querySelector('[role="dialog"]'));
});

test("an unconfirmed pre-launch save does not claim progress was saved", () => {
  const state = review({ dirty: true, sheetOpen: true, publishStep: LAUNCH_PUBLISH_STEPS[0]!, publishError: "Your draft couldn’t save." });
  const paused = renderToStaticMarkup(<LaunchSheet onLaunch={() => undefined} state={state} />);
  assert.match(paused, />Resume launching</);
  assert.doesNotMatch(paused, /Your progress is saved/);
});

test("a conflict returns the creator from the signing sheet to their unsaved draft", async (t) => {
  const state = review({ saveConflict: true, sheetOpen: true, publishStep: LAUNCH_PUBLISH_STEPS[0]!, publishError: "Copy your edits before reloading." });
  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  let launches = 0;
  await act(async () => {
    launchStore.reset(state);
    root.render(<LaunchSheet onLaunch={() => launches++} state={state} />);
  });
  assert.doesNotMatch(container.textContent ?? "", /Resume launching|Your progress is saved/);
  const back = [...container.querySelectorAll("button")].find((button) => button.textContent === "Back to draft");
  assert.ok(back);
  await act(async () => {
    back.click();
    root.render(<LaunchSheet onLaunch={() => launches++} state={launchStore.get()} />);
  });
  assert.equal(launches, 0);
  assert.equal(launchStore.get().sheetOpen, false);
  assert.equal(launchStore.get().draft.name, "Pip");
});

test("a live confirmed launch plays the scene and flight before the success sheet; a restored launch does not replay", async (t) => {
  const { clock, advance } = handClock();
  t.mock.method(dom.window, "setTimeout", clock.after);
  t.mock.method(dom.window, "clearTimeout", clock.clear);
  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.append(container);
  let root = createRoot(container);
  const running = review({ sheetOpen: true, publishStep: "create_launch" });
  const done = { ...running, publishedLaunchId: `0x${"1".repeat(64)}` };
  const render = (state: LaunchState) => act(async () => root.render(<LaunchSheet onLaunch={() => undefined} state={state} />));
  const tick = (ms: number) => act(async () => { advance(ms); });
  try {
    await render(running);
    await render(done);
    assert.ok(container.querySelector(".cr-launch-scene"));
    assert.equal(container.querySelector(".cr-launch-flight"), null);
    assert.equal(container.querySelector('a[href^="/coin/"]'), null);
    await tick(1200);
    const rocket = container.querySelector<HTMLElement>(".cr-launch-rocket");
    assert.ok(rocket);
    await tick(6000);
    assert.equal(container.querySelector('a[href^="/coin/"]'), null, "the sheet waits for the rocket to land");
    await act(async () => { rocket.querySelector("img")!.dispatchEvent(new dom.window.Event("animationend", { bubbles: true })); });
    assert.equal(container.querySelector('a[href^="/coin/"]'), null, "an animation inside the rocket does not land it");
    await act(async () => { rocket.dispatchEvent(new dom.window.Event("animationend", { bubbles: true })); });
    assert.ok(container.querySelector('a[href^="/coin/"]'), "View coin shows as soon as the rocket lands");
    assert.ok(container.querySelector(".cr-launch-seal"), "the scene stays, sealed, above the confirmed steps");
    assert.ok(container.querySelector(".cr-launch-steps"));
    await render(running);
    await render(done);
    await tick(1200);
    assert.ok(container.querySelector(".cr-launch-flight"));
    await tick(9000);
    assert.ok(container.querySelector('a[href^="/coin/"]'), "a flight that never lands still releases the sheet");
    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(<LaunchSheet onLaunch={() => undefined} state={done} />));
    assert.ok(container.querySelector('a[href^="/coin/"]'));
    assert.equal(container.querySelector(".cr-launch-flight"), null, "a restored launch does not replay the flight");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test("the review shows a first buy at the precision the launch submits", async () => {
  const { launchAmount } = await import("./launch-format");
  assert.equal(launchAmount(1.2345), "1.2345", "never rounded to the field's 2 places");
  assert.equal(launchAmount(0.0001), "0.0001", "a tiny stored buy is not shown as 0");
  assert.equal(launchAmount(4_800), "4,800");
  assert.equal(launchAmount(0), "—");
});
