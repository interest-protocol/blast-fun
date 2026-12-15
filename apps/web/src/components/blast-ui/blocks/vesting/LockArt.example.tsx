import { LockArt } from "./LockArt.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";
const examples: KitExample[] = [
  { id: "vesting-padlock", title: "Pixel padlock", frame: "both", render: () => <LockArt /> },
];
export default examples;
