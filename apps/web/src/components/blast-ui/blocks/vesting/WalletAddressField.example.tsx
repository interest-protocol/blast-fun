import { PermanentAddressField, PlainAddressField } from "./WalletAddressField.example.client.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "vesting-wallet-address-field", title: "Beneficiary", frame: "both", render: () => <PlainAddressField /> },
  { id: "vesting-wallet-address-permanent", title: "Recipient: your wallet, permanent", frame: "both", render: () => <PermanentAddressField /> },
];
export default examples;
