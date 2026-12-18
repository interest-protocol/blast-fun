import examples from "../../src/components/blast-ui/blocks/vesting/CoinVesting.example.tsx";
export default { title: "Blocks/vesting/CoinVesting", argTypes: {"example":{"control":"select","options":["vesting-empty-panel","vesting-allocation-bar","vesting-coin-vesting","vesting-coin-partial","vesting-coin-tape"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_vesting_empty_panel = { name: "No vestings", tags: ["blast-both"], globals: {}, args: {"example":"vesting-empty-panel"}, parameters: {"exampleId":"vesting-empty-panel","blastFrame":"both"}, render };
export const Story_vesting_allocation_bar = { name: "Paid, ready and locked", tags: ["blast-both"], globals: {}, args: {"example":"vesting-allocation-bar"}, parameters: {"exampleId":"vesting-allocation-bar","blastFrame":"both"}, render };
export const Story_vesting_coin_vesting = { name: "Coin supply", tags: ["blast-both"], globals: {}, args: {"example":"vesting-coin-vesting"}, parameters: {"exampleId":"vesting-coin-vesting","blastFrame":"both"}, render };
export const Story_vesting_coin_partial = { name: "Outstanding across pages", tags: ["blast-both"], globals: {}, args: {"example":"vesting-coin-partial"}, parameters: {"exampleId":"vesting-coin-partial","blastFrame":"both"}, render };
export const Story_vesting_coin_tape = { name: "Coin vestings", tags: ["blast-both"], globals: {}, args: {"example":"vesting-coin-tape"}, parameters: {"exampleId":"vesting-coin-tape","blastFrame":"both"}, render };
