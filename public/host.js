const socket = io();
const STORAGE_KEY = 'math-host';

// also runs after every reconnect, not just on page load
socket.on('connect', () => {
  byId('banner').hidden = true;
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
  if (saved) socket.emit('rejoin-host', saved.code, saved.hostId);
  else socket.emit('create-room');
});

socket.on('disconnect', (reason) => {
  // the server only kicks us when the same room gets opened in another tab
  const replaced = reason === 'io server disconnect';
  byId('banner').textContent = replaced
    ? 'This room is open in another tab.'
    : 'Connection lost. Reconnecting…';
  byId('banner').hidden = false;
});

socket.on('room-created', (room) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(room));
});

socket.on('room-closed', () => {
  localStorage.removeItem(STORAGE_KEY);
  socket.emit('create-room');
});

socket.on('state', render);
socket.on('math-progress', renderLeaderboard);

socket.on('problem', (message) => {
  byId('problem').textContent = message;
});

byId('start').addEventListener('click', () => socket.emit('start-game'));
byId('next').addEventListener('click', () => socket.emit('next-round'));
byId('again').addEventListener('click', () => socket.emit('play-again'));

byId('new-room').addEventListener('click', () => {
  if (confirm('Close this room and open a new one? Everyone will have to join again.')) {
    socket.emit('create-room');
  }
});

for (const button of document.querySelectorAll('[data-mode]')) {
  button.addEventListener('click', () => socket.emit('set-mode', button.dataset.mode));
}

function render(state) {
  stopClock();

  if (state.phase === 'lobby') renderLobby(state);
  else if (state.phase === 'countdown') renderCountdown(state);
  else if (state.phase === 'playing') renderRound(state);
  else renderResults(state);
}

function renderLobby(state) {
  showScreen('lobby');
  byId('code').textContent = state.code;
  byId('join-address').textContent = location.host;
  byId('qr').src = '/qr/' + state.code;
  byId('problem').textContent = '';

  for (const button of document.querySelectorAll('[data-mode]')) {
    button.setAttribute('aria-pressed', button.dataset.mode === state.mode);
  }

  const count = state.players.length;
  byId('player-count').textContent =
    count === 0 ? 'Waiting for players…' : `${count} ${count === 1 ? 'player' : 'players'}`;

  byId('players').replaceChildren(
    ...state.players.map((player) => {
      const nameTag = document.createElement('li');
      nameTag.textContent = player.connected ? player.name : `${player.name} (offline)`;
      nameTag.classList.toggle('offline', !player.connected);
      return nameTag;
    })
  );
}

function renderCountdown(state) {
  showScreen('round');
  byId('round-title').textContent = roundTitle(state);
  byId('round-progress').textContent = `${state.aliveCount} players`;
  startClock(state.msLeft, (msLeft) => {
    byId('round-word').textContent = Math.ceil(msLeft / 1000) || 'Go!';
  });
}

function renderRound(state) {
  showScreen('math');
  byId('math-title').textContent = roundTitle(state);
  byId('math-players').textContent = `${state.aliveCount} players`;
  startClock(state.msLeft, (msLeft) => {
    byId('math-clock').textContent = Math.ceil(msLeft / 1000);
  });
  renderLeaderboard(state.leaderboard);
}

function renderLeaderboard(leaderboard) {
  const topScore = leaderboard[0].score || 1;
  byId('leaderboard').replaceChildren(
    ...leaderboard.map((player) => {
      const row = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = player.name;
      const score = document.createElement('strong');
      score.textContent = scoreText(player.score, player.solved);
      row.append(name, score);
      row.style.setProperty('--bar', `${(player.score / topScore) * 100}%`);
      return row;
    })
  );
}

function renderResults(state) {
  showScreen('results');
  const finished = state.phase === 'finished';
  byId('next').hidden = finished;
  byId('again').hidden = !finished;
  byId('last-round').hidden = !finished;
  byId('results-round').textContent = finished ? 'Final result' : roundTitle(state);
  byId('results-title').textContent = getResultsTitle(state);

  if (finished) {
    showStandings(byId('results-list'), state);
    showResults(byId('last-round-list'), state);
  } else {
    showResults(byId('results-list'), state);
  }
}

function getResultsTitle(state) {
  if (state.phase === 'finished') {
    const winners = winnerNames(state);
    if (state.mode === 'tournament') return `${winners} is the champion!`;
    return winners.includes(' & ') ? `${winners} share the win!` : `${winners} wins!`;
  }

  const best = state.results[0];
  if (state.mode === 'team') {
    return best.score > 0 ? `${best.name} scored the most` : 'Nobody solved a sum';
  }
  const outCount = state.results.filter((roundResult) => roundResult.eliminated).length;
  if (outCount === 0) return 'Nobody is out. Play it again!';
  return `${outCount} out, ${state.aliveCount} still in`;
}
