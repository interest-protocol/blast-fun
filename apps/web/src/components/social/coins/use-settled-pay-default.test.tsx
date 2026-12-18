import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import type { WalletCoinView } from "./coin-model";
import { useSettledPayDefault } from "./use-settled-pay-default";

const view = (coinType: string, symbol: string): WalletCoinView => ({ key: symbol.toLowerCase(), coinType, symbol, name: symbol, decimals: 9, atoms: 1n, amount: 0, price: 1, value: null, iconUrl: null, round: true, presale: null });
const SUI = view(SUI_COIN_TYPE, "SUI");
const USDC = view(USDC_COIN_TYPE, "USDC");

test("the default pay coin settles once, keeps the ticket's coin when typed first, and decides again for a new account", async () => {
  const dom = new JSDOM('<div id="mount"></div>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.getElementById("mount")!);
  function Subject({ decided, editing, identity }: Readonly<{ decided: WalletCoinView | null | undefined; editing: boolean; identity: string }>) {
    const result = useSettledPayDefault(decided, editing, identity);
    return <output>{result.settled ? `settled:${result.coin?.symbol ?? "own"}` : "pending"}</output>;
  }
  const shown = () => document.querySelector("output")!.textContent;
  const render = async (decided: WalletCoinView | null | undefined, editing = false, identity = "A") => {
    await act(async () => root.render(<Subject decided={decided} editing={editing} identity={identity} />));
  };
  try {
    await render(undefined);
    assert.equal(shown(), "pending");
    await render(SUI);
    assert.equal(shown(), "settled:SUI");
    await render(USDC);
    assert.equal(shown(), "settled:SUI", "a later read or poll never changes it");
    await render(null);
    assert.equal(shown(), "settled:SUI");
    await render(undefined, false, "B");
    assert.equal(shown(), "pending", "another account decides again");
    await render(SUI, true, "B");
    assert.equal(shown(), "settled:own", "an amount typed before it was known keeps the ticket's own coin");
    await render(SUI, false, "B");
    assert.equal(shown(), "settled:own");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});
