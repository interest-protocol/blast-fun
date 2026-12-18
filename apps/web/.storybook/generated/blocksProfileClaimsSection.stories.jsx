import examples from "../../src/components/blast-ui/blocks/profile/ClaimsSection.example.tsx";
export default { title: "Blocks/profile/ClaimsSection", argTypes: {"example":{"control":"select","options":["claims-summary-ready","claims-summary-pending","claims-summary-none","claims-queued","claims-delivery","claims-folded"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_claims_summary_ready = { name: "Ready to claim, then collapsed sections", tags: ["blast-both"], globals: {}, args: {"example":"claims-summary-ready"}, parameters: {"exampleId":"claims-summary-ready","blastFrame":"both"}, render };
export const Story_claims_summary_pending = { name: "Checking, before the reads answer", tags: ["blast-both"], globals: {}, args: {"example":"claims-summary-pending"}, parameters: {"exampleId":"claims-summary-pending","blastFrame":"both"}, render };
export const Story_claims_summary_none = { name: "Nothing to claim", tags: ["blast-both"], globals: {}, args: {"example":"claims-summary-none"}, parameters: {"exampleId":"claims-summary-none","blastFrame":"both"}, render };
export const Story_claims_queued = { name: "Waiting for delivery", tags: ["blast-both"], globals: {}, args: {"example":"claims-queued"}, parameters: {"exampleId":"claims-queued","blastFrame":"both"}, render };
export const Story_claims_delivery = { name: "Automatic and failed deliveries", tags: ["blast-both"], globals: {}, args: {"example":"claims-delivery"}, parameters: {"exampleId":"claims-delivery","blastFrame":"both"}, render };
export const Story_claims_folded = { name: "Collapsed section with nothing to claim", tags: ["blast-both"], globals: {}, args: {"example":"claims-folded"}, parameters: {"exampleId":"claims-folded","blastFrame":"both"}, render };
