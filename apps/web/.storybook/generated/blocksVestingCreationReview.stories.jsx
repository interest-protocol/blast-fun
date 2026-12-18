import examples from "../../src/components/blast-ui/blocks/vesting/CreationReview.example.tsx";
export default { title: "Blocks/vesting/CreationReview", argTypes: {"example":{"control":"select","options":["vesting-dialog","vesting-creation-review"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_vesting_dialog = { name: "Confirmation dialog", tags: ["blast-both"], globals: {}, args: {"example":"vesting-dialog"}, parameters: {"exampleId":"vesting-dialog","blastFrame":"both"}, render };
export const Story_vesting_creation_review = { name: "Review before signing", tags: ["blast-both"], globals: {}, args: {"example":"vesting-creation-review"}, parameters: {"exampleId":"vesting-creation-review","blastFrame":"both"}, render };
