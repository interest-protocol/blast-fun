import examples from "../../src/components/blast-ui/card-coin.example.tsx";
export default { title: "Components/card-coin", argTypes: {"example":{"control":"select","options":["card-coin-initial","card-coin-sui"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_card_coin_initial = { name: "Coin with no logo", tags: ["blast-both"], globals: {}, args: {"example":"card-coin-initial"}, parameters: {"exampleId":"card-coin-initial","blastFrame":"both"}, render };
export const Story_card_coin_sui = { name: "Brand coin", tags: ["blast-both"], globals: {}, args: {"example":"card-coin-sui"}, parameters: {"exampleId":"card-coin-sui","blastFrame":"both"}, render };
