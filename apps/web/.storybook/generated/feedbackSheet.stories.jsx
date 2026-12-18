import examples from "../../src/components/blast-ui/FeedbackSheet.example.tsx";
export default { title: "Components/FeedbackSheet", argTypes: {"example":{"control":"select","options":["feedback-request","feedback-message","feedback-sending","feedback-error","feedback-sent"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_feedback_request = { name: "Feature request", tags: ["blast-both"], globals: {}, args: {"example":"feedback-request"}, parameters: {"exampleId":"feedback-request","blastFrame":"both"}, render };
export const Story_feedback_message = { name: "Feedback draft", tags: ["blast-both"], globals: {}, args: {"example":"feedback-message"}, parameters: {"exampleId":"feedback-message","blastFrame":"both"}, render };
export const Story_feedback_sending = { name: "Sending", tags: ["blast-both"], globals: {}, args: {"example":"feedback-sending"}, parameters: {"exampleId":"feedback-sending","blastFrame":"both"}, render };
export const Story_feedback_error = { name: "Failed send and retry", tags: ["blast-both"], globals: {}, args: {"example":"feedback-error"}, parameters: {"exampleId":"feedback-error","blastFrame":"both"}, render };
export const Story_feedback_sent = { name: "Confirmation", tags: ["blast-both"], globals: {}, args: {"example":"feedback-sent"}, parameters: {"exampleId":"feedback-sent","blastFrame":"both"}, render };
