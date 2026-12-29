const test = require('node:test');
const assert = require('node:assert');
const game = require('../game');

const START = 1000000;

function makeRoom(mode, playerCount) {
  const room = game.createRoom();
  game.setMode(room, mode);
  for (let i = 1; i <= playerCount; i++) game.addPlayer(room, 'P' + i);
  return room;
}

function startLiveRound(room, seed = 1) {
  game.startRound(room, seed, START);
  game.startPlaying(room, START);
}

function solveNext(room, player, now = START + 1000) {
  const index = player.solved;
  const answer = { round: room.round, index, value: room.sums[index].answer };
  return game.checkAnswer(room, player, answer, now);
}

// one [score, ms of the last answer] per player still in
function playRound(room, scores) {
  const alivePlayers = game.getAlivePlayers(room);
  startLiveRound(room);
  alivePlayers.forEach((player, i) => {
    const [score, ms] = scores[i];
    for (let n = 0; n < score; n++) assert.ok(solveNext(room, player, START + ms));
  });
  game.endRound(room);
}

function aliveNames(room) {
  return game.getAlivePlayers(room).map((player) => player.name);
}

test('the same seed gives the same sums, another seed does not', () => {
  assert.deepEqual(game.generateSums(42, 100), game.generateSums(42, 100));
  assert.notDeepEqual(game.generateSums(42, 100), game.generateSums(43, 100));
  assert.deepEqual(game.generateSums(42, 200).slice(0, 100), game.generateSums(42, 100));
});

test('every sum is correct, whole, not negative and at most 4 digits', () => {
  const calculate = {
    '+': (a, b) => a + b,
    '−': (a, b) => a - b,
    '×': (a, b) => a * b,
    '÷': (a, b) => a / b,
  };
  for (let seed = 0; seed < 300; seed++) {
    for (const sum of game.generateSums(seed, 120)) {
      const [a, sign, b] = sum.text.split(' ');
      assert.equal(calculate[sign](Number(a), Number(b)), sum.answer, sum.text);
      assert.ok(Number.isInteger(sum.answer) && sum.answer >= 0 && sum.answer <= 9999, sum.text);
    }
  }
});

test('sums get harder during the round', () => {
  for (let seed = 0; seed < 100; seed++) {
    const texts = game.generateSums(seed, 100).map((sum) => sum.text);
    for (const text of texts.slice(0, 5)) assert.match(text, /^\d \+ \d$/);
    for (const text of texts.slice(5, 15)) assert.match(text, /^\d\d [+−] \d\d$/);
    for (const text of texts.slice(15, 30)) assert.match(text, /^(\d\d? × \d\d?|\d\d [+−] \d\d)$/);
    for (const text of texts.slice(30)) assert.match(text, /^(\d+ ÷ \d\d?|\d+ \+ \d+)$/);
  }
});

test('only a correct answer to the current sum counts', () => {
  const room = makeRoom('team', 2);
  const player = room.players[0];
  startLiveRound(room);
  const { answer } = room.sums[0];
  const check = (sent) => game.checkAnswer(room, player, sent, START + 1000);

  assert.equal(check({ round: 2, index: 0, value: answer }), false);
  assert.equal(check({ round: 1, index: 1, value: room.sums[1].answer }), false);
  assert.equal(check({ round: 1, index: 0, value: answer + 1 }), false);
  for (const value of [String(answer), NaN, null, undefined, {}, [answer]]) {
    assert.equal(check({ round: 1, index: 0, value }), false);
  }
  for (const junk of [undefined, null, 5, 'x', {}, []]) assert.equal(check(junk), false);
  assert.equal(player.solved, 0);

  assert.equal(check({ round: 1, index: 0, value: answer }), true);
  assert.equal(check({ round: 1, index: 0, value: answer }), false);
  assert.equal(player.solved, 1);
});

test('answers count until 500 ms after the timer, and only while playing', () => {
  const room = makeRoom('team', 2);
  const player = room.players[0];
  game.startRound(room, 1, START);
  assert.equal(solveNext(room, player), false);
  game.startPlaying(room, START);
  assert.equal(solveNext(room, player, START + 30500), true);
  assert.equal(solveNext(room, player, START + 30501), false);
  game.endRound(room);
  assert.equal(solveNext(room, player), false);
});

test('eliminated players cannot score', () => {
  const room = makeRoom('tournament', 3);
  playRound(room, [[3, 100], [2, 100], [1, 100]]);
  startLiveRound(room);
  assert.equal(solveNext(room, room.players[2]), false);
});

test('a very fast player gets more sums before running out', () => {
  const room = makeRoom('team', 2);
  const player = room.players[0];
  startLiveRound(room);
  const firstSums = room.sums;
  let batches = 0;
  for (let i = 0; i < 250; i++) {
    assert.ok(solveNext(room, player));
    if (game.needsMoreSums(room, player)) batches++;
  }
  assert.equal(batches, 2);
  assert.deepEqual(room.sums.slice(0, 100), firstSums);
});

test('ranked by score, then by who got there first', () => {
  const room = makeRoom('team', 4);
  playRound(room, [[5, 20000], [7, 29000], [5, 15000], [5, 20000]]);
  assert.deepEqual(
    room.roundResults.map((row) => [row.place, row.name]),
    [[1, 'P2'], [2, 'P3'], [3, 'P1'], [3, 'P4']]
  );
});

test('team mode: totals add up over 3 rounds', () => {
  const room = makeRoom('team', 3);
  playRound(room, [[5, 9000], [4, 8000], [0, 0]]);
  assert.deepEqual(room.players.map((player) => player.total), [5, 4, 0]);
  playRound(room, [[2, 9000], [4, 8000], [1, 500]]);
  assert.equal(room.phase, 'results');
  playRound(room, [[3, 9000], [2, 8000], [1, 500]]);
  assert.equal(room.phase, 'finished');
  assert.deepEqual(
    game.getHostView(room).standings.map((row) => [row.place, row.name, row.total]),
    [[1, 'P2', 10], [2, 'P1', 10], [3, 'P3', 2]]
  );
});

test('play again starts from zero', () => {
  const room = makeRoom('team', 2);
  for (let i = 0; i < 3; i++) playRound(room, [[2, 100], [1, 100]]);
  game.resetRoom(room);
  playRound(room, [[1, 700], [1, 800]]);
  assert.deepEqual(room.players.map((player) => [player.total, player.totalTime]), [[1, 700], [1, 800]]);
});

test('tournament: the bottom half goes out, rounded down', () => {
  const room = makeRoom('tournament', 5);
  playRound(room, [[1, 100], [9, 100], [5, 900], [5, 800], [3, 100]]);
  assert.deepEqual(aliveNames(room), ['P2', 'P3', 'P4']);
});

test('tournament: a score of 0 always goes out', () => {
  const room = makeRoom('tournament', 4);
  playRound(room, [[0, 0], [0, 0], [0, 0], [1, 100]]);
  assert.deepEqual(aliveNames(room), ['P4']);
  assert.equal(room.phase, 'finished');
});

test('tournament: if everyone scores 0 the round is replayed', () => {
  const room = makeRoom('tournament', 3);
  playRound(room, [[0, 0], [0, 0], [0, 0]]);
  assert.equal(aliveNames(room).length, 3);
  assert.equal(room.phase, 'results');
});

test('tournament: exact ties at the cutoff stay in', () => {
  const room = makeRoom('tournament', 4);
  playRound(room, [[9, 100], [5, 700], [5, 700], [5, 701]]);
  assert.deepEqual(aliveNames(room), ['P1', 'P2', 'P3']);
});

test('tournament: any size ends with exactly one champion', () => {
  for (let size = 2; size <= 100; size++) {
    const room = makeRoom('tournament', size);
    while (room.phase !== 'finished') {
      assert.ok(room.round < 500, 'the tournament never ended');
      // few possible scores and times, so ties and zeros happen a lot
      const scores = aliveNames(room).map(() => [
        Math.floor(Math.random() * 5),
        Math.floor(Math.random() * 4) * 100,
      ]);
      playRound(room, scores);
    }
    assert.equal(aliveNames(room).length, 1);
    assert.equal(game.getHostView(room).standings.filter((row) => row.place === 1).length, 1);
  }
});

test('the live leaderboard shows the top 10', () => {
  const room = makeRoom('tournament', 12);
  startLiveRound(room);
  solveNext(room, room.players[11]);
  const leaderboard = game.getLeaderboard(room);
  assert.equal(leaderboard.length, 10);
  assert.deepEqual(leaderboard[0], { name: 'P12', score: 1 });
});

test('room codes are 4 letters without O or I', () => {
  for (let i = 0; i < 200; i++) assert.match(game.createRoom().code, /^[A-HJ-NP-Z]{4}$/);
});

test('names are trimmed, limited to 16 characters and unique', () => {
  const room = game.createRoom();
  assert.equal(game.addPlayer(room, '  Sam ').player.name, 'Sam');
  assert.equal(game.addPlayer(room, 'sam').player.name, 'sam 2');
  assert.equal(game.addPlayer(room, 'Sam').player.name, 'Sam 3');
  assert.equal(game.addPlayer(room, 'A'.repeat(30)).player.name, 'A'.repeat(16));
  assert.equal(game.addPlayer(room, 'A'.repeat(30)).player.name, 'A'.repeat(14) + ' 2');
  assert.ok(game.addPlayer(room, '   ').error);
});

test('nobody can join after the game has started', () => {
  const room = makeRoom('team', 2);
  game.startRound(room, 1);
  assert.ok(game.addPlayer(room, 'Late').error);
});

test('team mode needs 2 to 15 players, tournament has no upper limit', () => {
  assert.ok(game.getStartError(makeRoom('team', 1)));
  assert.equal(game.getStartError(makeRoom('team', 15)), null);
  assert.ok(game.getStartError(makeRoom('team', 16)));
  assert.equal(game.getStartError(makeRoom('tournament', 100)), null);
});

test('rooms are idle after 30 minutes', () => {
  const room = game.createRoom();
  assert.ok(!game.getIdleRooms(room.lastActivity + 29 * 60 * 1000).includes(room));
  assert.ok(game.getIdleRooms(room.lastActivity + 31 * 60 * 1000).includes(room));
});

test('views never leak the secret player or host ids', () => {
  const room = makeRoom('team', 2);
  playRound(room, [[1, 100], [2, 100]]);
  const seen =
    JSON.stringify(game.getHostView(room)) + JSON.stringify(game.getPlayerView(room, room.players[0]));
  assert.ok(!seen.includes(room.hostId));
  for (const player of room.players) assert.ok(!seen.includes(player.id));
});
