/** The one wallet behind these trades; null when there are several or one is unknown, so no wallet lends the mark its colour. */
export const onlyWallet = (fills: readonly Readonly<{ trader?: string | null }>[]) => fills.every(fill => fill.trader === fills[0].trader) ? fills[0].trader : null;
