import examples from "../../src/components/blast-ui/blocks/vesting/PermanentNotice.example.tsx";
export default { title: "Blocks/vesting/PermanentNotice", argTypes: {"example":{"control":"select","options":["vesting-permanent-recipient","vesting-permanent-irrevocable"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_vesting_permanent_recipient = { name: "Permanent recipient", tags: ["blast-both"], globals: {}, args: {"example":"vesting-permanent-recipient"}, parameters: {"exampleId":"vesting-permanent-recipient","blastFrame":"both"}, render };
export const Story_vesting_permanent_irrevocable = { name: "Irrevocable schedule", tags: ["blast-both"], globals: {}, args: {"example":"vesting-permanent-irrevocable"}, parameters: {"exampleId":"vesting-permanent-irrevocable","blastFrame":"both"}, render };
