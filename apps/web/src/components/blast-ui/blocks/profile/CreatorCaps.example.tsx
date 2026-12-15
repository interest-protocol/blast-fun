import type { KitExample } from "../../kit/catalog/example.ts";
import { KitButton } from "../../kit/KitButton.tsx";
import { CreatorCapRow, CreatorCapsNotice } from "./CreatorCaps.tsx";

const coin = { coin: "0x2::joey::JOEY", launchId: "joey", symbol: "JOEY", iconUrl: null };
const wallet = "0x" + "ac12".repeat(16);
const examples: KitExample[] = [
  { id: "creator-caps-ready", title: "Creator caps", frame: "both", render: () => <CreatorCapRow row={coin} wallet={wallet} action={<KitButton variant="primary" size="lg">Claim caps</KitButton>} /> },
  { id: "creator-caps-setup", title: "Set up a wallet", frame: "both", render: () => <CreatorCapRow row={coin} wallet={null} action={<KitButton variant="primary" size="lg">Set up wallet</KitButton>} /> },
  { id: "creator-caps-alert", title: "Creator cap notification", frame: "both", render: () => <CreatorCapsNotice callsign="nova" coins={[coin]} /> },
];
export default examples;
