import examples from "../../src/components/blast-ui/blocks/home/LaunchFilterControls.example.tsx";
export default { title: "Blocks/home/LaunchFilterControls", argTypes: {"example":{"control":"select","options":["launch-filters","launch-filters-held","launch-filters-followed","launch-filters-both"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_launch_filters = { name: "All launches", tags: ["blast-both"], globals: {}, args: {"example":"launch-filters"}, parameters: {"exampleId":"launch-filters","blastFrame":"both"}, render };
export const Story_launch_filters_held = { name: "Positions", tags: ["blast-both"], globals: {}, args: {"example":"launch-filters-held"}, parameters: {"exampleId":"launch-filters-held","blastFrame":"both"}, render };
export const Story_launch_filters_followed = { name: "Following", tags: ["blast-both"], globals: {}, args: {"example":"launch-filters-followed"}, parameters: {"exampleId":"launch-filters-followed","blastFrame":"both"}, render };
export const Story_launch_filters_both = { name: "Positions and Following", tags: ["blast-both"], globals: {}, args: {"example":"launch-filters-both"}, parameters: {"exampleId":"launch-filters-both","blastFrame":"both"}, render };
