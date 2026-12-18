import examples from "../../src/components/blast-ui/kit/SortButton.example.tsx";
export default { title: "Components/SortButton", argTypes: {"example":{"control":"select","options":["sort-button"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_sort_button = { name: "Table header, sorted and at rest", tags: ["blast-desktop"], globals: {}, args: {"example":"sort-button"}, parameters: {"exampleId":"sort-button","blastFrame":"desktop"}, render };
