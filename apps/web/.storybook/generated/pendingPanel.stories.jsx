import examples from "../../src/components/blast-ui/PendingPanel.example.tsx";
export default { title: "Components/PendingPanel", argTypes: {"example":{"control":"select","options":["pending-plain","pending-framed"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_pending_plain = { name: "Plain", tags: ["blast-both"], globals: {}, args: {"example":"pending-plain"}, parameters: {"exampleId":"pending-plain","blastFrame":"both"}, render };
export const Story_pending_framed = { name: "Framed", tags: ["blast-both"], globals: {}, args: {"example":"pending-framed"}, parameters: {"exampleId":"pending-framed","blastFrame":"both"}, render };
