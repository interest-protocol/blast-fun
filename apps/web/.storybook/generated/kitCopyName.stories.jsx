import examples from "../../src/components/blast-ui/kit/CopyName.example.tsx";
export default { title: "Components/CopyName", argTypes: {"example":{"control":"select","options":["copy-name"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_copy_name = { name: "A wallet as a name, beside a plain name", tags: ["blast-both"], globals: {}, args: {"example":"copy-name"}, parameters: {"exampleId":"copy-name","blastFrame":"both"}, render };
