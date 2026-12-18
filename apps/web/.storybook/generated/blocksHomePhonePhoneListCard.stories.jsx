import examples from "../../src/components/blast-ui/blocks/home/phone/PhoneListCard.example.tsx";
export default { title: "Blocks/home/phone/PhoneListCard", argTypes: {"example":{"control":"select","options":["phone-list-card-loading","phone-list-card-empty"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_phone_list_card_loading = { name: "List card, first rows on the way", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"phone-list-card-loading"}, parameters: {"exampleId":"phone-list-card-loading","blastFrame":"phone"}, render };
export const Story_phone_list_card_empty = { name: "List card, filters leave nothing", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"phone-list-card-empty"}, parameters: {"exampleId":"phone-list-card-empty","blastFrame":"phone"}, render };
