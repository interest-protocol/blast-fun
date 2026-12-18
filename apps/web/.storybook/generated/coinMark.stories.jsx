import examples from "../../src/components/blast-ui/CoinMark.example.tsx";
export default { title: "Components/CoinMark", argTypes: {"example":{"control":"select","options":["coin-mark-native","coin-mark-symbol","coin-mark-logo"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_mark_native = { name: "Native SUI", tags: ["blast-both"], globals: {}, args: {"example":"coin-mark-native"}, parameters: {"exampleId":"coin-mark-native","blastFrame":"both"}, render };
export const Story_coin_mark_symbol = { name: "Missing artwork", tags: ["blast-both"], globals: {}, args: {"example":"coin-mark-symbol"}, parameters: {"exampleId":"coin-mark-symbol","blastFrame":"both"}, render };
export const Story_coin_mark_logo = { name: "Coin with artwork", tags: ["blast-both"], globals: {}, args: {"example":"coin-mark-logo"}, parameters: {"exampleId":"coin-mark-logo","blastFrame":"both"}, render };
