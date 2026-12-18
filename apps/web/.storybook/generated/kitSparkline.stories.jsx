import examples from "../../src/components/blast-ui/kit/Sparkline.example.tsx";
export default { title: "Components/Sparkline", argTypes: {"example":{"control":"select","options":["spark-row-phone","spark-row-desktop","spark-forms"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_spark_row_phone = { name: "Phone list row, after the ticker (up)", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"spark-row-phone"}, parameters: {"exampleId":"spark-row-phone","blastFrame":"phone"}, render };
export const Story_spark_row_desktop = { name: "Desktop list row (down)", tags: ["blast-desktop"], globals: {}, args: {"example":"spark-row-desktop"}, parameters: {"exampleId":"spark-row-desktop","blastFrame":"desktop"}, render };
export const Story_spark_forms = { name: "Every form; a flat line; two points", tags: ["blast-both"], globals: {}, args: {"example":"spark-forms"}, parameters: {"exampleId":"spark-forms","blastFrame":"both"}, render };
