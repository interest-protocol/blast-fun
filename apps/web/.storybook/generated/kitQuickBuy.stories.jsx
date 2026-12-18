import examples from "../../src/components/blast-ui/kit/QuickBuy.example.tsx";
export default { title: "Components/QuickBuy", argTypes: {"example":{"control":"select","options":["qbuy-row-phone","qbuy-row-desktop","qbuy-busy","qbuy-disabled","qbuy-alone","qbuy-coin-mark"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_qbuy_row_phone = { name: "Phone rich row", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"qbuy-row-phone"}, parameters: {"exampleId":"qbuy-row-phone","blastFrame":"phone"}, render };
export const Story_qbuy_row_desktop = { name: "Desktop rich row (shown on hover)", tags: ["blast-desktop"], globals: {}, args: {"example":"qbuy-row-desktop"}, parameters: {"exampleId":"qbuy-row-desktop","blastFrame":"desktop"}, render };
export const Story_qbuy_busy = { name: "Busy: spinner in place of the amount", tags: ["blast-both"], globals: {}, args: {"example":"qbuy-busy"}, parameters: {"exampleId":"qbuy-busy","blastFrame":"both"}, render };
export const Story_qbuy_disabled = { name: "Desktop, disabled", tags: ["blast-desktop"], globals: {}, args: {"example":"qbuy-disabled"}, parameters: {"exampleId":"qbuy-disabled","blastFrame":"desktop"}, render };
export const Story_qbuy_alone = { name: "Buy (Posts), USDC, no coin, in a table dock", tags: ["blast-both"], globals: {}, args: {"example":"qbuy-alone"}, parameters: {"exampleId":"qbuy-alone","blastFrame":"both"}, render };
export const Story_qbuy_coin_mark = { name: "Thesis Buy with the coin's logo", tags: ["blast-both"], globals: {}, args: {"example":"qbuy-coin-mark"}, parameters: {"exampleId":"qbuy-coin-mark","blastFrame":"both"}, render };
