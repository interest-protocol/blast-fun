/*
 * Home's portfolio, for the screens: `usePortfolio` gives the dock's portfolio and sheet (desktop),
 * the wallet sheet's money (phone), the live summary both read, the sell runner and open/toggle.
 * `PortfolioWallet` renders the phone wallet sheet's money around the wallet's own funding row.
 */
export { usePortfolio, type Portfolio, type PortfolioFunds, type PortfolioInput } from "./use-portfolio";
export { PortfolioWallet, type PortfolioWalletProps } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioWallet.tsx";
