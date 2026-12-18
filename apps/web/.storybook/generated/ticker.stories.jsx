import examples from "../../src/components/blast-ui/Ticker.example.tsx";
export default { title: "Components/Ticker", argTypes: {"example":{"control":"select","options":["ticker-short","ticker-bare","ticker-long"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_ticker_short = { name: "Short", tags: ["blast-both"], globals: {}, args: {"example":"ticker-short"}, parameters: {"exampleId":"ticker-short","blastFrame":"both"}, render };
export const Story_ticker_bare = { name: "Bare", tags: ["blast-both"], globals: {}, args: {"example":"ticker-bare"}, parameters: {"exampleId":"ticker-bare","blastFrame":"both"}, render };
export const Story_ticker_long = { name: "Long", tags: ["blast-both"], globals: {}, args: {"example":"ticker-long"}, parameters: {"exampleId":"ticker-long","blastFrame":"both"}, render };
