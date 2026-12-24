/** The key-format code (Privy's Sui signer), loaded only for signing flows and for recovering a wallet. */
export const loadPrivyKey = () => import("#web/components/mission-control/privy-sui-wallet.ts");
export type PrivyKey = Awaited<ReturnType<typeof loadPrivyKey>>;
