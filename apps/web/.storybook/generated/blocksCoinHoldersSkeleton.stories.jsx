import examples from "../../src/components/blast-ui/blocks/coin/HoldersSkeleton.example.tsx";
export default { title: "Blocks/coin/HoldersSkeleton", argTypes: {"example":{"control":"select","options":["coin-holders-pending"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_holders_pending = { name: "Loading holders", tags: ["blast-both"], globals: {}, args: {"example":"coin-holders-pending"}, parameters: {"exampleId":"coin-holders-pending","blastFrame":"both"}, render };
