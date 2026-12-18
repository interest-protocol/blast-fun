import examples from "../../src/components/blast-ui/blocks/coin/PoolTraders.example.tsx";
export default { title: "Blocks/coin/PoolTraders", argTypes: {"example":{"control":"select","options":["coin-pool-traders","coin-pool-swaps","coin-pool-partial"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_pool_traders = { name: "Indexed volume", tags: ["blast-both"], globals: {}, args: {"example":"coin-pool-traders"}, parameters: {"exampleId":"coin-pool-traders","blastFrame":"both"}, render };
export const Story_coin_pool_swaps = { name: "Listed pool swaps", tags: ["blast-both"], globals: {}, args: {"example":"coin-pool-swaps"}, parameters: {"exampleId":"coin-pool-swaps","blastFrame":"both"}, render };
export const Story_coin_pool_partial = { name: "Recent volume", tags: ["blast-both"], globals: {}, args: {"example":"coin-pool-partial"}, parameters: {"exampleId":"coin-pool-partial","blastFrame":"both"}, render };
