import { mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Storybook discovers static exports. Each export calls the same fixture as /dev/ui.
export function writeStories(web, groups) {
  const dir = join(web, '.storybook/generated');
  mkdirSync(dir, {recursive:true});
  for (const name of readdirSync(dir)) {
    if (name.endsWith('.stories.jsx')) unlinkSync(join(dir, name));
  }
  for (const group of groups) {
    const title = (group.layer === 3 ? 'Blocks/' : 'Components/') + group.relative.replace(/^kit\//,'').replace(/^blocks\//,'');
    const argTypes = { example: { control: 'select', options: group.examples.map(ex => ex.id) } };
    const lines = [
      'import examples from "../../' + group.examplePath + '";',
      'export default { title: ' + JSON.stringify(title) + ', argTypes: ' + JSON.stringify(argTypes) + ' };',
      'const render = ({ example }) => examples.find(x => x.id === example).render();',
    ];
    for (const {id, frame, title: label} of group.examples) {
      const key = 'Story_' + id.replaceAll('-', '_');
      const params = { exampleId: id, blastFrame: frame };
      const globals = frame === 'phone' ? { viewport: { value: 'blastPhone', isRotated: false } } : {};
      lines.push('export const ' + key + ' = { name: ' + JSON.stringify(label) +
        ', tags: ' + JSON.stringify(['blast-' + frame]) + ', globals: ' + JSON.stringify(globals) + ', args: ' + JSON.stringify({ example: id }) + ', parameters: ' + JSON.stringify(params) + ', render };');
    }
    writeFileSync(join(dir, group.importName + '.stories.jsx'), lines.join('\n') + '\n');
  }
}
