import type { KitExample } from "./catalog/example.ts";
import { KeypadExample } from "./Keypad.example.client.tsx";

const examples: KitExample[] = [
  { id: "keypad", title: "Keypad: hold Delete to clear", frame: "phone", height: 300, render: () => <KeypadExample /> },
  { id: "keypad-off", title: "While the wallet is asked", frame: "phone", height: 300, render: () => <KeypadExample disabled /> },
];

export default examples;
