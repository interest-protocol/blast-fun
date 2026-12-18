import examples from "../../src/components/blast-ui/blocks/coin/CoinLoading.example.tsx";
export default { title: "Blocks/coin/CoinLoading", argTypes: {"example":{"control":"select","options":["coin-opening"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_opening = { name: "Opening coin", tags: ["blast-both"], globals: {}, args: {"example":"coin-opening"}, parameters: {"exampleId":"coin-opening","blastFrame":"both"}, render };
