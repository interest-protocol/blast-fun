import examples from "../../src/components/blast-ui/DateStamp.example.tsx";
export default { title: "Components/DateStamp", argTypes: {"example":{"control":"select","options":["date-stamp-copy","date-stamp-clock","date-stamp-plain","date-stamp-missing"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_date_stamp_copy = { name: "Short date: hover shows the exact UTC time, a press copies it", tags: ["blast-both"], globals: {}, args: {"example":"date-stamp-copy"}, parameters: {"exampleId":"date-stamp-copy","blastFrame":"both"}, render };
export const Story_date_stamp_clock = { name: "Date with time of day", tags: ["blast-both"], globals: {}, args: {"example":"date-stamp-clock"}, parameters: {"exampleId":"date-stamp-clock","blastFrame":"both"}, render };
export const Story_date_stamp_plain = { name: "Inside another control", tags: ["blast-both"], globals: {}, args: {"example":"date-stamp-plain"}, parameters: {"exampleId":"date-stamp-plain","blastFrame":"both"}, render };
export const Story_date_stamp_missing = { name: "No date", tags: ["blast-both"], globals: {}, args: {"example":"date-stamp-missing"}, parameters: {"exampleId":"date-stamp-missing","blastFrame":"both"}, render };
