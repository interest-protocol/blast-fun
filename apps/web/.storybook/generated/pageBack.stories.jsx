import examples from "../../src/components/blast-ui/PageBack.example.tsx";
export default { title: "Components/PageBack", argTypes: {"example":{"control":"select","options":["return-coin","return-phone","return-profile"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_return_coin = { name: "Coin from Trending", tags: ["blast-desktop"], globals: {}, args: {"example":"return-coin"}, parameters: {"exampleId":"return-coin","blastFrame":"desktop"}, render };
export const Story_return_phone = { name: "Phone return to Launches", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"return-phone"}, parameters: {"exampleId":"return-phone","blastFrame":"phone"}, render };
export const Story_return_profile = { name: "Connections to profile", tags: ["blast-both"], globals: {}, args: {"example":"return-profile"}, parameters: {"exampleId":"return-profile","blastFrame":"both"}, render };
