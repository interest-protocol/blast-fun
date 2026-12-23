import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneWalletFlowExample } from "./example-wallet.tsx";

const examples: KitExample[] = [
  { id: "wallet-phone-bridge", title: "Phone wallet, Bridge flow sheet (the Bridge panel mounts here)", frame: "phone", height: 844, render: () => <PhoneWalletFlowExample tab="bridge" /> },
];

export default examples;
