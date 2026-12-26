import { SkeletonLine } from "../../Skeleton.tsx";
import { ClaimsSection, ClaimsSummary, ClaimsTallyProvider, WaitingAmounts } from "./ClaimsSection.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "claims-summary-ready", title: "Ready to claim, then collapsed sections", frame: "both", render: () => (
    <ClaimsTallyProvider>
      <ClaimsSummary />
      <ClaimsSection id="caps" title="Creator caps" ready={1}><p>BE2E</p></ClaimsSection>
      <ClaimsSection id="fees" title="Launch fees" ready={2}><p>Blast UI Curve</p></ClaimsSection>
      <ClaimsSection id="presale" title="Presale claims" ready={0}><p>Nothing to claim</p></ClaimsSection>
      <ClaimsSection id="rewards" title="Holder rewards" count={2}><WaitingAmounts manual="$1.60" queued="$7.30" /></ClaimsSection>
      <ClaimsSection id="launches" title="Your launches"><p>Launches</p></ClaimsSection>
    </ClaimsTallyProvider>
  ) },
  { id: "claims-summary-pending", title: "Checking, before the reads answer", frame: "both", render: () => (
    <ClaimsTallyProvider>
      <ClaimsSummary />
      <ClaimsSection id="presale" title="Presale claims"><SkeletonLine label="Loading presale claims" /></ClaimsSection>
    </ClaimsTallyProvider>
  ) },
  { id: "claims-summary-none", title: "Nothing to claim", frame: "both", render: () => (
    <ClaimsTallyProvider>
      <ClaimsSummary />
      <ClaimsSection id="presale" title="Presale claims" ready={0}><p>None</p></ClaimsSection>
      <ClaimsSection id="earnings" title="Creator earnings" ready={0}><p>None</p></ClaimsSection>
    </ClaimsTallyProvider>
  ) },
  { id: "claims-summary-unknown", title: "Nothing found, but a read failed", frame: "both", render: () => (
    <ClaimsTallyProvider>
      <ClaimsSummary />
      <ClaimsSection id="presale" title="Presale claims" ready={0}><p>None</p></ClaimsSection>
      <ClaimsSection id="earnings" title="Creator earnings" ready="unknown"><p>Couldn’t load</p></ClaimsSection>
    </ClaimsTallyProvider>
  ) },
  { id: "claims-queued", title: "Waiting for delivery", frame: "both", render: () => <ClaimsSection id="rewards" title="Holder rewards" count={1}><WaitingAmounts queued="$48.75" manual={null} /></ClaimsSection> },
  { id: "claims-delivery", title: "Automatic and failed deliveries", frame: "both", render: () => <ClaimsSection id="rewards" title="Holder rewards" count={2}><WaitingAmounts queued="$7.30" manual="$1.60" /></ClaimsSection> },
  { id: "claims-folded", title: "Collapsed section with nothing to claim", frame: "both", render: () => <ClaimsSection id="earnings" title="Creator earnings" ready={0}><WaitingAmounts manual="$1.60" queued={null} /></ClaimsSection> },
];

export default examples;
