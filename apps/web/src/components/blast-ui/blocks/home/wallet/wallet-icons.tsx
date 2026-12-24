import { ArrowDownIcon, ArrowUpIcon, BridgeIcon } from "../../../Icons.tsx";

export type WalletTab = "deposit" | "withdraw" | "bridge";

const ACTION_ICON = { deposit: ArrowDownIcon, withdraw: ArrowUpIcon, bridge: BridgeIcon } as const satisfies Record<WalletTab, unknown>;

/** A wallet action's icon: the buttons size it (`.k-btn svg`), the flow sheet's title takes 20 px. */
export function ActionGlyph({ tab, title = false }: Readonly<{ tab: WalletTab; title?: boolean }>) {
  const Icon = ACTION_ICON[tab];
  return <Icon size={title ? 20 : undefined} strokeWidth={2} />;
}
