import examples from "../../src/components/blast-ui/ProgressBar.example.tsx";
export default { title: "Components/ProgressBar", argTypes: {"example":{"control":"select","options":["progress-0","progress-5","progress-50","progress-99","progress-100"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_progress_0 = { name: "0 percent", tags: ["blast-both"], globals: {}, args: {"example":"progress-0"}, parameters: {"exampleId":"progress-0","blastFrame":"both"}, render };
export const Story_progress_5 = { name: "5 percent", tags: ["blast-both"], globals: {}, args: {"example":"progress-5"}, parameters: {"exampleId":"progress-5","blastFrame":"both"}, render };
export const Story_progress_50 = { name: "50 percent", tags: ["blast-both"], globals: {}, args: {"example":"progress-50"}, parameters: {"exampleId":"progress-50","blastFrame":"both"}, render };
export const Story_progress_99 = { name: "99 percent", tags: ["blast-both"], globals: {}, args: {"example":"progress-99"}, parameters: {"exampleId":"progress-99","blastFrame":"both"}, render };
export const Story_progress_100 = { name: "100 percent", tags: ["blast-both"], globals: {}, args: {"example":"progress-100"}, parameters: {"exampleId":"progress-100","blastFrame":"both"}, render };
