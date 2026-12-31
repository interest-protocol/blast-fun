// Download code only. No quote, session read, wallet prompt or signature until a real trade.
export function loadSigning() {
  return Promise.all([import("../commit/commit-signers"), import("@mysten/sui/grpc")]);
}

export function loadTrade() {
  return Promise.all([import("./trade-send"), loadSigning(), import("../trades/trade-flow")]);
}

export function loadLook() {
  return Promise.all([import("./sent-trade-check"), import("@mysten/sui/grpc")]);
}

export function loadPrices() {
  return import("../app-home/quick-price.ts");
}

export function loadResume() {
  return import("./resume-sent.ts");
}

/** Everything a one-tap trade runs on. */
export function warmQuickTrade() {
  void Promise.all([loadPrices(), import("./batch-send.ts"), loadSigning()]).catch(() => undefined);
}
