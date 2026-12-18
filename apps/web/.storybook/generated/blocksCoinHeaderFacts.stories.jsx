import examples from "../../src/components/blast-ui/blocks/coin/HeaderFacts.example.tsx";
export default { title: "Blocks/coin/HeaderFacts", argTypes: {"example":{"control":"select","options":["header-facts-graduated","header-facts-bonding","header-facts-waiting"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_header_facts_graduated = { name: "Graduated coin: liquidity, volume, holders and ATH", tags: ["blast-both"], globals: {}, args: {"example":"header-facts-graduated"}, parameters: {"exampleId":"header-facts-graduated","blastFrame":"both"}, render };
export const Story_header_facts_bonding = { name: "On the curve: no pool, so no liquidity", tags: ["blast-both"], globals: {}, args: {"example":"header-facts-bonding"}, parameters: {"exampleId":"header-facts-bonding","blastFrame":"both"}, render };
export const Story_header_facts_waiting = { name: "Figures still arriving; ATH unknown on a capped history", tags: ["blast-both"], globals: {}, args: {"example":"header-facts-waiting"}, parameters: {"exampleId":"header-facts-waiting","blastFrame":"both"}, render };
