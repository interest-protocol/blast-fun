import examples from "../../src/components/blast-ui/kit/Figures.example.tsx";
export default { title: "Components/Figures", argTypes: {"example":{"control":"select","options":["figure-pending","figure-unavailable","figure-explain"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_figure_pending = { name: "Pending", tags: ["blast-both"], globals: {}, args: {"example":"figure-pending"}, parameters: {"exampleId":"figure-pending","blastFrame":"both"}, render };
export const Story_figure_unavailable = { name: "Unavailable", tags: ["blast-both"], globals: {}, args: {"example":"figure-unavailable"}, parameters: {"exampleId":"figure-unavailable","blastFrame":"both"}, render };
export const Story_figure_explain = { name: "With explanation", tags: ["blast-both"], globals: {}, args: {"example":"figure-explain"}, parameters: {"exampleId":"figure-explain","blastFrame":"both"}, render };
