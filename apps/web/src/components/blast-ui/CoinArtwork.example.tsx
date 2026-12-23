import { CoinArtwork, CoinInitial } from "./CoinArtwork.tsx";
import { IdentityGradient } from "./IdentityGradient.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "coin-artwork-logo", title: "Issuer artwork", frame: "both", render: () =>
    <CoinArtwork fallbackId="nova" src="/examples/nova.svg" size={44} /> },
  { id: "coin-artwork-initial", title: "Export fallback", frame: "both", render: () =>
    <svg aria-hidden="true" width="80" height="80" viewBox="0 0 1 1">
      <IdentityGradient identity="nova" /><CoinInitial symbol="NOVA" />
    </svg> },
];
export default examples;
