"use client";

import { createContext, useContext } from "react";
import { isWholeSuiAddressInput } from "@blast/core/lib/sui/ids.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { FunnelIcon } from "../../Icons.tsx";
import { HoverTip } from "../../kit/HoverTip.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";

export const InspectWallet = createContext<{
  address: string;
  select: (address: string, name: string) => void;
} | null>(null);

export function WalletFilter({ address, label = false, name = "" }: Readonly<{ address?: string | null; label?: boolean; name?: string }>) {
  const inspect = useContext(InspectWallet);
  if (!inspect || !address || !isWholeSuiAddressInput(address)) return null;
  const selected = inspect.address === address.toLowerCase();
  const action = selected ? "Clear wallet filter" : "Filter by wallet";
  const title = action + " · " + (name || shortAddress(address));
  const icon = <FunnelIcon size={16} active={selected} />;
  const select = () => inspect.select(address.toLowerCase(), name);
  return label ? <KitButton variant="text" size="sm" icon={icon} onClick={select}>{action}</KitButton> :
    <HoverTip say={action} hint={name || shortAddress(address)}>
      <IconButton data-wallet-filter="" tone="plain" size="xs" aria-label={title} aria-pressed={selected} onClick={select}>{icon}</IconButton>
    </HoverTip>;
}
