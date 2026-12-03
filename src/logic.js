// WORDROP core logic — pure functions, no DOM, no clock, no network.
//
// The browser game inlines this file; the node tests require it. The word
// list arrives as a global array named WORDROP_WORDS (inlined before this
// file in the built page) or through setWordList(). Randomness always comes
// from an injected rng() returning [0, 1): the browser passes Math.random,
// the tests pass a seeded generator, so a scripted game is reproducible.
//
// Grid: COLS columns, ROWS rows. Index = row * COLS + col, row 0 is the top.
// A tile is { letter, gold } or null. Letters fall from the top: each tick
// spawns one letter into the lowest empty cell of a random column. The
// player selects tiles in click order to spell a word of 3+ letters; a valid
// word clears its tiles, the tiles above drop, and the score grows. The game
// ends when a spawn fills a column completely.

var COLS = 7;
var ROWS = 9;
var MIN_WORD = 3;
var MAX_SELECT = 7;

var LETTER_VALUES = {
  A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1, J: 8, K: 5, L: 1,
  M: 3, N: 1, O: 1, P: 3, Q: 10, R: 1, S: 1, T: 1, U: 1, V: 4, W: 4, X: 8,
  Y: 4, Z: 10,
};

// Spawn weights per 100 tiles: common letters fall more often, so real
// words keep showing up instead of alphabet soup.
var LETTER_BAG = [
  ['A', 9], ['B', 2], ['C', 2], ['D', 4], ['E', 12], ['F', 2], ['G', 3],
  ['H', 2], ['I', 9], ['J', 1], ['K', 1], ['L', 4], ['M', 2], ['N', 6],
  ['O', 8], ['P', 2], ['Q', 1], ['R', 6], ['S', 4], ['T', 6], ['U', 4],
  ['V', 2], ['W', 2], ['X', 1], ['Y', 2], ['Z', 1],
];
var BAG_TOTAL = 0;
for (var bi = 0; bi < LETTER_BAG.length; bi++) BAG_TOTAL += LETTER_BAG[bi][1];

var GOLD_CHANCE = 0.08; // a gold tile doubles its letter value
var LEVEL_EVERY_WORDS = 5; // one level per 5 cleared words
var FALL_START_MS = 2600;
var FALL_STEP_MS = 200;
var FALL_MIN_MS = 900;

var WORD_SET = null;
var WORD_LIST = null;
var HINTS_PER_GAME = 3; // hints per game: the Hint button spots a word already on the board

function setWordList(list) {
  WORD_SET = new Set(list);
  WORD_LIST = list.slice();
  return WORD_SET.size;
}

if (typeof WORDROP_WORDS !== 'undefined' && WORDROP_WORDS) {
  setWordList(WORDROP_WORDS);
}

function wordsLoaded() {
  return WORD_SET !== null;
}

function wordCount() {
  return WORD_SET ? WORD_SET.size : 0;
}

function isWord(w) {
  if (!WORD_SET) throw new Error('wordrop: word list not loaded');
  return w.length >= MIN_WORD && WORD_SET.has(w);
}

function letterValue(ch) {
  return LETTER_VALUES[ch] || 1;
}

function pickLetter(rng) {
  var roll = rng() * BAG_TOTAL;
  for (var i = 0; i < LETTER_BAG.length; i++) {
    roll -= LETTER_BAG[i][1];
    if (roll < 0) return LETTER_BAG[i][0];
  }
  return 'E';
}

function createGame(rng) {
  var grid = [];
  for (var i = 0; i < COLS * ROWS; i++) grid.push(null);
  return {
    grid: grid,
    score: 0,
    wordsCleared: 0,
    wordsFound: [],
    streak: 0,
    bestStreak: 0,
    hintsLeft: HINTS_PER_GAME,
    level: 1,
    spawns: 0,
    over: false,
    overReason: null,
    selected: [],
    rng: rng || Math.random,
  };
}

function idx(col, row) {
  return row * COLS + col;
}

function columnHeight(state, col) {
  var h = 0;
  for (var r = 0; r < ROWS; r++) {
    if (state.grid[idx(col, r)] !== null) h++;
  }
  return h;
}

function lowestEmptyRow(state, col) {
  for (var r = ROWS - 1; r >= 0; r--) {
    if (state.grid[idx(col, r)] === null) return r;
  }
  return -1;
}

// Test hook and spawn helper: put a tile at an exact cell.
function placeTile(state, col, row, letter, gold) {
  state.grid[idx(col, row)] = { letter: letter, gold: !!gold };
  return idx(col, row);
}

// One tick: drop a letter into a random column. Returns the placed tile or
// null when the game ends. A column that becomes completely full ends it.
function spawnLetter(state) {
  if (state.over) return null;
  var col = Math.floor(state.rng() * COLS);
  var row = lowestEmptyRow(state, col);
  if (row < 0) {
    state.over = true;
    state.overReason = 'column-full';
    return null;
  }
  var tile = {
    letter: pickLetter(state.rng),
    gold: state.rng() < GOLD_CHANCE,
  };
  state.grid[idx(col, row)] = tile;
  state.spawns++;
  if (columnHeight(state, col) >= ROWS) {
    state.over = true;
    state.overReason = 'column-full';
  }
  return { col: col, row: row, letter: tile.letter, gold: tile.gold };
}

// Click a tile: append it to the selection, or unselect it when it is the
// last one selected. Clicking an earlier selected tile does nothing.
function selectTile(state, index) {
  if (state.over) return false;
  if (index < 0 || index >= COLS * ROWS) return false;
  if (state.grid[index] === null) return false;
  var at = state.selected.indexOf(index);
  if (at >= 0) {
    if (at === state.selected.length - 1) state.selected.splice(at, 1);
    return true;
  }
  if (state.selected.length >= MAX_SELECT) return false;
  state.selected.push(index);
  return true;
}

function selectedWord(state) {
  var w = '';
  for (var i = 0; i < state.selected.length; i++) {
    var t = state.grid[state.selected[i]];
    if (t) w += t.letter;
  }
  return w.toLowerCase();
}

// Points for a word: letter values (gold doubles), a length bonus, and a
// streak multiplier that rewards clearing word after word without a miss.
function wordScore(word, goldFlags, streakBefore) {
  var base = 0;
  for (var i = 0; i < word.length; i++) {
    var v = letterValue(word[i].toUpperCase());
    if (goldFlags && goldFlags[i]) v *= 2;
    base += v;
  }
  var lengthBonus = word.length >= 6 ? 15 : word.length >= 5 ? 10 : word.length >= 4 ? 5 : 0;
  var streakMult = 1 + 0.1 * Math.min(streakBefore, 10);
  return Math.round((base + lengthBonus) * streakMult);
}

function levelFor(wordsCleared) {
  return 1 + Math.floor(wordsCleared / LEVEL_EVERY_WORDS);
}

function fallMsFor(level) {
  return Math.max(FALL_MIN_MS, FALL_START_MS - (level - 1) * FALL_STEP_MS);
}

// Submit the selected tiles. A valid word clears them and drops the tiles
// above; anything else is a miss and breaks the streak.
function submitWord(state) {
  var word = selectedWord(state);
  var picked = state.selected.slice();
  if (word.length < MIN_WORD) {
    state.selected = [];
    return { ok: false, word: word, reason: 'too-short' };
  }
  if (!isWord(word)) {
    state.streak = 0;
    state.selected = [];
    return { ok: false, word: word, reason: 'not-a-word' };
  }
  var goldFlags = [];
  for (var i = 0; i < picked.length; i++) {
    var t = state.grid[picked[i]];
    goldFlags.push(t ? t.gold : false);
  }
  var points = wordScore(word, goldFlags, state.streak);
  for (var j = 0; j < picked.length; j++) state.grid[picked[j]] = null;
  applyGravity(state);
  state.score += points;
  state.wordsCleared++;
  state.wordsFound.push(word);
  state.streak++;
  if (state.streak > state.bestStreak) state.bestStreak = state.streak;
  state.level = levelFor(state.wordsCleared);
  state.selected = [];
  return { ok: true, word: word, points: points, score: state.score, streak: state.streak, level: state.level };
}

// Find one word the board can spell right now, preferring the longest one.
// Scans the word list in order and keeps the first longest word whose
// letters all appear on the board, then claims one tile per letter. Returns
// { word, tiles } or null when the board holds no word at all. The search is
// deterministic: same board, same hint, every time.
function findHint(state) {
  if (!WORD_LIST) return null;
  var counts = {};
  var tilesByLetter = {};
  for (var i = 0; i < state.grid.length; i++) {
    var t = state.grid[i];
    if (!t) continue;
    counts[t.letter] = (counts[t.letter] || 0) + 1;
    if (!tilesByLetter[t.letter]) tilesByLetter[t.letter] = [];
    tilesByLetter[t.letter].push(i);
  }
  var best = null;
  for (var w = 0; w < WORD_LIST.length; w++) {
    var word = WORD_LIST[w];
    if (best && word.length <= best.word.length) continue;
    var need = {};
    var fits = true;
    for (var k = 0; k < word.length; k++) {
      var ch = word[k].toUpperCase();
      need[ch] = (need[ch] || 0) + 1;
      if (need[ch] > (counts[ch] || 0)) { fits = false; break; }
    }
    if (fits) best = { word: word, need: need };
  }
  if (!best) return null;
  var tiles = [];
  for (var m = 0; m < best.word.length; m++) {
    tiles.push(tilesByLetter[best.word[m].toUpperCase()].shift());
  }
  return { word: best.word, tiles: tiles };
}

// Spend one hint. Returns the hint, or null when the game is over, the
// hints have run out, or the board holds no word. Using a hint never moves
// or removes any tile; it only points at the word.
function useHint(state) {
  if (state.over || state.hintsLeft <= 0) return null;
  var hint = findHint(state);
  if (!hint) return null;
  state.hintsLeft--;
  return hint;
}

function clearSelection(state) {
  state.selected = [];
}

// After tiles vanish, the tiles above each cleared cell drop down.
function applyGravity(state) {
  for (var c = 0; c < COLS; c++) {
    var stack = [];
    for (var r = ROWS - 1; r >= 0; r--) {
      var t = state.grid[idx(c, r)];
      if (t !== null) stack.push(t);
    }
    for (var r2 = ROWS - 1; r2 >= 0; r2--) {
      state.grid[idx(c, r2)] = stack.length > 0 ? stack.shift() : null;
    }
  }
}

function fallMs(state) {
  return fallMsFor(state.level);
}

function boardText(state) {
  var lines = [];
  for (var r = 0; r < ROWS; r++) {
    var line = '';
    for (var c = 0; c < COLS; c++) {
      var t = state.grid[idx(c, r)];
      line += t ? t.letter : '.';
    }
    lines.push(line);
  }
  return lines.join('\n');
}

var WordropLogic = {
  COLS: COLS,
  ROWS: ROWS,
  MIN_WORD: MIN_WORD,
  MAX_SELECT: MAX_SELECT,
  GOLD_CHANCE: GOLD_CHANCE,
  HINTS_PER_GAME: HINTS_PER_GAME,
  setWordList: setWordList,
  wordsLoaded: wordsLoaded,
  wordCount: wordCount,
  isWord: isWord,
  letterValue: letterValue,
  pickLetter: pickLetter,
  createGame: createGame,
  idx: idx,
  columnHeight: columnHeight,
  lowestEmptyRow: lowestEmptyRow,
  placeTile: placeTile,
  spawnLetter: spawnLetter,
  selectTile: selectTile,
  selectedWord: selectedWord,
  wordScore: wordScore,
  levelFor: levelFor,
  fallMsFor: fallMsFor,
  fallMs: fallMs,
  submitWord: submitWord,
  findHint: findHint,
  useHint: useHint,
  clearSelection: clearSelection,
  applyGravity: applyGravity,
  boardText: boardText,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = WordropLogic;
}
