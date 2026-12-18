import examples from "../../src/components/blast-ui/blocks/vesting/ReviewDisclosure.example.tsx";
export default { title: "Blocks/vesting/ReviewDisclosure", argTypes: {"example":{"control":"select","options":["vesting-review-disclosure"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_vesting_review_disclosure = { name: "Release details", tags: ["blast-both"], globals: {}, args: {"example":"vesting-review-disclosure"}, parameters: {"exampleId":"vesting-review-disclosure","blastFrame":"both"}, render };
