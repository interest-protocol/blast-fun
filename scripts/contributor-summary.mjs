import { readFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';

const [, , title, file] = process.argv;
const lines = stripVTControlCharacters(readFileSync(file, 'utf8')).split(/\r?\n/).filter(Boolean);
const diagnostics = lines.filter(line =>
  /✖|× |not ok|test at |error\b|failed:|\.\w+:[0-9]+|\.tsx?\b|\.css\b/i.test(line)
);
const excerpt = [...new Set([...diagnostics.slice(0, 25), ...lines.slice(-10)])]
  .map(line => '    ' + line.slice(0, 320)).join('\n');
console.log(`### Failed — ${title}\n\n${excerpt}\n`);
