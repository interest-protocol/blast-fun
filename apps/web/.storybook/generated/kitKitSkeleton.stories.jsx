import examples from "../../src/components/blast-ui/kit/KitSkeleton.example.tsx";
export default { title: "Components/KitSkeleton", argTypes: {"example":{"control":"select","options":["skeleton-rows","skeleton-rows-more"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_skeleton_rows = { name: "A list still reading (desktop)", tags: ["blast-desktop"], globals: {}, args: {"example":"skeleton-rows"}, parameters: {"exampleId":"skeleton-rows","blastFrame":"desktop"}, render };
export const Story_skeleton_rows_more = { name: "Next page on its way (phone lane)", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"skeleton-rows-more"}, parameters: {"exampleId":"skeleton-rows-more","blastFrame":"phone"}, render };
