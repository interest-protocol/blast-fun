import examples from "../../src/components/blast-ui/blocks/home/posts/TradeDisclosure.example.tsx";
export default { title: "Blocks/home/posts/TradeDisclosure", argTypes: {"example":{"control":"select","options":["trade-run-desktop","trade-run-phone","trade-run-one"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_trade_run_desktop = { name: "A run of 14 trades (desktop)", tags: ["blast-desktop"], globals: {}, args: {"example":"trade-run-desktop"}, parameters: {"exampleId":"trade-run-desktop","blastFrame":"desktop"}, render };
export const Story_trade_run_phone = { name: "A run of 14 trades (phone)", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"trade-run-phone"}, parameters: {"exampleId":"trade-run-phone","blastFrame":"phone"}, render };
export const Story_trade_run_one = { name: "One more trade", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"trade-run-one"}, parameters: {"exampleId":"trade-run-one","blastFrame":"phone"}, render };
