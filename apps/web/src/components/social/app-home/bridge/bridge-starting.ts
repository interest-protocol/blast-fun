import type { BridgePanelView, BridgeViewActions } from "#web/components/blast-ui/blocks/home/bridge/BridgeView.tsx";

import type { BridgeChain } from "../../bridge/bridge-config.ts";
import { CHAINS, DESTINATIONS } from "../../bridge/bridge-model.ts";
import { formStep } from "./bridge-view.ts";

const noop = () => undefined;

/** Actions for a panel that is not live yet: nothing to press but a retry. */
export const BRIDGE_IDLE: BridgeViewActions = {
  onBack: noop, onChain: noop, onQuery: noop, onPick: noop, onWallet: noop, onAmount: noop, onMax: noop,
  onPickPay: noop, onPickGet: noop, onFlip: noop, onPress: noop, onCancel: noop, onDetails: noop, onRecent: noop, onStatusButton: noop,
};

/** Loading: the code or Privy is on its way. Failed: the code did not load (the button retries). Privy: wallets did not start. Off: bridging is switched off here. */
export type BridgeStarting = "loading" | "failed" | "privy" | "off";

const LINES: Readonly<Record<BridgeStarting, string>> = {
  loading: "",
  failed: "Bridge didn’t load.",
  privy: "Wallets didn’t start. Close and open again.",
  off: "Bridge is off here. Deposit on Sui instead.",
};

/**
 * Base's form, its first coin, before the live panel is ready: the same frame, so nothing moves when
 * it arrives. The amount is empty here and in the panel that replaces it, so both are the short
 * frame and the button stays where it is, whether or not an outside wallet is remembered.
 */
export function bridgeStartingView(state: BridgeStarting): BridgePanelView {
  const chain: BridgeChain = "base";
  const [native] = CHAINS[chain].tokens;
  return {
    ...formStep({
      into: true,
      chain,
      pay: { symbol: native.symbol, logo: native.logo, chain },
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
      line: { text: LINES[state], err: state !== "loading" },
      action: { label: state === "failed" ? "Try again" : `Connect ${CHAINS[chain].label} wallet`, off: state !== "failed", busy: state === "loading" },
      locked: true,
      flipOff: true,
      details: null,
      detailsOpen: false,
      recent: [],
    }),
    announce: "",
  };
}
