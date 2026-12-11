import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { PRESET_DEFAULT_PREFS, PRESET_PREFS_COOKIE, parsePresetPrefs, type PresetPrefs } from "#web/components/blast-ui/preset-prefs.ts";
import { PresetPrefsProvider, usePresetPrefs, type PresetStore } from "#web/components/blast-ui/use-preset-prefs.tsx";

import { presetHandlers } from "./shell-header-money.tsx";

const COOKIE_VALUE = new RegExp(`${PRESET_PREFS_COOKIE.replace(/\./g, "\\.")}=([^;]*)`);

/** A tab carrying the shell's preset, with a probe holding the store the header's controls write through. */
function freshTab() {
  const dom = new JSDOM("<div id=\"mount\"></div>", { url: "https://blast.test/", pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const view = { seen: PRESET_DEFAULT_PREFS as PresetPrefs, update: (() => {}) as PresetStore[1] };
  function Probe() {
    [view.seen, view.update] = usePresetPrefs();
    return null;
  }
  const root = createRoot(dom.window.document.getElementById("mount")!);
  return {
    view,
    stored: () => parsePresetPrefs(dom.window.document.cookie.match(COOKIE_VALUE)?.[1]),
    render: (initial: PresetPrefs) => act(async () => root.render(<PresetPrefsProvider initial={initial}><Probe /></PresetPrefsProvider>)),
    close: async () => { await act(async () => root.unmount()); },
  };
}

test("two changes in one press both hold: the pay coin and the slippage", async () => {
  const tab = freshTab();
  try {
    await tab.render(PRESET_DEFAULT_PREFS);
    const change = presetHandlers(tab.view.update);
    // One press of the Preset can move two things. Each change is asked for against the prefs as they
    // land, so neither undoes the other -- a handler built on this render's copy would lose the first.
    await act(async () => {
      change.onPay("USDC");
      change.onSlippage("3");
    });
    assert.equal(tab.view.seen.pay, "usdc");
    assert.equal(tab.view.seen.slippageBps, 300);
    assert.equal(tab.stored().pay, "usdc");
    assert.equal(tab.stored().slippageBps, 300);
  } finally {
    await tab.close();
  }
});

test("switching the pay coin brings that coin's own amount, not the one on screen", async () => {
  const tab = freshTab();
  try {
    await tab.render(PRESET_DEFAULT_PREFS);
    const change = presetHandlers(tab.view.update);
    await act(async () => change.onAmount("7"));
    await act(async () => change.onPay("USDC"));
    // SUI's figure was the one being edited; USDC keeps its own rather than inheriting 7.
    assert.equal(tab.view.seen.amount, PRESET_DEFAULT_PREFS.amounts.usdc);
    assert.equal(tab.view.seen.amounts.sui, "7");
    await act(async () => change.onPay("SUI"));
    assert.equal(tab.view.seen.amount, "7");
  } finally {
    await tab.close();
  }
});

test("slippage is read as a percentage and kept in basis points", async () => {
  const tab = freshTab();
  try {
    await tab.render(PRESET_DEFAULT_PREFS);
    const change = presetHandlers(tab.view.update);
    await act(async () => change.onSlippage("0.5"));
    assert.equal(tab.view.seen.slippageBps, 50);
  } finally {
    await tab.close();
  }
});
