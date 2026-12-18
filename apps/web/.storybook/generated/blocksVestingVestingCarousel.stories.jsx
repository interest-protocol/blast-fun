import examples from "../../src/components/blast-ui/blocks/vesting/VestingCarousel.example.tsx";
export default { title: "Blocks/vesting/VestingCarousel", argTypes: {"example":{"control":"select","options":["vesting-coins-loading","vesting-coins","vesting-coins-partial","vesting-multiple-locks","vesting-one-coin"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_vesting_coins_loading = { name: "Loading locked coins", tags: ["blast-both"], globals: {}, args: {"example":"vesting-coins-loading"}, parameters: {"exampleId":"vesting-coins-loading","blastFrame":"both"}, render };
export const Story_vesting_coins = { name: "Locked schedules", tags: ["blast-both"], globals: {}, args: {"example":"vesting-coins"}, parameters: {"exampleId":"vesting-coins","blastFrame":"both"}, render };
export const Story_vesting_coins_partial = { name: "First two loaded locks", tags: ["blast-both"], globals: {}, args: {"example":"vesting-coins-partial"}, parameters: {"exampleId":"vesting-coins-partial","blastFrame":"both"}, render };
export const Story_vesting_multiple_locks = { name: "Same coin, different schedules", tags: ["blast-both"], globals: {}, args: {"example":"vesting-multiple-locks"}, parameters: {"exampleId":"vesting-multiple-locks","blastFrame":"both"}, render };
export const Story_vesting_one_coin = { name: "One lock", tags: ["blast-both"], globals: {}, args: {"example":"vesting-one-coin"}, parameters: {"exampleId":"vesting-one-coin","blastFrame":"both"}, render };
