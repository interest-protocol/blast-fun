import examples from "../../src/components/blast-ui/CoinTypeTag.example.tsx";
export default { title: "Components/CoinTypeTag", argTypes: {"example":{"control":"select","options":["coin-type-tag"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_type_tag = { name: "Copy a coin address", tags: ["blast-both"], globals: {}, args: {"example":"coin-type-tag"}, parameters: {"exampleId":"coin-type-tag","blastFrame":"both"}, render };
