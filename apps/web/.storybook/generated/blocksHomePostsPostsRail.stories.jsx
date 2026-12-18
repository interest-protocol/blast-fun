import examples from "../../src/components/blast-ui/blocks/home/posts/PostsRail.example.tsx";
export default { title: "Blocks/home/posts/PostsRail", argTypes: {"example":{"control":"select","options":["posts-rail","posts-rail-talk"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_posts_rail = { name: "Most traded", tags: ["blast-desktop"], globals: {}, args: {"example":"posts-rail"}, parameters: {"exampleId":"posts-rail","blastFrame":"desktop"}, render };
export const Story_posts_rail_talk = { name: "Most traded, quiet board (one coin)", tags: ["blast-desktop"], globals: {}, args: {"example":"posts-rail-talk"}, parameters: {"exampleId":"posts-rail-talk","blastFrame":"desktop"}, render };
