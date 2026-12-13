import assert from "node:assert/strict";
import test from "node:test";
import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { installTestDom, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { LaunchCard } = await import("./LaunchCard");
const { initialLaunchState, issuesOf, launchStore } = await import("./launch-store");

test("link editing keeps a single field frame and pair search reaches the 50th coin", async (t) => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const quotes = [CREATE_SUI_QUOTE_TYPE, ...Array.from({ length: 49 }, (_, i) => `0x1::test::COIN${i + 2}`)];
  const rules = {
    meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50, protocol_meme_bps: 250, protocol_quote_bps: 150,
    creation_fee: "0", protocol_fee_share_bps: 6_500, pool_fee_meme_bps: 5_000, pool_fee_quote_bps: 1_500,
    quotes, cetus_tiers: {}, bluefin_options: { status: "ready" as const, min_tick: -443_636, max_tick: 443_636 },
  };
  const state = { ...initialLaunchState({ rules, publish: { available: true, reasons: [] } }), phase: "ready" as const };
  launchStore.reset(state);
  await act(async () => root.render(<LaunchCard form={{ state, issues: issuesOf(state), rules }} onLogo={() => undefined} />));
  const press = async (label: string) => act(async () => {
    [...document.querySelectorAll("button")].find((button) => button.textContent === label)!.click();
  });
  for (const label of ["X", "Telegram", "Site"]) {
    await press(label);
    const field = document.querySelector<HTMLInputElement>(`input[aria-label="${label} link"]`)!;
    await waitFor(() => field && document.activeElement === field, "the link editor receives focus", 2000);
    assert.ok(field.closest("[data-ui-field]"));
    await press("Done");
  }
  await press("More");
  const search = document.querySelector<HTMLInputElement>('[aria-label="Search coins"]')!;
  assert.ok(search.closest('[role="dialog"]'));
  await act(async () => {
    setInputValue(search, "coin50");
    search.dispatchEvent(testEvent("input"));
  });
  assert.doesNotMatch(search.closest('[role="dialog"]')!.textContent!, /COIN49/);
  await press("COIN50");
  assert.equal(launchStore.get().draft.quote_type, quotes.at(-1));
});
