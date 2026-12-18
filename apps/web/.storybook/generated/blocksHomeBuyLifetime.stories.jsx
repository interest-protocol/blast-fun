import examples from "../../src/components/blast-ui/blocks/home/BuyLifetime.example.tsx";
export default { title: "Blocks/home/BuyLifetime", argTypes: {"example":{"control":"select","options":["buy-lifetime-modal"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_buy_lifetime_modal = { name: "Live ticker behind the portfolio drawer", tags: ["blast-desktop"], globals: {}, args: {"example":"buy-lifetime-modal"}, parameters: {"exampleId":"buy-lifetime-modal","blastFrame":"desktop"}, render };
