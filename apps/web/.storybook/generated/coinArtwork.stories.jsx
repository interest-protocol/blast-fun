import examples from "../../src/components/blast-ui/CoinArtwork.example.tsx";
export default { title: "Components/CoinArtwork", argTypes: {"example":{"control":"select","options":["coin-artwork-logo","coin-artwork-initial"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_artwork_logo = { name: "Issuer artwork", tags: ["blast-both"], globals: {}, args: {"example":"coin-artwork-logo"}, parameters: {"exampleId":"coin-artwork-logo","blastFrame":"both"}, render };
export const Story_coin_artwork_initial = { name: "Export fallback", tags: ["blast-both"], globals: {}, args: {"example":"coin-artwork-initial"}, parameters: {"exampleId":"coin-artwork-initial","blastFrame":"both"}, render };
