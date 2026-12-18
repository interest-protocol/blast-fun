import examples from "../../src/components/blast-ui/kit/HoverTip.example.tsx";
export default { title: "Components/HoverTip", argTypes: {"example":{"control":"select","options":["button-hover-tip"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_button_hover_tip = { name: "Hover or focus", tags: ["blast-both"], globals: {}, args: {"example":"button-hover-tip"}, parameters: {"exampleId":"button-hover-tip","blastFrame":"both"}, render };
