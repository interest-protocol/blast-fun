import examples from "../../src/components/blast-ui/blocks/coin/CoinMetadataRow.example.tsx";
export default { title: "Blocks/coin/CoinMetadataRow", argTypes: {"example":{"control":"select","options":["coin-details","coin-project-links"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_details = { name: "Token details", tags: ["blast-both"], globals: {}, args: {"example":"coin-details"}, parameters: {"exampleId":"coin-details","blastFrame":"both"}, render };
export const Story_coin_project_links = { name: "Project links", tags: ["blast-both"], globals: {}, args: {"example":"coin-project-links"}, parameters: {"exampleId":"coin-project-links","blastFrame":"both"}, render };
