import examples from "../../src/components/blast-ui/blocks/coin/CoinLinksForm.example.tsx";
export default { title: "Blocks/coin/CoinLinksForm", argTypes: {"example":{"control":"select","options":["coin-links","coin-links-invalid","coin-links-saving","coin-links-refused"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_links = { name: "Creator editing links", tags: ["blast-both"], globals: {}, args: {"example":"coin-links"}, parameters: {"exampleId":"coin-links","blastFrame":"both"}, render };
export const Story_coin_links_invalid = { name: "A link that isn't an address", tags: ["blast-both"], globals: {}, args: {"example":"coin-links-invalid"}, parameters: {"exampleId":"coin-links-invalid","blastFrame":"both"}, render };
export const Story_coin_links_saving = { name: "Saving", tags: ["blast-both"], globals: {}, args: {"example":"coin-links-saving"}, parameters: {"exampleId":"coin-links-saving","blastFrame":"both"}, render };
export const Story_coin_links_refused = { name: "Server refused", tags: ["blast-both"], globals: {}, args: {"example":"coin-links-refused"}, parameters: {"exampleId":"coin-links-refused","blastFrame":"both"}, render };
