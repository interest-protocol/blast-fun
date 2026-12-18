import examples from "../../src/components/blast-ui/kit/CheckboxInput.example.tsx";
export default { title: "Components/CheckboxInput", argTypes: {"example":{"control":"select","options":["input-check-off","input-check-on","input-check-native","input-check-disabled"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_input_check_off = { name: "Off", tags: ["blast-both"], globals: {}, args: {"example":"input-check-off"}, parameters: {"exampleId":"input-check-off","blastFrame":"both"}, render };
export const Story_input_check_on = { name: "On", tags: ["blast-both"], globals: {}, args: {"example":"input-check-on"}, parameters: {"exampleId":"input-check-on","blastFrame":"both"}, render };
export const Story_input_check_native = { name: "Native", tags: ["blast-both"], globals: {}, args: {"example":"input-check-native"}, parameters: {"exampleId":"input-check-native","blastFrame":"both"}, render };
export const Story_input_check_disabled = { name: "Disabled", tags: ["blast-both"], globals: {}, args: {"example":"input-check-disabled"}, parameters: {"exampleId":"input-check-disabled","blastFrame":"both"}, render };
