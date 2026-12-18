import examples from "../../src/components/blast-ui/kit/MetricButton.example.tsx";
export default { title: "Components/MetricButton", argTypes: {"example":{"control":"select","options":["coin-metric"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_metric = { name: "Selected range", tags: ["blast-both"], globals: {}, args: {"example":"coin-metric"}, parameters: {"exampleId":"coin-metric","blastFrame":"both"}, render };
