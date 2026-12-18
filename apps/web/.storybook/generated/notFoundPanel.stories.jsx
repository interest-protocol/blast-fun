import examples from "../../src/components/blast-ui/NotFoundPanel.example.tsx";
export default { title: "Components/NotFoundPanel", argTypes: {"example":{"control":"select","options":["not-found-panel"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_not_found_panel = { name: "404: the one not-found page, on every route that can miss", tags: ["blast-both"], globals: {}, args: {"example":"not-found-panel"}, parameters: {"exampleId":"not-found-panel","blastFrame":"both"}, render };
