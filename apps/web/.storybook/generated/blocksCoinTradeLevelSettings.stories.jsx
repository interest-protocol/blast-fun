import examples from "../../src/components/blast-ui/blocks/coin/TradeLevelSettings.example.tsx";
export default { title: "Blocks/coin/TradeLevelSettings", argTypes: {"example":{"control":"select","options":["coin-levels","coin-levels-graduated","coin-levels-off","coin-levels-sparse"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_levels = { name: "Overlays: size, lines and info guide", tags: ["blast-both"], globals: {}, args: {"example":"coin-levels"}, parameters: {"exampleId":"coin-levels","blastFrame":"both"}, render };
export const Story_coin_levels_graduated = { name: "Overlays on a graduated coin with no position (ATH only)", tags: ["blast-both"], globals: {}, args: {"example":"coin-levels-graduated"}, parameters: {"exampleId":"coin-levels-graduated","blastFrame":"both"}, render };
export const Story_coin_levels_off = { name: "Choose a group to show markers", tags: ["blast-both"], globals: {}, args: {"example":"coin-levels-off"}, parameters: {"exampleId":"coin-levels-off","blastFrame":"both"}, render };
export const Story_coin_levels_sparse = { name: "Overlay guide with buys only", tags: ["blast-both"], globals: {}, args: {"example":"coin-levels-sparse"}, parameters: {"exampleId":"coin-levels-sparse","blastFrame":"both"}, render };
