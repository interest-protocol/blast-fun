/**
 * How anything that changes a position (a sale closing funded, §19; a trade, commit, claim or deposit) asks for the
 * viewer's portfolios to be read again. Outside a shell it does nothing.
 */
export type ShellPortfolio = Readonly<{ refresh: () => void }>;

export const NO_SHELL_PORTFOLIO: ShellPortfolio = Object.freeze({ refresh: () => undefined });
