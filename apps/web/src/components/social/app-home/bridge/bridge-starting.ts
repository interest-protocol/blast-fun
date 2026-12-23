import type { BridgeMainAction, BridgePanelView, BridgeViewActions } from "#web/components/blast-ui/blocks/home/bridge/BridgeView.tsx";

import type { BridgeChain } from "../../bridge/bridge-config.ts";
import { CHAINS, DESTINATIONS } from "../../bridge/bridge-model.ts";
import { formStep } from "./bridge-view.ts";

const noop = () => undefined;

/** Actions for a panel that is not live yet. */
export const BRIDGE_IDLE: BridgeViewActions = {
  onBack: noop, onChain: noop, onQuery: noop, onPick: noop, onWallet: noop, onAmount: noop, onMax: noop,
  onPickPay: noop, onPickGet: noop, onFlip: noop, onCancel: noop, onDetails: noop, onRecent: noop, onStatusButton: noop,
};

/** Loading: the code or Privy is on its way. Failed: the code did not load (the button retries). Privy: wallets did not start. Off: bridging is switched off here. */
export type BridgeStarting = "loading" | "failed" | "privy" | "off";

/** What the button says until the panel is live. `retry` loads a failed panel again. */
function startingButton(state: BridgeStarting, retry: () => void): BridgeMainAction {
  const button = { verb: "Bridge", onPress: noop };
  switch (state) {
    case "loading":
      return { ...button, verb: `Connect ${CHAINS[CHAIN].label} wallet`, waiting: "Loading Bridge" };
    case "failed":
      return { ...button, block: { reason: "Bridge didn’t load. Try again", fix: retry } };
    case "privy":
      return { ...button, block: { reason: "Close Bridge and open it again", tone: "wrong" } };
    case "off":
      return { ...button, block: { reason: "Bridge is off here", tone: "wrong" } };
  }
}

const LINES: Readonly<Record<BridgeStarting, string>> = {
  loading: "",
  failed: "",
  privy: "Wallets didn’t start.",
  off: "Deposit on Sui instead.",
};

const CHAIN: BridgeChain = "base";

/**
 * Base's form, its first coin, before the live panel is ready: the same frame, so nothing moves when
 * it arrives. The amount is empty here and in the panel that replaces it, so both are the short
 * frame and the button stays where it is, whether or not an outside wallet is remembered.
 */
export function bridgeStartingView(state: BridgeStarting, retry: () => void = noop): BridgePanelView {
  const [native] = CHAINS[CHAIN].tokens;
  return {
    ...formStep({
      into: true,
      chain: CHAIN,
      pay: { symbol: native.symbol, logo: native.logo, chain: CHAIN },
      get: { symbol: "SUI", logo: DESTINATIONS[0].logo, chain: "sui" },
      amount: "",
      balance: null,
      max: false,
      invalid: false,
      payUsd: null,
      out: null,
      outUsd: null,
      quoting: false,
    fees: true,
      wallet: null,
      route: null,
      line: { text: LINES[state], err: state === "privy" },
      action: startingButton(state, retry),
      locked: true,
      flipOff: true,
      coinsLocked: true,
      details: null,
      detailsOpen: false,
      recent: [],
    }),
    announce: "",
  };
}
