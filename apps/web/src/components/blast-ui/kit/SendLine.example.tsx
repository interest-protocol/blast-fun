import type { KitExample } from "./catalog/example.ts";
import { sampleWallet } from "../example-coins.ts";
import { SendLine } from "./SendLine.tsx";
import { sendLine } from "./send-line.ts";

const address = sampleWallet(0x5c3e);

const examples: KitExample[] = [
  {
    id: "send-line-address",
    title: "To an address",
    frame: "both",
    height: 96,
    render: () => <SendLine line={sendLine({ amount: "2 SUI", usd: "$6.40", name: null, address })} />,
  },
  {
    // The name the trader typed, and the address it leads to.
    id: "send-line-name",
    title: "To a .sui name",
    frame: "both",
    height: 96,
    render: () => <SendLine line={sendLine({ amount: "2 SUI", usd: "$6.40", name: "pal.sui", address })} />,
  },
  {
    id: "send-line-failed",
    title: "The last send failed",
    frame: "both",
    height: 96,
    render: () => <SendLine line={{ text: "Your wallet said no. Nothing was sent.", address: null, err: true }} />,
  },
];

export default examples;
