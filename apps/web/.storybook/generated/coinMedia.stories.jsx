import examples from "../../src/components/blast-ui/CoinMedia.example.tsx";
export default { title: "Components/CoinMedia", argTypes: {"example":{"control":"select","options":["coin-media-poster"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_media_poster = { name: "Static poster", tags: ["blast-both"], globals: {}, args: {"example":"coin-media-poster"}, parameters: {"exampleId":"coin-media-poster","blastFrame":"both"}, render };
