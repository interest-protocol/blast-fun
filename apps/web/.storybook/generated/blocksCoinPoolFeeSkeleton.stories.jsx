import examples from "../../src/components/blast-ui/blocks/coin/PoolFeeSkeleton.example.tsx";
export default { title: "Blocks/coin/PoolFeeSkeleton", argTypes: {"example":{"control":"select","options":["coin-split-loading"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_split_loading = { name: "Loading pool fee split", tags: ["blast-both"], globals: {}, args: {"example":"coin-split-loading"}, parameters: {"exampleId":"coin-split-loading","blastFrame":"both"}, render };
