const crypto = require('crypto');

const TEAM_ROUNDS = 3;
const TEAM_MAX_PLAYERS = 15;
const MIN_PLAYERS = 2;
const COUNTDOWN_MS = 3000;
const ROUND_MS = 30000;
// answers typed just before the end still need time to reach the server
const ANSWER_GRACE_MS = 500;
const SUMS_PER_BATCH = 100;
const LEADERBOARD_SIZE = 10;
const ROOM_MAX_IDLE_MS = 30 * 60 * 1000;
const MAX_NAME_LENGTH = 16;
const CODE_LENGTH = 4;
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no O or I, they look like 0 and 1

const rooms = new Map();

function createRoom() {
  let code;
  do {
    code = '';
    for (let i = 0; i < CODE_LENGTH; i++) {
      code += CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)];
    }
  } while (rooms.has(code));

  const room = {
    code,
    hostId: crypto.randomUUID(), // secret, the host needs it to reconnect
    hostSocketId: null,
    mode: 'team',
    phase: 'lobby',
    round: 0,
    players: [],
    roundResults: [],
    lastActivity: Date.now(),
  };
  rooms.set(code, room);
  return room;
}

function getRoom(code) {
  return rooms.get(code);
}

function deleteRoom(room) {
  rooms.delete(room.code);
}

function getIdleRooms(now = Date.now()) {
  return [...rooms.values()].filter((room) => now - room.lastActivity > ROOM_MAX_IDLE_MS);
}

function setMode(room, mode) {
  if (room.phase !== 'lobby') return;
  if (mode === 'team' || mode === 'tournament') room.mode = mode;
}

function makeUniqueName(room, rawName) {
  const letters = [...rawName.trim().replace(/\s+/g, ' ')]; // spread so emoji don't get cut in half
  const baseName = letters.slice(0, MAX_NAME_LENGTH).join('').trim();
  if (!baseName) return '';

  function isTaken(name) {
    return room.players.some((player) => player.name.toLowerCase() === name.toLowerCase());
  }

  let name = baseName;
  for (let number = 2; isTaken(name); number++) {
    const suffix = ' ' + number;
    name = [...baseName].slice(0, MAX_NAME_LENGTH - suffix.length).join('').trim() + suffix;
  }
  return name;
}

function addPlayer(room, rawName) {
  if (room.phase !== 'lobby') return { error: 'That game has already started.' };

  const name = makeUniqueName(room, rawName);
  if (!name) return { error: 'Please enter a name.' };

  const player = {
    id: crypto.randomUUID(), // secret, the phone needs it to rejoin
    socketId: null,
    name,
    connected: true,
    alive: true,
    eliminatedInRound: null,
    total: 0,
    totalTime: 0, // ms, breaks ties between equal totals
    solved: 0,
    solvedAt: 0, // ms into the round when the last sum was solved
  };
  room.players.push(player);
  return { player };
}

function removePlayer(room, player) {
  if (room.phase === 'lobby') {
    room.players = room.players.filter((other) => other !== player);
  } else {
    // keep them in the list so the leaderboard stays complete
    player.connected = false;
  }
}

function getAlivePlayers(room) {
  return room.players.filter((player) => player.alive);
}

function getStartError(room) {
  if (room.phase !== 'lobby') return 'The game has already started.';
  const connected = room.players.filter((player) => player.connected).length;
  if (connected < MIN_PLAYERS) return `You need at least ${MIN_PLAYERS} players.`;
  if (room.mode === 'team' && room.players.length > TEAM_MAX_PLAYERS) {
    return `Team mode is for up to ${TEAM_MAX_PLAYERS} players. Switch to Tournament.`;
  }
  return null;
}

// mulberry32, because Math.random can't be seeded
function createRandom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function pickNumber(random, min, max) {
  return min + Math.floor(random() * (max - min + 1));
}

function makeAddition(random, min, max) {
  const a = pickNumber(random, min, max);
  const b = pickNumber(random, min, max);
  return { text: `${a} + ${b}`, answer: a + b };
}

function makeAddOrSubtract(random) {
  if (random() < 0.5) return makeAddition(random, 10, 99);
  const a = pickNumber(random, 10, 99);
  const b = pickNumber(random, 10, 99);
  // bigger number first so the answer is never negative
  return { text: `${Math.max(a, b)} − ${Math.min(a, b)}`, answer: Math.abs(a - b) };
}

function makeTimesOrDivide(random, divide) {
  const a = pickNumber(random, 2, 12);
  const b = pickNumber(random, 2, 12);
  return divide
    ? { text: `${a * b} ÷ ${b}`, answer: a }
    : { text: `${a} × ${b}`, answer: a * b };
}

function makeSum(random, number) {
  if (number <= 5) return makeAddition(random, 1, 9);
  if (number <= 15) return makeAddOrSubtract(random);
  const pickFirst = random() < 0.5;
  if (number <= 30) {
    return pickFirst ? makeTimesOrDivide(random, false) : makeAddOrSubtract(random);
  }
  return pickFirst ? makeTimesOrDivide(random, true) : makeAddition(random, 50, 199);
}

// a longer list from the same seed starts with exactly the same sums
function generateSums(seed, count) {
  const random = createRandom(seed);
  return Array.from({ length: count }, (_, i) => makeSum(random, i + 1));
}

function startRound(room, seed, now = Date.now()) {
  room.round += 1;
  room.phase = 'countdown';
  room.endsAt = now + COUNTDOWN_MS;
  room.roundResults = [];
  room.seed = seed;
  room.sums = generateSums(seed, SUMS_PER_BATCH);
  for (const player of room.players) {
    player.solved = 0;
    player.solvedAt = 0;
  }
}

function startPlaying(room, now = Date.now()) {
  room.phase = 'playing';
  room.startedAt = now;
  room.endsAt = now + ROUND_MS;
}

// answer comes straight from the phone: { round, index, value }
function checkAnswer(room, player, answer, now = Date.now()) {
  if (room.phase !== 'playing' || now > room.endsAt + ANSWER_GRACE_MS) return false;
  if (!player.alive || !answer) return false;
  if (answer.round !== room.round || answer.index !== player.solved) return false;
  if (answer.value !== room.sums[player.solved].answer) return false;

  player.solved += 1;
  player.solvedAt = now - room.startedAt;
  return true;
}

// true a little before the player runs out, so the phone never has to wait for sums
function needsMoreSums(room, player) {
  if (player.solved % SUMS_PER_BATCH !== SUMS_PER_BATCH - 10) return false;
  const count = player.solved + 10 + SUMS_PER_BATCH;
  if (room.sums.length < count) room.sums = generateSums(room.seed, count);
  return true;
}

function endRound(room) {
  const alivePlayers = getAlivePlayers(room);

  if (room.mode === 'team') {
    for (const player of alivePlayers) {
      player.total += player.solved;
      player.totalTime += player.solvedAt;
    }
  } else {
    for (const player of chooseEliminated(alivePlayers)) {
      player.alive = false;
      player.eliminatedInRound = room.round;
    }
  }

  room.roundResults = rankRound(alivePlayers);

  const isOver =
    room.mode === 'team' ? room.round >= TEAM_ROUNDS : getAlivePlayers(room).length === 1;
  room.phase = isOver ? 'finished' : 'results';
}

function compareRound(a, b) {
  return b.solved - a.solved || a.solvedAt - b.solvedAt;
}

function compareTotal(a, b) {
  return b.total - a.total || a.totalTime - b.totalTime;
}

function chooseEliminated(alivePlayers) {
  const scorers = alivePlayers.filter((player) => player.solved > 0).sort(compareRound);

  // everyone got 0, so nobody goes out and the round gets replayed
  if (scorers.length === 0) return [];

  const survivorCount = alivePlayers.length - Math.floor(alivePlayers.length / 2);
  const lastSurvivor = scorers[Math.min(survivorCount, scorers.length) - 1];
  // only players ranked below the last survivor go out, so an exact tie stays in
  return alivePlayers.filter(
    (player) => player.solved === 0 || compareRound(player, lastSurvivor) > 0
  );
}

function rankRound(alivePlayers) {
  return [...alivePlayers].sort(compareRound).map((player) => ({
    place: 1 + alivePlayers.filter((other) => compareRound(other, player) < 0).length,
    name: player.name,
    score: player.solved,
    total: player.total,
    eliminated: !player.alive,
  }));
}

function getStandings(room) {
  const compare = room.mode === 'team' ? compareTotal : compareTournament;

  return [...room.players].sort(compare).map((player) => ({
    place: 1 + room.players.filter((other) => compare(other, player) < 0).length,
    name: player.name,
    total: player.total,
    eliminatedInRound: player.eliminatedInRound,
  }));
}

function compareTournament(a, b) {
  // the champion has no eliminatedInRound, so count that as lasting forever
  const roundsA = a.eliminatedInRound || Infinity;
  const roundsB = b.eliminatedInRound || Infinity;
  if (roundsA === roundsB) return 0;
  return roundsA > roundsB ? -1 : 1;
}

function resetRoom(room) {
  room.phase = 'lobby';
  room.round = 0;
  room.roundResults = [];
  room.players = room.players.filter((player) => player.connected);
  for (const player of room.players) {
    player.alive = true;
    player.eliminatedInRound = null;
    player.total = 0;
    player.totalTime = 0;
  }
}

function getLeaderboard(room) {
  return getAlivePlayers(room)
    .sort(compareRound)
    .slice(0, LEADERBOARD_SIZE)
    .map((player) => ({ name: player.name, score: player.solved }));
}

function getMsLeft(room, now = Date.now()) {
  return Math.max(0, room.endsAt - now);
}

// player ids stay out of these views, anyone who knows an id can rejoin as that player
function getHostView(room) {
  const roundIsRunning = room.phase === 'countdown' || room.phase === 'playing';
  return {
    code: room.code,
    mode: room.mode,
    phase: room.phase,
    round: room.round,
    totalRounds: TEAM_ROUNDS,
    players: room.players.map((player) => ({ name: player.name, connected: player.connected })),
    aliveCount: getAlivePlayers(room).length,
    msLeft: roundIsRunning ? getMsLeft(room) : 0,
    leaderboard: roundIsRunning ? getLeaderboard(room) : [],
    results: room.roundResults,
    standings: room.phase === 'finished' ? getStandings(room) : [],
  };
}

function getPlayerView(room, player) {
  return {
    code: room.code,
    name: player.name,
    alive: player.alive,
    mode: room.mode,
    phase: room.phase,
    round: room.round,
    totalRounds: TEAM_ROUNDS,
    aliveCount: getAlivePlayers(room).length,
    results: room.roundResults,
    standings: room.phase === 'finished' ? getStandings(room) : [],
  };
}

module.exports = {
  COUNTDOWN_MS,
  ROUND_MS,
  ANSWER_GRACE_MS,
  createRoom,
  getRoom,
  deleteRoom,
  getIdleRooms,
  setMode,
  addPlayer,
  removePlayer,
  getAlivePlayers,
  getStartError,
  generateSums,
  startRound,
  startPlaying,
  checkAnswer,
  needsMoreSums,
  endRound,
  resetRoom,
  getLeaderboard,
  getMsLeft,
  getHostView,
  getPlayerView,
};
