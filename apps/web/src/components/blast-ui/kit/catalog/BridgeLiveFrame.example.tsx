import type { KitExample } from "./example.ts";
import { BridgeLiveFrame } from "./BridgeLiveFrame.tsx";

const examples: KitExample[] = [
  { id: "bridge-live", title: "Wallet, Bridge, live panel: signed in, stub Privy", frame: "desktop", height: 900, render: () => <BridgeLiveFrame frame="desktop" signedIn /> },
  { id: "bridge-live-signed-out", title: "Wallet, Bridge, live panel: signed out", frame: "desktop", height: 900, render: () => <BridgeLiveFrame frame="desktop" signedIn={false} /> },
  { id: "bridge-live-phone", title: "Phone wallet, Bridge, live panel: signed in, stub Privy", frame: "phone", height: 844, render: () => <BridgeLiveFrame frame="phone" signedIn /> },
];

export default examples;
