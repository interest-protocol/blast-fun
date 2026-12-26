import { readFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';

const [, , title, file] = process.argv;
const lines = stripVTControlCharacters(readFileSync(file, 'utf8')).split(/\r?\n/)
  .filter(line => line.trim() && !/^\s*(?:✔|✓|ok \d+\b|npm error (?:command|path|workspace|location))/.test(line));
const failures = lines.filter(line => /✖|× |not ok|test at |AssertionError|error TS\d+|failed:/i.test(line));
const diagnostics = lines.filter(line => /error\b|\.\w+:[0-9]+|\.tsx?\b|\.css\b/i.test(line));
const excerpt = [...new Set([...failures.slice(-15), ...diagnostics.slice(0, 15), ...lines.slice(-10)])]
  .map(line => '    ' + line.slice(0, 320)).join('\n');
console.log(`### Failed — ${title}\n\n${excerpt}\n`);
