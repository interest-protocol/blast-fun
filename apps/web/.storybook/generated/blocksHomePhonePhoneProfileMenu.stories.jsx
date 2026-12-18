import examples from "../../src/components/blast-ui/blocks/home/phone/PhoneProfileMenu.example.tsx";
export default { title: "Blocks/home/phone/PhoneProfileMenu", argTypes: {"example":{"control":"select","options":["phone-profile-menu"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_phone_profile_menu = { name: "Profile menu open, as on the board", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"phone-profile-menu"}, parameters: {"exampleId":"phone-profile-menu","blastFrame":"phone"}, render };
