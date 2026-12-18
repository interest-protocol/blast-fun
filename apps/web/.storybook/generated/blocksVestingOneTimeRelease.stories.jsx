import examples from "../../src/components/blast-ui/blocks/vesting/OneTimeRelease.example.tsx";
export default { title: "Blocks/vesting/OneTimeRelease", argTypes: {"example":{"control":"select","options":["vesting-single-locked","vesting-single-ready","vesting-single-claimed"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_vesting_single_locked = { name: "One-time release", tags: ["blast-both"], globals: {}, args: {"example":"vesting-single-locked"}, parameters: {"exampleId":"vesting-single-locked","blastFrame":"both"}, render };
export const Story_vesting_single_ready = { name: "Unlocked", tags: ["blast-both"], globals: {}, args: {"example":"vesting-single-ready"}, parameters: {"exampleId":"vesting-single-ready","blastFrame":"both"}, render };
export const Story_vesting_single_claimed = { name: "Fully claimed", tags: ["blast-both"], globals: {}, args: {"example":"vesting-single-claimed"}, parameters: {"exampleId":"vesting-single-claimed","blastFrame":"both"}, render };
