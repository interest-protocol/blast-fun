import assert from "node:assert/strict";
import { test } from "node:test";
import { act } from "react";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { coinTabTitle, useCoinTabTitle } from "./tab-title.ts";

test("a coin tab names the ticker, then the short market cap", () => {
  assert.equal(coinTabTitle("QSUI", "1234567.89"), "QSUI $1.23M · Blast");
  assert.equal(coinTabTitle("QSUI", "84200"), "QSUI $84.2K · Blast");
});

function Tab({ symbol, cap }: Readonly<{ symbol: string; cap: string | null }>) {
  useCoinTabTitle(symbol, cap);
  return null;
}

test("the tab follows the live cap, holds it while a price is read and gives the title back", async () => {
  const { document } = installTestDom();
  const { createRoot } = await import("react-dom/client");
  document.title = "QSUI · Blast";
  const root = createRoot(document.createElement("div"));

  await act(async () => root.render(<Tab symbol="QSUI" cap={null} />));
  assert.equal(document.title, "QSUI · Blast", "no cap yet: the served title stays");
  await act(async () => root.render(<Tab symbol="QSUI" cap="1200000" />));
  assert.equal(document.title, "QSUI $1.2M · Blast");
  await act(async () => root.render(<Tab symbol="QSUI" cap="1350000" />));
  assert.equal(document.title, "QSUI $1.35M · Blast");
  await act(async () => root.render(<Tab symbol="QSUI" cap={null} />));
  assert.equal(document.title, "QSUI $1.35M · Blast", "the last cap holds while a newer price is read");
  await act(async () => root.render(<Tab symbol="FROG" cap={null} />));
  assert.equal(document.title, "QSUI · Blast", "another coin never shows this coin's cap");

  await act(async () => root.render(<Tab symbol="FROG" cap="84200" />));
  document.title = "Home · Blast";
  await act(async () => root.unmount());
  assert.equal(document.title, "Home · Blast", "a title the next page set is left alone");
});
