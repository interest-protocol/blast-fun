import examples from "../../src/components/blast-ui/blocks/profile/PnlReplayCard.example.tsx";
export default { title: "Blocks/profile/PnlReplayCard", argTypes: {"example":{"control":"select","options":["replay-trade-gain","replay-trade-loss","replay-portfolio-approx","replay-art-midway","replay-final-frame"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_replay_trade_gain = { name: "Trade replay, open in profit", tags: ["blast-both"], globals: {}, args: {"example":"replay-trade-gain"}, parameters: {"exampleId":"replay-trade-gain","blastFrame":"both"}, render };
export const Story_replay_trade_loss = { name: "Trade replay, closed at a loss", tags: ["blast-both"], globals: {}, args: {"example":"replay-trade-loss"}, parameters: {"exampleId":"replay-trade-loss","blastFrame":"both"}, render };
export const Story_replay_portfolio_approx = { name: "Portfolio replay, approximate total", tags: ["blast-both"], globals: {}, args: {"example":"replay-portfolio-approx"}, parameters: {"exampleId":"replay-portfolio-approx","blastFrame":"both"}, render };
export const Story_replay_art_midway = { name: "One frame, part way (the head mid-line)", tags: ["blast-both"], globals: {}, args: {"example":"replay-art-midway"}, parameters: {"exampleId":"replay-art-midway","blastFrame":"both"}, render };
export const Story_replay_final_frame = { name: "Final frame (Reduce Motion, PNG)", tags: ["blast-both"], globals: {}, args: {"example":"replay-final-frame"}, parameters: {"exampleId":"replay-final-frame","blastFrame":"both"}, render };
