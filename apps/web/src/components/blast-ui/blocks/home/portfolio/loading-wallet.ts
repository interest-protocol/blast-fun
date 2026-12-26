import type { PortfolioWalletProps } from "./PortfolioWallet.tsx";

/** The wallet before anything is read. */
export const LOADING_WALLET: PortfolioWalletProps = Object.freeze({ total: null, today: null, balances: [], holdingsPending: true, loading: true });
