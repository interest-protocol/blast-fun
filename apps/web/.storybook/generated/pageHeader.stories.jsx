import examples from "../../src/components/blast-ui/PageHeader.example.tsx";
export default { title: "Components/PageHeader", argTypes: {"example":{"control":"select","options":["page-title","page-actions"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_page_title = { name: "Title", tags: ["blast-both"], globals: {}, args: {"example":"page-title"}, parameters: {"exampleId":"page-title","blastFrame":"both"}, render };
export const Story_page_actions = { name: "With actions", tags: ["blast-both"], globals: {}, args: {"example":"page-actions"}, parameters: {"exampleId":"page-actions","blastFrame":"both"}, render };
