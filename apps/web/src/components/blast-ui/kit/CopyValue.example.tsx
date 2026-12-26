import type { KitExample } from "./catalog/example.ts";
import { CopyValue } from "./CopyValue.tsx";

const examples: KitExample[] = [
  { id: "copy-value-balance", title: "Short balance: hover shows the exact value, a press copies it", frame: "both", render: () => (<span>Balance <CopyValue label="balance" value="5,880,540.407141753 QSUI">5,880,540</CopyValue> QSUI</span>) },
  { id: "copy-value-address", title: "Short address with a note", frame: "both", render: () => (<CopyValue label="trader address" value={`0x${"ab".repeat(32)}`} description="Dev. Created this coin">0xabab…abab</CopyValue>) },
  { id: "copy-value-coin-type", title: "Long coin type: the tip wraps it", frame: "both", render: () => (<CopyValue label="coin type" value={`0x${"7a3f".repeat(16)}::meridian::MRDN`}>0x7a3f…::MRDN</CopyValue>) },
  { id: "copy-value-exact-units", title: "Shows a readable amount, copies the exact units", frame: "both", render: () => (<CopyValue label="SUI amount" value="0.5 SUI" copyValue="500000000" description="Trade fee · 0.003 SUI">0.5 SUI</CopyValue>) },
];

export default examples;
