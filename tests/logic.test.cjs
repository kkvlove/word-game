// WORDROP logic tests — run with: node tests/logic.test.cjs
// Uses a seeded RNG so every scripted game is reproducible.
'use strict';
const fs = require('fs');
const path = require('path');
const L = require('../src/logic.js');

const words = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'words.json'), 'utf8'));
L.setWordList(words);

let failures = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS' : 'FAIL') + ' - ' + name + (detail !== undefined ? ' ' + detail : ''));
  if (!ok) failures++;
}
function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

// Seeded RNG (mulberry32).
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 1. word list
check('words loaded: 1769', L.wordCount() === 1769, 'n=' + L.wordCount());
check("isWord('cat')", L.isWord('cat') === true);
check("isWord('quiz')", L.isWord('quiz') === true);
check("isWord('zzq') is false", L.isWord('zzq') === false);
check("isWord('ca') too short", L.isWord('ca') === false);

// 2. seeded determinism: same seed, same board after 40 spawns
function playSpawns(seed, n) {
  const g = L.createGame(mulberry32(seed));
  for (let i = 0; i < n; i++) { if (L.spawnLetter(g) === null) break; }
  return L.boardText(g);
}
check('seeded spawns reproducible', playSpawns(42, 40) === playSpawns(42, 40));
check('different seeds differ', playSpawns(42, 40) !== playSpawns(7, 40));
check('40 spawns place 40 tiles', (playSpawns(42, 40).match(/[A-Z]/g) || []).length === 40);

// 3. spawn fills the lowest empty cell; a full column ends the game
{
  const g = L.createGame(mulberry32(1));
  for (let r = 0; r < 9; r++) L.placeTile(g, 3, r, 'E');
  check('full column height 9', L.columnHeight(g, 3) === 9);
  check('lowest empty row of full column is -1', L.lowestEmptyRow(g, 3) === -1);
}
{
  // Force every spawn into column 0 by rigging the rng, until it fills.
  let calls = 0;
  const g = L.createGame(() => { calls++; return calls % 3 === 1 ? 0.0 : 0.5; });
  let placed = null;
  for (let i = 0; i < 40 && !g.over; i++) placed = L.spawnLetter(g);
  check('column-full ends the game', g.over === true && g.overReason === 'column-full', 'spawns=' + g.spawns);
  check('spawn after over returns null', L.spawnLetter(g) === null);
}

// 4. scripted word CAT clears tiles, drops the tile above, scores points
{
  const g = L.createGame(mulberry32(9));
  L.placeTile(g, 0, 8, 'C');
  L.placeTile(g, 1, 8, 'A');
  L.placeTile(g, 2, 8, 'T');
  L.placeTile(g, 0, 7, 'X'); // sits above the C; must drop after the clear
  L.selectTile(g, L.idx(0, 8));
  L.selectTile(g, L.idx(1, 8));
  L.selectTile(g, L.idx(2, 8));
  check('selected word is cat', L.selectedWord(g) === 'cat');
  const res = L.submitWord(g);
  check('CAT submits ok', res.ok === true && res.word === 'cat' && res.points > 0, JSON.stringify(res));
  check('score grew', g.score === res.points && g.score > 0);
  check('tiles cleared', g.grid[L.idx(1, 8)] === null && g.grid[L.idx(2, 8)] === null);
  check('gravity dropped X to the bottom', g.grid[L.idx(0, 8)] !== null && g.grid[L.idx(0, 8)].letter === 'X');
  check('wordsFound records cat', eq(g.wordsFound, ['cat']));
  check('streak is 1', g.streak === 1);
}

// 5. invalid word is a miss: streak resets, tiles stay
{
  const g = L.createGame(mulberry32(9));
  g.streak = 3;
  L.placeTile(g, 0, 8, 'X');
  L.placeTile(g, 1, 8, 'Z');
  L.placeTile(g, 2, 8, 'Q');
  L.selectTile(g, L.idx(0, 8));
  L.selectTile(g, L.idx(1, 8));
  L.selectTile(g, L.idx(2, 8));
  const res = L.submitWord(g);
  check('XZQ rejected as not-a-word', res.ok === false && res.reason === 'not-a-word');
  check('miss resets streak', g.streak === 0);
  check('miss leaves tiles in place', g.grid[L.idx(0, 8)] !== null && g.grid[L.idx(1, 8)] !== null);
}

// 6. too short
{
  const g = L.createGame(mulberry32(9));
  L.placeTile(g, 0, 8, 'C');
  L.placeTile(g, 1, 8, 'A');
  L.selectTile(g, L.idx(0, 8));
  L.selectTile(g, L.idx(1, 8));
  const res = L.submitWord(g);
  check('two letters is too-short', res.ok === false && res.reason === 'too-short');
}

// 7. scoring math
check("wordScore CAT = 5", L.wordScore('cat', [false, false, false], 0) === 5);
check("wordScore QUIZ = 27", L.wordScore('quiz', [false, false, false, false], 0) === 27);
check('gold C doubles: CAT with gold C = 8', L.wordScore('cat', [true, false, false], 0) === 8);
check('streak multiplier applies', L.wordScore('cat', [false, false, false], 10) === 10);
check('longer word beats short word', L.wordScore('planet', [false, false, false, false, false, false], 0) > L.wordScore('cat', [false, false, false], 0));

// 8. levels and fall speed
check('level 1 at 0 words', L.levelFor(0) === 1);
check('level 2 at 5 words', L.levelFor(5) === 2);
check('level 3 at 10 words', L.levelFor(10) === 3);
check('fall 2600ms at level 1', L.fallMsFor(1) === 2600);
check('fall 900ms floor', L.fallMsFor(10) === 900 && L.fallMsFor(99) === 900);

// 9. selection rules
{
  const g = L.createGame(mulberry32(9));
  for (let c = 0; c < 7; c++) L.placeTile(g, c, 8, 'E');
  L.placeTile(g, 0, 7, 'E');
  for (let c = 0; c < 7; c++) check('select tile ' + c, L.selectTile(g, L.idx(c, 8)) === true);
  check('8th selection refused (max 7)', L.selectTile(g, L.idx(0, 7)) === false && g.selected.length === 7);
  const last = g.selected[g.selected.length - 1];
  check('clicking last selected tile unselects it', L.selectTile(g, last) === true && g.selected.indexOf(last) < 0);
  check('selecting an empty cell fails', L.selectTile(g, L.idx(0, 0)) === false);
}

// 10. six scripted CAT clears: level rises, score grows
{
  const g = L.createGame(mulberry32(9));
  let ok = 0;
  for (let round = 0; round < 6; round++) {
    L.placeTile(g, 0, 8, 'C');
    L.placeTile(g, 1, 8, 'A');
    L.placeTile(g, 2, 8, 'T');
    L.selectTile(g, L.idx(0, 8));
    L.selectTile(g, L.idx(1, 8));
    L.selectTile(g, L.idx(2, 8));
    const res = L.submitWord(g);
    if (res.ok) ok++;
  }
  check('6 scripted words all clear', ok === 6);
  check('level 2 after 5 words', g.level === 2, 'level=' + g.level);
  check('streak 6 after 6 clears', g.streak === 6);
  check('score is 5+6+6+7+7+8=39 with streak bonus', g.score === 39, 'score=' + g.score);
}

// 11. hints: find a word on the board, spend them, run out
{
  const g = L.createGame(mulberry32(9));
  check('hint on empty board is null', L.findHint(g) === null);
  check('useHint on empty board is null', L.useHint(g) === null);
  check('3 hints per game at start', g.hintsLeft === 3);
  L.placeTile(g, 0, 8, 'C');
  L.placeTile(g, 1, 8, 'A');
  L.placeTile(g, 2, 8, 'T');
  const hint = L.findHint(g);
  check('hint finds a 3-letter word on a CAT board', hint !== null && hint.word.length === 3, JSON.stringify(hint));
  check('hint word is in the list', hint !== null && L.isWord(hint.word) === true);
  check('hint tiles spell the hint word', hint !== null && hint.tiles.length === hint.word.length &&
    hint.tiles.every((t) => g.grid[t] !== null) &&
    hint.tiles.map((t) => g.grid[t].letter).join('').toLowerCase() === hint.word);
  check('findHint does not spend a hint', g.hintsLeft === 3);
  const used = L.useHint(g);
  check('useHint spends one hint', used !== null && g.hintsLeft === 2);
  L.useHint(g);
  L.useHint(g);
  check('hints run out after 3', g.hintsLeft === 0 && L.useHint(g) === null);
}
{
  // PLANET tiles: the hint must prefer the 6-letter word over shorter ones.
  const g = L.createGame(mulberry32(9));
  const letters = ['P', 'L', 'A', 'N', 'E', 'T'];
  for (let c = 0; c < letters.length; c++) L.placeTile(g, c, 8, letters[c]);
  const hint = L.findHint(g);
  check('hint prefers the longest word (planet)', hint !== null && hint.word === 'planet', JSON.stringify(hint));
  check('planet hint tiles spell planet', hint !== null &&
    hint.tiles.map((t) => g.grid[t].letter).join('').toLowerCase() === 'planet');
}

console.log('');
console.log('FAILURES: ' + (failures === 0 ? 'none' : failures));
process.exit(failures === 0 ? 0 : 1);
