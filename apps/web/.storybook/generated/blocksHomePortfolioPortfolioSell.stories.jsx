import examples from "../../src/components/blast-ui/blocks/home/portfolio/PortfolioSell.example.tsx";
export default { title: "Blocks/home/portfolio/PortfolioSell", argTypes: {"example":{"control":"select","options":["portfolio-sell-busy"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_portfolio_sell_busy = { name: "Portfolio sheet, Stone Cut selling (busy in place)", tags: ["blast-desktop"], globals: {}, args: {"example":"portfolio-sell-busy"}, parameters: {"exampleId":"portfolio-sell-busy","blastFrame":"desktop"}, render };
