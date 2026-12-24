// Download code only. No quote, session read, wallet prompt or signature until a real trade.
export function loadTrade() {
  return Promise.all([import("./trade-send"), import("../commit/commit-signers"), import("@mysten/sui/grpc"), import("../trades/trade-flow")]);
}

export function loadSellAll() {
  return Promise.all([import("./sell-all-send"), import("../commit/commit-signers"), import("@mysten/sui/grpc")]);
}

export function warmTrade() {
  void loadTrade().catch(() => undefined);
}
