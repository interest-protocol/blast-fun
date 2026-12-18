import examples from "../../src/components/blast-ui/blocks/coin/SellBurnTag.example.tsx";
export default { title: "Blocks/coin/SellBurnTag", argTypes: {"example":{"control":"select","options":["sell-burn-tag","sell-burn-tag-fraction"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_sell_burn_tag = { name: "Sell burn with its total", tags: ["blast-both"], globals: {}, args: {"example":"sell-burn-tag"}, parameters: {"exampleId":"sell-burn-tag","blastFrame":"both"}, render };
export const Story_sell_burn_tag_fraction = { name: "Fractional rate, supply not read yet", tags: ["blast-both"], globals: {}, args: {"example":"sell-burn-tag-fraction"}, parameters: {"exampleId":"sell-burn-tag-fraction","blastFrame":"both"}, render };
