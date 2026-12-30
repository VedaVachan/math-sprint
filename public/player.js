const socket = io();
const STORAGE_KEY = 'math-player';
const ROUND_MS = 30000;
const MAX_DIGITS = 4;

let state = null;

let currentRound = null; // { round, sums, solved, points } while a round is running
let typed = '';

// sessionStorage is per tab, so a refresh rejoins straight away. localStorage is shared,
// so a new tab only offers a rejoin button (otherwise you can't test with several tabs)
function loadMe(storage) {
  return JSON.parse(storage.getItem(STORAGE_KEY));
}

function forgetMe() {
  // another tab might have saved a different player, don't wipe that one
  const mine = loadMe(sessionStorage) || loadMe(localStorage);
  const saved = loadMe(localStorage);
  if (saved && saved.playerId === mine.playerId) localStorage.removeItem(STORAGE_KEY);
  sessionStorage.removeItem(STORAGE_KEY);
}

// also runs after every reconnect, not just on page load
socket.on('connect', () => {
  byId('banner').hidden = true;
  const me = loadMe(sessionStorage);
  if (me) socket.emit('rejoin', me.code, me.playerId);
});

socket.on('disconnect', (reason) => {
  // the server only kicks us when the same player gets opened in another tab
  const replaced = reason === 'io server disconnect';
  byId('banner').textContent = replaced
    ? 'You are playing in another tab.'
    : 'Connection lost. Reconnecting…';
  byId('banner').hidden = false;
});

socket.on('joined', (me) => {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(me));
  localStorage.setItem(STORAGE_KEY, JSON.stringify(me));
});

socket.on('room-closed', () => {
  const wasHost = state && state.isHost;
  forgetMe();
  showHome(wasHost ? '' : 'That game is over. Ask the host for a new code.');
});

// the join form, the host form and the host bar each have a line for problems
function showProblem(message) {
  for (const line of document.querySelectorAll('.problem')) line.textContent = message;
}
socket.on('problem', showProblem);

// only sent to a host who plays along
socket.on('host-state', renderHostBar);

function showHome(problem) {
  stopRound();
  state = null;
  byId('host-bar').hidden = true;
  showInvite(false);
  byId('rejoin').hidden = true;
  showProblem(problem);
  showScreen('home');
}

byId('join-form').addEventListener('submit', (event) => {
  event.preventDefault();
  showProblem('');
  socket.emit('join', byId('room').value, byId('name').value);
});

function leave() {
  socket.emit('leave');
  forgetMe();
  showHome('');
}
byId('leave').addEventListener('click', leave);
byId('leave-results').addEventListener('click', leave);

const codeInLink = (new URLSearchParams(location.search).get('room') || '').toUpperCase();
byId('room').value = codeInLink.slice(0, 4);
if (codeInLink) byId('name').focus();

const savedMe = loadMe(localStorage);
if (savedMe && (!codeInLink || codeInLink === savedMe.code)) {
  byId('rejoin').textContent = `Rejoin ${savedMe.code} as ${savedMe.name}`;
  byId('rejoin').hidden = false;
  byId('rejoin').addEventListener('click', () => {
    socket.emit('rejoin', savedMe.code, savedMe.playerId);
  });
}

function showBigWord(word, text) {
  byId('big-word').textContent = word;
  byId('big-text').textContent = text;
  showScreen('big');
}

socket.on('math-countdown', ({ round, msLeft }) => {
  if (!state) return;
  if (!state.alive) {
    showMessage('Spectating', `Round ${round} is being played. The results will show up here.`);
    return;
  }
  startClock(msLeft, (msLeft) => {
    showBigWord(Math.ceil(msLeft / 1000) || 'Go!', 'Get ready to solve some sums');
  });
});

// also sent when we rejoin mid-round, with the score the server has for us
socket.on('math-play', ({ round, sums, solved, points, msLeft }) => {
  if (!state || !state.alive) return;
  currentRound = { round, sums, solved, points };
  typed = '';
  showScreen('math');
  showSum();
  startClock(msLeft, (msLeft) => {
    byId('math-timer').style.width = `${(msLeft / ROUND_MS) * 100}%`;
    if (msLeft === 0) {
      showBigWord("Time's up!", scoreText(currentRound.points, currentRound.solved));
      stopRound();
    }
  });
});

// the server measures the speed, so the points come from there
socket.on('math-score', ({ round, points }) => {
  if (!currentRound || currentRound.round !== round) return;
  currentRound.points = points;
  showSum();
});

socket.on('math-more', ({ round, sums }) => {
  if (currentRound && currentRound.round === round) currentRound.sums = sums;
});

function stopRound() {
  stopClock();
  currentRound = null;
}

function showSum() {
  byId('math-score').textContent = scoreText(currentRound.points, currentRound.solved);
  byId('math-sum').textContent = currentRound.sums[currentRound.solved].text;
  byId('math-typed').textContent = typed;
}

function onKey(event) {
  const button = event.target.closest('button');
  // answers typed while offline would be lost, so wait for the rejoin
  if (!button || !currentRound || !socket.connected) return;

  const key = button.dataset.key;
  if (key === 'clear') typed = '';
  else if (key === 'back') typed = typed.slice(0, -1);
  else if (typed.length < MAX_DIGITS) typed += key;

  const { round, sums, solved } = currentRound;
  if (typed !== '' && Number(typed) === sums[solved].answer) {
    // the server checks this again and keeps the real score
    socket.emit('math-answer', { round, index: solved, value: Number(typed) });
    currentRound.solved += 1;
    typed = '';
    byId('math').animate([{ background: '#14c95a' }, { background: 'transparent' }], 250);
    if (navigator.vibrate) navigator.vibrate(30);
  }
  showSum();
}
byId('keypad').addEventListener('pointerdown', onKey);
byId('keypad').addEventListener('contextmenu', (event) => event.preventDefault());

function showMessage(title, text) {
  byId('message-name').textContent = state.name;
  byId('message-title').textContent = title;
  byId('message-text').textContent = text;
  // the host has a close button in the host bar instead
  byId('leave').hidden = state.isHost || state.phase !== 'lobby';
  showScreen('message');
}

socket.on('state', (newState) => {
  state = newState;
  stopRound();

  if (state.phase === 'lobby') {
    const text = state.isHost
      ? 'Press Start when everyone has joined.'
      : `Room ${state.code}. Waiting for the host to start.`;
    showMessage("You're in!", text);
  } else if (state.phase === 'results' || state.phase === 'finished') {
    renderResults();
  } else if (state.alive) {
    // rejoined mid-round, math-countdown or math-play comes right after this
    return;
  } else {
    showMessage('Spectating', 'A round is being played. The results will show up here.');
  }
});

function renderResults() {
  const finished = state.phase === 'finished';
  const [title, text] = finished ? getFinalText() : getRoundText();
  byId('results-round').textContent = finished ? 'Final result' : roundTitle(state);
  byId('results-title').textContent = title;
  byId('results-text').textContent = text;
  byId('leave-results').hidden = state.isHost || !finished;

  const list = byId('results-list');
  if (finished) showStandings(list, state, state.name);
  else showResults(list, state, state.name);
  showScreen('results');
  window.scrollTo(0, 0);
}

function getRoundText() {
  const mine = state.results.find((roundResult) => roundResult.name === state.name);
  if (!mine) return ['Spectating', `${state.aliveCount} players still in`];

  const text = `${mine.score} pts, #${mine.place} of ${state.results.length}`;

  if (state.mode === 'team') return [text, `Your total is ${mine.total} pts`];
  if (mine.eliminated) return [text, 'Eliminated, now spectating'];

  const nobodyOut = state.results.every((roundResult) => !roundResult.eliminated);
  if (nobodyOut) return [text, 'Nobody is out. This round is played again!'];
  return [text, `You're through! ${state.aliveCount} players left`];
}

function getFinalText() {
  const mine = state.standings.find((row) => row.name === state.name);
  const winners = winnerNames(state);
  if (mine.place === 1) {
    return [state.mode === 'team' ? 'You win!' : 'You are the champion!', `Well played, ${state.name}`];
  }
  return [
    `You came ${ordinal(mine.place)} of ${state.standings.length}`,
    state.mode === 'team' ? `Winner: ${winners}` : `Champion: ${winners}`,
  ];
}
