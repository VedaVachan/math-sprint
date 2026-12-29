// usage: npm run bots -- ROOMCODE COUNT [URL]
const { io } = require('socket.io-client');

const MIN_SOLVE_MS = 800;
const MAX_SOLVE_MS = 3000;
const SLOW_BOT_CHANCE = 0.3;
const PAUSE_CHANCE = 0.05;
const PAUSE_MS = 3000;

const roomCode = process.argv[2];
const botCount = Number(process.argv[3] || 10);
const url = process.argv[4] || 'http://localhost:3001';

if (!roomCode || !Number.isInteger(botCount) || botCount < 1) {
  console.log('usage: npm run bots -- ROOMCODE COUNT [URL]');
  process.exit(1);
}

function startBot(number) {
  // forceNew so each bot gets its own connection, like a separate phone
  const socket = io(url, { forceNew: true });
  const extraMs = Math.random() < SLOW_BOT_CHANCE ? 1500 : 0;
  let alive = true;

  socket.on('connect', () => socket.emit('join', roomCode, 'Bot ' + number));
  socket.on('problem', stop);
  socket.on('room-closed', () => stop('The room was closed.'));

  socket.on('state', (state) => {
    alive = state.alive;
    if (number === 1 && state.phase === 'finished') {
      console.log(`winner: ${state.standings[0].name}`);
    }
  });

  socket.on('math-play', ({ round, sums, solved, msLeft }) => {
    if (!alive) return;
    const endsAt = Date.now() + msLeft;
    let index = solved;

    function solveNext() {
      let ms = MIN_SOLVE_MS + Math.random() * (MAX_SOLVE_MS - MIN_SOLVE_MS) + extraMs;
      if (Math.random() < PAUSE_CHANCE) ms += PAUSE_MS;
      if (Date.now() + ms > endsAt) return;
      setTimeout(() => {
        socket.emit('math-answer', { round, index, value: sums[index].answer });
        index += 1;
        solveNext();
      }, ms);
    }
    solveNext();
  });
}

function stop(message) {
  console.log(message);
  process.exit(1);
}

for (let number = 1; number <= botCount; number++) startBot(number);
console.log(`${botCount} bots joining ${roomCode} on ${url}`);
