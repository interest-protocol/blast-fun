import examples from "../../src/components/blast-ui/blocks/home/desktop/DesktopSearch.example.tsx";
export default { title: "Blocks/home/desktop/DesktopSearch", argTypes: {"example":{"control":"select","options":["desktop-filters-trending","desktop-sort","desktop-search-typed"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_desktop_filters_trending = { name: "Filters popover on Trending: sort and ranges, a range set", tags: ["blast-desktop"], globals: {}, args: {"example":"desktop-filters-trending"}, parameters: {"exampleId":"desktop-filters-trending","blastFrame":"desktop"}, render };
export const Story_desktop_sort = { name: "Sort popover on its own button", tags: ["blast-desktop"], globals: {}, args: {"example":"desktop-sort"}, parameters: {"exampleId":"desktop-sort","blastFrame":"desktop"}, render };
export const Story_desktop_search_typed = { name: "Search field with a query", tags: ["blast-desktop"], globals: {}, args: {"example":"desktop-search-typed"}, parameters: {"exampleId":"desktop-search-typed","blastFrame":"desktop"}, render };
