// WORDROP browser wiring — DOM, timer, keyboard, sound. No network: the
// word list and the logic are inlined into the same page by main.ts.
(function () {
  'use strict';
  var L = WordropLogic;
  var COLS = L.COLS;
  var ROWS = L.ROWS;

  var state = null;
  var timer = null;
  var running = false;
  var paused = false;
  var highScore = 0;
  try { highScore = parseInt(window.localStorage.getItem('wordrop-high') || '0', 10) || 0; } catch (e) { highScore = 0; }

  var boardEl = document.getElementById('board');
  var wordbarEl = document.getElementById('wordbar');
  var feedbackEl = document.getElementById('feedback');
  var scoreEl = document.getElementById('score');
  var levelEl = document.getElementById('level');
  var streakEl = document.getElementById('streak');
  var wordsEl = document.getElementById('words');
  var bestEl = document.getElementById('best');
  var lastwordsEl = document.getElementById('lastwords');
  var startOverlay = document.getElementById('start-overlay');
  var overOverlay = document.getElementById('over-overlay');
  var finalScoreEl = document.getElementById('final-score');
  var finalWordsEl = document.getElementById('final-words');
  var submitBtn = document.getElementById('submit-btn');
  var clearBtn = document.getElementById('clear-btn');
  var pauseBtn = document.getElementById('pause-btn');
  var restartBtn = document.getElementById('restart-btn');
  var startBtn = document.getElementById('start-btn');
  var againBtn = document.getElementById('again-btn');

  // Tiny beeps from the Web Audio API — generated locally, no audio files.
  var audioCtx = null;
  function beep(freq, ms) {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      var o = audioCtx.createOscillator();
      var g = audioCtx.createGain();
      o.frequency.value = freq;
      o.connect(g);
      g.connect(audioCtx.destination);
      g.gain.setValueAtTime(0.08, audioCtx.currentTime);
      o.start();
      o.stop(audioCtx.currentTime + ms / 1000);
    } catch (e) { /* sound is optional; the game plays on without it */ }
  }

  function buildCells() {
    boardEl.innerHTML = '';
    for (var i = 0; i < COLS * ROWS; i++) {
      var d = document.createElement('div');
      d.className = 'cell';
      d.dataset.index = String(i);
      d.addEventListener('click', onCellClick);
      boardEl.appendChild(d);
    }
  }

  function render() {
    var cells = boardEl.children;
    for (var i = 0; i < cells.length; i++) {
      var t = state.grid[i];
      var el = cells[i];
      el.textContent = t ? t.letter : '';
      el.classList.toggle('filled', !!t);
      el.classList.toggle('gold', !!(t && t.gold));
      el.classList.toggle('selected', state.selected.indexOf(i) >= 0);
    }
    var w = L.selectedWord(state);
    wordbarEl.innerHTML = w
      ? w.toUpperCase()
      : '<span class="hint">click letters, or type, to spell a word</span>';
    scoreEl.textContent = String(state.score);
    levelEl.textContent = String(state.level);
    streakEl.textContent = state.streak > 1 ? state.streak + 'x' : String(state.streak);
    wordsEl.textContent = String(state.wordsCleared);
    bestEl.textContent = String(Math.max(highScore, state.score));
    submitBtn.disabled = !running || paused || state.selected.length < L.MIN_WORD;
    clearBtn.disabled = !running || paused || state.selected.length === 0;
    pauseBtn.disabled = !running;
    pauseBtn.textContent = paused ? 'Resume' : 'Pause';
    var recent = state.wordsFound.slice(-6).slice().reverse();
    lastwordsEl.textContent = recent.length ? 'Recent words: ' + recent.join('  ') : '';
  }

  function showFeedback(msg) {
    feedbackEl.textContent = msg;
  }

  function scheduleTick() {
    clearTimeout(timer);
    if (!running || paused || state.over) return;
    timer = setTimeout(function () {
      if (!running || paused || state.over) return;
      L.spawnLetter(state);
      if (state.over) { endGame(); return; }
      render();
      scheduleTick();
    }, L.fallMs(state));
  }

  function onCellClick(ev) {
    if (!running || paused || state.over) return;
    var i = parseInt(ev.currentTarget.dataset.index, 10);
    if (L.selectTile(state, i)) {
      beep(520, 40);
      render();
    }
  }

  function submit() {
    if (!running || paused || state.over) return;
    var res = L.submitWord(state);
    if (res.ok) {
      beep(660, 70);
      setTimeout(function () { beep(880, 90); }, 70);
      showFeedback('+' + res.points + '  ' + res.word.toUpperCase() +
        (res.streak > 1 ? '  — streak ' + res.streak + 'x!' : '') +
        (res.level > 1 ? '  Level ' + res.level : ''));
    } else {
      beep(180, 120);
      wordbarEl.classList.remove('shake');
      void wordbarEl.offsetWidth;
      wordbarEl.classList.add('shake');
      showFeedback(res.reason === 'too-short'
        ? 'Too short — words need at least 3 letters.'
        : 'Not a word I know: ' + res.word.toUpperCase());
    }
    render();
  }

  function newGame() {
    state = L.createGame(Math.random);
    running = true;
    paused = false;
    startOverlay.style.display = 'none';
    overOverlay.style.display = 'none';
    showFeedback('Spell a word of 3+ letters before the columns fill up!');
    // A gentle start: a few tiles already on the board.
    for (var k = 0; k < 5; k++) L.spawnLetter(state);
    render();
    scheduleTick();
  }

  function endGame() {
    running = false;
    clearTimeout(timer);
    if (state.score > highScore) {
      highScore = state.score;
      try { window.localStorage.setItem('wordrop-high', String(highScore)); } catch (e) { /* ignore */ }
    }
    finalScoreEl.textContent = String(state.score);
    finalWordsEl.textContent = state.wordsCleared + ' words cleared' +
      (state.wordsFound.length ? ' — best: ' + bestWord(state).toUpperCase() : '') +
      ' — best streak ' + state.bestStreak + 'x';
    overOverlay.style.display = 'flex';
    showFeedback('Game over — a column filled to the top.');
    render();
  }

  function bestWord(s) {
    var best = '';
    for (var i = 0; i < s.wordsFound.length; i++) {
      if (s.wordsFound[i].length > best.length) best = s.wordsFound[i];
    }
    return best;
  }

  function togglePause() {
    if (!running || state.over) return;
    paused = !paused;
    showFeedback(paused ? 'Paused. Take a breath.' : 'Back to it!');
    render();
    scheduleTick();
  }

  submitBtn.addEventListener('click', submit);
  clearBtn.addEventListener('click', function () {
    if (!running || paused) return;
    L.clearSelection(state);
    render();
  });
  pauseBtn.addEventListener('click', togglePause);
  restartBtn.addEventListener('click', newGame);
  startBtn.addEventListener('click', newGame);
  againBtn.addEventListener('click', newGame);

  document.addEventListener('keydown', function (ev) {
    if (!running || state.over) return;
    if (ev.key === 'Enter') { submit(); return; }
    if (ev.key === 'Backspace') {
      ev.preventDefault();
      if (state.selected.length) { state.selected.pop(); render(); }
      return;
    }
    if (ev.key === 'Escape') { togglePause(); return; }
    if (ev.key === ' ') { ev.preventDefault(); submit(); return; }
    var ch = ev.key.toUpperCase();
    if (/^[A-Z]$/.test(ch) && !paused) {
      // Type a letter: take the lowest unselected tile showing it.
      for (var r = ROWS - 1; r >= 0; r--) {
        for (var c = 0; c < COLS; c++) {
          var i = L.idx(c, r);
          var t = state.grid[i];
          if (t && t.letter === ch && state.selected.indexOf(i) < 0) {
            if (L.selectTile(state, i)) { beep(520, 40); render(); }
            return;
          }
        }
      }
    }
  });

  buildCells();
  state = L.createGame(Math.random);
  render();
})();
