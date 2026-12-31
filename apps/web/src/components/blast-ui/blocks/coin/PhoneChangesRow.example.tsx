import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { PhoneChangesExample } from "./PhoneChangesRow.example.client.tsx";

const examples: KitExample[] = [
  { id: "phone-changes", title: "From five minutes to the first price", frame: "phone", render: () => <PhoneChangesExample /> },
  { id: "phone-changes-young", title: "Eight hours old, one missing price", frame: "phone", render: () => <PhoneChangesExample young /> },
];

export default examples;
