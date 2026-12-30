import { createContext, useContext } from "react";
import { isWholeSuiAddressInput } from "@blast/core/lib/sui/ids.ts";

export const InspectWallet = createContext<{
  address: string;
  select: (address: string, name: string) => void;
} | null>(null);

export function useWalletFilter(address?: string | null) {
  const inspect = useContext(InspectWallet);
  return address && isWholeSuiAddressInput(address) ? inspect : null;
}
