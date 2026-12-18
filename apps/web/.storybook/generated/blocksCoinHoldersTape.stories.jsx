import examples from "../../src/components/blast-ui/blocks/coin/HoldersTape.example.tsx";
export default { title: "Blocks/coin/HoldersTape", argTypes: {"example":{"control":"select","options":["coin-holders-signals","coin-holders","coin-holders-vested","coin-holders-stale","coin-holders-empty"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_holders_signals = { name: "Tagged and untagged positions", tags: ["blast-both"], globals: {}, args: {"example":"coin-holders-signals"}, parameters: {"exampleId":"coin-holders-signals","blastFrame":"both"}, render };
export const Story_coin_holders = { name: "Accounted position", tags: ["blast-both"], globals: {}, args: {"example":"coin-holders"}, parameters: {"exampleId":"coin-holders","blastFrame":"both"}, render };
export const Story_coin_holders_vested = { name: "Locked recipient", tags: ["blast-both"], globals: {}, args: {"example":"coin-holders-vested"}, parameters: {"exampleId":"coin-holders-vested","blastFrame":"both"}, render };
export const Story_coin_holders_stale = { name: "Previous snapshot", tags: ["blast-both"], globals: {}, args: {"example":"coin-holders-stale"}, parameters: {"exampleId":"coin-holders-stale","blastFrame":"both"}, render };
export const Story_coin_holders_empty = { name: "No holders", tags: ["blast-both"], globals: {}, args: {"example":"coin-holders-empty"}, parameters: {"exampleId":"coin-holders-empty","blastFrame":"both"}, render };
