import assert from "node:assert/strict";
import { test } from "node:test";
import { act } from "react";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { setShellPref } from "#web/components/blast-ui/use-shell-prefs.ts";
import { coinTabTitle } from "./tab-title.ts";
import { useCoinTabTitle } from "./use-coin-tab-title.ts";

test("a coin tab names the ticker, then the short market cap", () => {
  assert.equal(coinTabTitle("QSUI"), "QSUI | Blast");
  assert.equal(coinTabTitle("QSUI", "1234567.89"), "QSUI $1.23M | Blast");
  assert.equal(coinTabTitle("QSUI", "84200"), "QSUI $84.2K | Blast");
  assert.equal(coinTabTitle("QSUI", "457.97"), "QSUI $457.97 | Blast");
  assert.equal(coinTabTitle("QSUI", "0.001"), "QSUI <$0.01 | Blast");
});

function Tab({ symbol, cap }: Readonly<{ symbol: string; cap: string | null }>) {
  useCoinTabTitle(symbol, cap);
  return null;
}

/** Lets the title observer's microtask run. */
const settle = () => act(async () => { await Promise.resolve(); });

async function mount(served: string) {
  const { document } = installTestDom();
  const { createRoot } = await import("react-dom/client");
  document.title = served;
  return { document, root: createRoot(document.createElement("div")) };
}

test("the tab follows the live cap, holds it while a price is read and gives the title back", async () => {
  const { document, root } = await mount("QSUI | Blast");

  await act(async () => root.render(<Tab symbol="QSUI" cap={null} />));
  assert.equal(document.title, "QSUI | Blast", "no cap yet: the served title stays");
  await act(async () => root.render(<Tab symbol="QSUI" cap="1200000" />));
  assert.equal(document.title, "QSUI $1.2M | Blast");
  await act(async () => root.render(<Tab symbol="QSUI" cap="1350000" />));
  assert.equal(document.title, "QSUI $1.35M | Blast");
  await act(async () => root.render(<Tab symbol="QSUI" cap={null} />));
  assert.equal(document.title, "QSUI $1.35M | Blast", "the last cap holds while a newer price is read");
  await act(async () => root.render(<Tab symbol="FROG" cap={null} />));
  assert.equal(document.title, "QSUI | Blast", "another coin never shows this coin's cap");

  await act(async () => root.render(<Tab symbol="QSUI" cap="1200000" />));
  await act(async () => root.unmount());
  assert.equal(document.title, "QSUI | Blast", "leaving gives the served title back");
});

test("a metadata title that lands after the cap is recorded and the cap wins again", async () => {
  const { document, root } = await mount("QSUI | Blast");
  await act(async () => root.render(<Tab symbol="FROG" cap="84200" />));
  document.title = "FROG | Blast";
  await settle();
  assert.equal(document.title, "FROG $84.2K | Blast");

  await act(async () => root.unmount());
  assert.equal(document.title, "FROG | Blast", "the later served title is the one given back");
});

test("a title the next page set is left alone", async () => {
  const { document, root } = await mount("FROG | Blast");
  await act(async () => root.render(<Tab symbol="FROG" cap="84200" />));
  document.title = "Home · Blast";
  await act(async () => root.unmount());
  assert.equal(document.title, "Home · Blast");
});

test("the cap, a public figure, stays in the tab while the viewer hides their balances", async (t) => {
  const { document, root } = await mount("QSUI | Blast");
  // The shell preferences live on the shell's root.
  document.body.setAttribute("data-blast-ui", "");
  t.after(async () => { setShellPref("amountsHidden", false); await act(async () => root.unmount()); });
  await act(async () => root.render(<Tab symbol="QSUI" cap="1200000" />));
  assert.equal(document.title, "QSUI $1.2M | Blast");
  await act(async () => setShellPref("amountsHidden", true));
  assert.equal(document.title, "QSUI $1.2M | Blast");
});
