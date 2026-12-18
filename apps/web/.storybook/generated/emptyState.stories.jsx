import examples from "../../src/components/blast-ui/EmptyState.example.tsx";
export default { title: "Components/EmptyState", argTypes: {"example":{"control":"select","options":["empty-list","empty-framed","empty-compact","empty-failure","empty-home-reload"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_empty_list = { name: "List", tags: ["blast-both"], globals: {}, args: {"example":"empty-list"}, parameters: {"exampleId":"empty-list","blastFrame":"both"}, render };
export const Story_empty_framed = { name: "Framed", tags: ["blast-both"], globals: {}, args: {"example":"empty-framed"}, parameters: {"exampleId":"empty-framed","blastFrame":"both"}, render };
export const Story_empty_compact = { name: "Compact", tags: ["blast-both"], globals: {}, args: {"example":"empty-compact"}, parameters: {"exampleId":"empty-compact","blastFrame":"both"}, render };
export const Story_empty_failure = { name: "Failure", tags: ["blast-both"], globals: {}, args: {"example":"empty-failure"}, parameters: {"exampleId":"empty-failure","blastFrame":"both"}, render };
export const Story_empty_home_reload = { name: "Home reload", tags: ["blast-both"], globals: {}, args: {"example":"empty-home-reload"}, parameters: {"exampleId":"empty-home-reload","blastFrame":"both"}, render };
