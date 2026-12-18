import examples from "../../src/components/blast-ui/blocks/home/TickerHintLine.example.tsx";
export default { title: "Blocks/home/TickerHintLine", argTypes: {"example":{"control":"select","options":["ticker-hint-lines-phone","ticker-hint-lines-desktop"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_ticker_hint_lines_phone = { name: "Ticker market events, every kind (phone)", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"ticker-hint-lines-phone"}, parameters: {"exampleId":"ticker-hint-lines-phone","blastFrame":"phone"}, render };
export const Story_ticker_hint_lines_desktop = { name: "Ticker market events, every kind (desktop)", tags: ["blast-desktop"], globals: {}, args: {"example":"ticker-hint-lines-desktop"}, parameters: {"exampleId":"ticker-hint-lines-desktop","blastFrame":"desktop"}, render };
