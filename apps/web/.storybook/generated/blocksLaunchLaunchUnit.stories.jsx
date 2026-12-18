import examples from "../../src/components/blast-ui/blocks/launch/LaunchUnit.example.tsx";
export default { title: "Blocks/launch/LaunchUnit", argTypes: {"example":{"control":"select","options":["launch-unit-sui","launch-unit-usdc","launch-unit-symbol","launch-unit-test"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_launch_unit_sui = { name: "SUI drop", tags: ["blast-both"], globals: {}, args: {"example":"launch-unit-sui"}, parameters: {"exampleId":"launch-unit-sui","blastFrame":"both"}, render };
export const Story_launch_unit_usdc = { name: "Quote icon", tags: ["blast-both"], globals: {}, args: {"example":"launch-unit-usdc"}, parameters: {"exampleId":"launch-unit-usdc","blastFrame":"both"}, render };
export const Story_launch_unit_symbol = { name: "Quote with symbol", tags: ["blast-both"], globals: {}, args: {"example":"launch-unit-symbol"}, parameters: {"exampleId":"launch-unit-symbol","blastFrame":"both"}, render };
export const Story_launch_unit_test = { name: "Test SUI", tags: ["blast-both"], globals: {}, args: {"example":"launch-unit-test"}, parameters: {"exampleId":"launch-unit-test","blastFrame":"both"}, render };
