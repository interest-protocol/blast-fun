import { ownTrades, pressedTrades } from "../../../src/components/blast-feel/trade-show.ts";

/** Leaves no trade on any coin, for the next test. */
export function forgetTrades(): void {
  pressedTrades.setState(new Map(), true);
  ownTrades.setState(new Map(), true);
}
