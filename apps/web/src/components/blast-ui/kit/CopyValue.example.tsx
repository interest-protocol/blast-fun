import type { KitExample } from "./catalog/example.ts";
import { CopyValue } from "./CopyValue.tsx";

const examples: KitExample[] = [
  { id: "copy-value-balance", title: "Short balance: hover shows the exact value, a press copies it", frame: "both", render: () => (<span>Balance <CopyValue label="balance" value="5,880,540.407141753 QSUI">5,880,540</CopyValue> QSUI</span>) },
  { id: "copy-value-address", title: "Short address with a note", frame: "both", render: () => (<CopyValue label="trader address" value={`0x${"ab".repeat(32)}`} description="Dev. Created this coin">0xabab…abab</CopyValue>) },
];

export default examples;
