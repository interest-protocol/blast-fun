import type { PayCoin } from "../../kit/icons-coin.tsx";

/** On a presale the press opens its form, where any coin can pay: the words say join, never buy and never top up. */
export function presaleQuickBuyText({ amount, coin }: Readonly<{ amount: string | null; coin: PayCoin }>, name?: string): string {
  const presale = name ? `the ${name} presale` : "the presale";
  return amount ? `Join ${presale} with ${amount} ${coin}` : `Set an amount to join ${presale}`;
}
