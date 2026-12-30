import type { CurvePayment } from "../../../../src/components/launchpad/trade/CurvePayment.tsx";

/** Paying with the curve's own quote coin. */
export const NO_PAYMENT: CurvePayment = {
  control: null, details: [],
  fees: [], notice: null, block: null, reread: null, ready: true,
  payment: undefined, funding: undefined, payAsset: null, payBalance: undefined,
};
