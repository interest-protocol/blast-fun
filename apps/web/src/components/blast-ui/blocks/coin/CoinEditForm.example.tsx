import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { EditExample } from "./CoinEditForm.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-edit", title: "Admin editing", frame: "both", render: () => <EditExample /> },
  { id: "coin-edit-logo-uploading", title: "Logo uploading", frame: "both", render: () => <EditExample logo="uploading" /> },
  { id: "coin-edit-logo-refused", title: "Logo refused", frame: "both", render: () => <EditExample logo="refused" /> },
  { id: "coin-edit-busy", title: "Wallet approval", frame: "both", render: () => <EditExample waiting="Awaiting approval" /> },
  { id: "coin-edit-check", title: "Previous transaction", frame: "both", render: () => <EditExample pending /> },
  { id: "coin-edit-failed", title: "Retry changes", frame: "both", render: () => <EditExample failed /> },
];

export default examples;
