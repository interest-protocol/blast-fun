import { WalletAddressField } from "./WalletAddressField.tsx";
import { draft } from "./example-data.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "vesting-wallet-address-field", title: "Beneficiary", frame: "both", render: () => <WalletAddressField field="beneficiary" label="Recipient" help="Wallet that receives the tokens" form={{ draft, wallet: { wallet: null }, update() {}, touch() {}, issue: null }} /> },
];
export default examples;
