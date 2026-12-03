// WORDROP's entrypoint (Node 22, standard library only).
//
// Reads this repository's game source (src/index.template.html, src/style.css,
// src/logic.js, src/app.js, src/words.json), assembles one self-contained
// playable page, and writes it to the output directory as index.html plus a
// manifest.json describing the game. No clock, no randomness, no network
// anywhere in this file: run it twice and the two output trees are byte for
// byte the same.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? 'out');

function read(rel: string): string {
  return readFileSync(join(here, rel), 'utf8');
}

const template = read('src/index.template.html');
const style = read('src/style.css');
const logic = read('src/logic.js');
const app = read('src/app.js');
const wordsRaw = read('src/words.json');
const words: unknown = JSON.parse(wordsRaw);
if (!Array.isArray(words)) {
  process.stderr.write('wordrop: src/words.json is not an array\n');
  process.exit(1);
}
const seen = new Set<string>();
for (const w of words as unknown[]) {
  if (typeof w !== 'string' || !/^[a-z]{3,7}$/.test(w) || seen.has(w)) {
    process.stderr.write(`wordrop: bad word in src/words.json: ${String(w)}\n`);
    process.exit(1);
  }
  seen.add(w);
}
const wordList = words as string[];
const byLength: Record<string, number> = {};
for (const w of wordList) {
  const k = String(w.length);
  byLength[k] = (byLength[k] ?? 0) + 1;
}

const need = ['<!--STYLE-->', '<!--LOGIC-->', '<!--APP-->', '<!--WORDS-->'];
for (const marker of need) {
  if (!template.includes(marker)) {
    process.stderr.write(`wordrop: src/index.template.html is missing ${marker}\n`);
    process.exit(1);
  }
}

const page = template
  .replace('<!--STYLE-->', () => style)
  .replace('<!--LOGIC-->', () => logic)
  .replace('<!--APP-->', () => app)
  .replace('<!--WORDS-->', () => JSON.stringify(wordList));

if (page.includes('<!--')) {
  process.stderr.write('wordrop: a template marker survived assembly\n');
  process.exit(1);
}
const netMarker = 'http' + '://';
const secureMarker = 'http' + 's://';
if (page.includes(netMarker) || page.includes(secureMarker)) {
  process.stderr.write('wordrop: the built page holds a network address\n');
  process.exit(1);
}

const manifest = {
  game: 'WORDROP',
  version: 1,
  kind: 'falling-letter word game',
  board: { columns: 7, rows: 9 },
  words: { count: wordList.length, by_length: byLength, min_length: 3, max_length: 7 },
  rules: [
    'Letters fall one at a time into seven columns.',
    'Select tiles in order, or type letters, to spell a word of 3 or more letters, then submit.',
    'A valid word clears its tiles and the tiles above drop down.',
    'A column filled to the top ends the game.',
    'Stuck? The Hint button spots a word already on the board — 3 hints per game.',
  ],
  controls: {
    mouse: 'Click tiles to select them in order; click the last selected tile to unselect it.',
    keyboard: 'Type letters to select matching tiles, Backspace removes the last letter, Enter or Space submits, Escape pauses.',
    buttons: 'Submit word, Clear, Pause, Restart.',
  },
  scoring: [
    'Letter values follow the familiar tile values (1 for common letters, up to 10 for Q and Z).',
    'Longer words earn a length bonus (4 letters +5, 5 letters +10, 6 or more +15).',
    'Words cleared in a row without a miss build a streak multiplier of up to 2x.',
    'Gold tiles are worth double their letter value.',
    'Every 5 cleared words the rain falls faster (2600ms down to 900ms).',
  ],
  files: ['index.html'],
  notes: 'Self-contained: the page needs no network, no account and no setup. Open index.html in a browser and play.',
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'index.html'), page);
writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

process.stdout.write(
  `wordrop: ${wordList.length} words, built ${join(out, 'index.html')} (${page.length} bytes) and ${join(out, 'manifest.json')}\n`,
);
