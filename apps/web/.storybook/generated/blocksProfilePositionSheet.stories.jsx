import examples from "../../src/components/blast-ui/blocks/profile/PositionSheet.example.tsx";
export default { title: "Blocks/profile/PositionSheet", argTypes: {"example":{"control":"select","options":["position-sheet-gain","position-sheet-loss","position-sheet-no-cost"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_position_sheet_gain = { name: "Position in profit, with its PnL card", tags: ["blast-both"], globals: {}, args: {"example":"position-sheet-gain"}, parameters: {"exampleId":"position-sheet-gain","blastFrame":"both"}, render };
export const Story_position_sheet_loss = { name: "Position at a loss", tags: ["blast-both"], globals: {}, args: {"example":"position-sheet-loss"}, parameters: {"exampleId":"position-sheet-loss","blastFrame":"both"}, render };
export const Story_position_sheet_no_cost = { name: "Position with no known cost", tags: ["blast-both"], globals: {}, args: {"example":"position-sheet-no-cost"}, parameters: {"exampleId":"position-sheet-no-cost","blastFrame":"both"}, render };
