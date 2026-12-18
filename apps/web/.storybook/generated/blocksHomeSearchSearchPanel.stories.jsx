import examples from "../../src/components/blast-ui/blocks/home/search/SearchPanel.example.tsx";
export default { title: "Blocks/home/search/SearchPanel", argTypes: {"example":{"control":"select","options":["search-panel","search-panel-no-hot","search-panel-typed","search-panel-none","search-panel-loading"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_search_panel = { name: "Search panel (board)", tags: ["blast-desktop"], globals: {}, args: {"example":"search-panel"}, parameters: {"exampleId":"search-panel","blastFrame":"desktop"}, render };
export const Story_search_panel_no_hot = { name: "Search panel, no Hot coins read", tags: ["blast-desktop"], globals: {}, args: {"example":"search-panel-no-hot"}, parameters: {"exampleId":"search-panel-no-hot","blastFrame":"desktop"}, render };
export const Story_search_panel_typed = { name: "Search panel, results for a term", tags: ["blast-desktop"], globals: {}, args: {"example":"search-panel-typed"}, parameters: {"exampleId":"search-panel-typed","blastFrame":"desktop"}, render };
export const Story_search_panel_none = { name: "Search panel, nothing matched", tags: ["blast-desktop"], globals: {}, args: {"example":"search-panel-none"}, parameters: {"exampleId":"search-panel-none","blastFrame":"desktop"}, render };
export const Story_search_panel_loading = { name: "Search panel, first answer on its way", tags: ["blast-desktop"], globals: {}, args: {"example":"search-panel-loading"}, parameters: {"exampleId":"search-panel-loading","blastFrame":"desktop"}, render };
