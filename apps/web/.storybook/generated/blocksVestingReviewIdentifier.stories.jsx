import examples from "../../src/components/blast-ui/blocks/vesting/ReviewIdentifier.example.tsx";
export default { title: "Blocks/vesting/ReviewIdentifier", argTypes: {"example":{"control":"select","options":["vesting-review-identifier"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_vesting_review_identifier = { name: "Recipient wallet", tags: ["blast-both"], globals: {}, args: {"example":"vesting-review-identifier"}, parameters: {"exampleId":"vesting-review-identifier","blastFrame":"both"}, render };
