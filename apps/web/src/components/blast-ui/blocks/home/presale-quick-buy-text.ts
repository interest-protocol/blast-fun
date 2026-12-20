import type { PayCoin } from "../../kit/icons-coin.tsx";

export function presaleQuickBuyText(
  { amount, coin, enough }: Readonly<{ amount: string | null; coin: PayCoin; enough: boolean }>,
  name?: string,
): string {
  const presale = name ? `the ${name} presale` : "the presale";
  if (!amount) return `Set an amount to join ${presale}`;
  if (enough) return `Buy ${amount} ${coin} · Review ${presale}`;
  const join = name ? `join ${presale}` : "join";
  return `Top up ${coin} to ${join} with ${amount} ${coin}`;
}
