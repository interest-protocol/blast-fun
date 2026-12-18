import examples from "../../src/components/blast-ui/kit/Checkbox.example.tsx";
export default { title: "Components/Checkbox", argTypes: {"example":{"control":"select","options":["checkbox-known-phone","checkbox-known-phone-on","checkbox-known-desktop"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_checkbox_known_phone = { name: "Off, phone filter sheet", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"checkbox-known-phone"}, parameters: {"exampleId":"checkbox-known-phone","blastFrame":"phone"}, render };
export const Story_checkbox_known_phone_on = { name: "On, phone filter sheet", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"checkbox-known-phone-on"}, parameters: {"exampleId":"checkbox-known-phone-on","blastFrame":"phone"}, render };
export const Story_checkbox_known_desktop = { name: "Off, desktop lane popover", tags: ["blast-desktop"], globals: {}, args: {"example":"checkbox-known-desktop"}, parameters: {"exampleId":"checkbox-known-desktop","blastFrame":"desktop"}, render };
