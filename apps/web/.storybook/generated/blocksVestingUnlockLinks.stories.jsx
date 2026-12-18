import examples from "../../src/components/blast-ui/blocks/vesting/UnlockLinks.example.tsx";
export default { title: "Blocks/vesting/UnlockLinks", argTypes: {"example":{"control":"select","options":["vesting-unlock-links"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_vesting_unlock_links = { name: "Claim reminders", tags: ["blast-both"], globals: {}, args: {"example":"vesting-unlock-links"}, parameters: {"exampleId":"vesting-unlock-links","blastFrame":"both"}, render };
