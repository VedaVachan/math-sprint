const crypto = require('crypto');
const http = require('http');
const os = require('os');
const path = require('path');
const express = require('express');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const game = require('./game');

const PORT = process.env.PORT || 3001;
const PROGRESS_INTERVAL_MS = 500;

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// render puts a proxy in front, without this the QR link says http instead of https
app.set('trust proxy', true);

app.use(express.static(path.join(__dirname, 'public')));

app.get('/qr/:code', async (req, res) => {
  if (!game.getRoom(req.params.code)) return res.sendStatus(404);
  const joinUrl = `${req.protocol}://${req.get('host')}/?room=${req.params.code}`;
  const svg = await QRCode.toString(joinUrl, { type: 'svg', margin: 2 });
  res.type('svg').send(svg);
});

function sendHostState(room) {
  if (room.hostSocketId) io.to(room.hostSocketId).emit('state', game.getHostView(room));
}

function sendPlayerState(room, player) {
  if (player.connected) io.to(player.socketId).emit('state', game.getPlayerView(room, player));
}

function sendStateToAll(room) {
  sendHostState(room);
  for (const player of room.players) sendPlayerState(room, player);
}

const timers = new Map(); // room code -> timeout

function setRoomTimer(room, callback, ms) {
  clearTimeout(timers.get(room.code));
  timers.set(room.code, setTimeout(callback, ms));
}

function clearRoomTimer(room) {
  clearTimeout(timers.get(room.code));
  timers.delete(room.code);
}

function startRound(room) {
  game.startRound(room, crypto.randomInt(2 ** 32));
  io.to(room.code).emit('math-countdown', { round: room.round, msLeft: game.COUNTDOWN_MS });
  sendHostState(room);
  setRoomTimer(room, () => startPlaying(room), game.COUNTDOWN_MS);
}

function startPlaying(room) {
  game.startPlaying(room);
  io.to(room.code).emit('math-play', {
    round: room.round,
    sums: room.sums,
    solved: 0,
    msLeft: game.ROUND_MS,
  });
  sendHostState(room);
  setRoomTimer(room, () => finishRound(room), game.ROUND_MS + game.ANSWER_GRACE_MS);
}

function finishRound(room) {
  clearRoomTimer(room);
  clearProgressTimer(room);
  game.endRound(room);
  sendStateToAll(room);
}

const progressTimers = new Map(); // room code -> timeout

// 100 players can answer many times a second, so the host gets one update for all of them
function sendProgressSoon(room) {
  if (progressTimers.has(room.code)) return;
  const timer = setTimeout(() => {
    progressTimers.delete(room.code);
    if (!room.hostSocketId) return;
    io.to(room.hostSocketId).emit('math-progress', game.getLeaderboard(room));
  }, PROGRESS_INTERVAL_MS);
  progressTimers.set(room.code, timer);
}

function clearProgressTimer(room) {
  clearTimeout(progressTimers.get(room.code));
  progressTimers.delete(room.code);
}

// a phone that rejoins mid-round carries on where the server last saw it
function sendRound(room, player) {
  if (!player.alive) return;
  const msLeft = game.getMsLeft(room);
  if (room.phase === 'countdown') {
    io.to(player.socketId).emit('math-countdown', { round: room.round, msLeft });
  } else if (room.phase === 'playing') {
    const { round, sums } = room;
    io.to(player.socketId).emit('math-play', { round, sums, solved: player.solved, msLeft });
  }
}

function closeRoom(room) {
  clearRoomTimer(room);
  clearProgressTimer(room);
  game.deleteRoom(room);
  io.to(room.code).emit('room-closed');
  if (room.hostSocketId) io.to(room.hostSocketId).emit('room-closed');
  io.socketsLeave(room.code);
}

// clients can send anything, and calling .trim() on an object would crash the server
function toText(value) {
  return typeof value === 'string' ? value : '';
}

function findHostedRoom(socket) {
  const room = game.getRoom(socket.data.code);
  if (!room || room.hostSocketId !== socket.id) return null;
  room.lastActivity = Date.now();
  return room;
}

function findPlayer(socket) {
  const room = game.getRoom(socket.data.code);
  const player = room && room.players.find((p) => p.socketId === socket.id);
  if (!player) return {};
  room.lastActivity = Date.now();
  return { room, player };
}

function connectHost(socket, room) {
  const oldSocketId = room.hostSocketId;
  room.hostSocketId = socket.id;
  socket.data.code = room.code;
  if (oldSocketId) io.in(oldSocketId).disconnectSockets(); // same person in an older tab
  sendHostState(room);
}

function connectPlayer(socket, room, player) {
  const oldSocketId = player.socketId;
  player.socketId = socket.id;
  player.connected = true;
  socket.data.code = room.code;
  socket.join(room.code);
  if (oldSocketId) io.in(oldSocketId).disconnectSockets(); // same person in an older tab

  socket.emit('joined', { code: room.code, playerId: player.id, name: player.name });
  sendPlayerState(room, player);
  sendRound(room, player);
  sendHostState(room);
}

io.on('connection', (socket) => {
  socket.on('create-room', () => {
    const oldRoom = findHostedRoom(socket);
    if (oldRoom) {
      // the host page creates a room when it hears room-closed, so telling it here would loop
      oldRoom.hostSocketId = null;
      closeRoom(oldRoom);
    }
    const room = game.createRoom();
    socket.emit('room-created', { code: room.code, hostId: room.hostId });
    connectHost(socket, room);
  });

  socket.on('rejoin-host', (code, hostId) => {
    const room = game.getRoom(code);
    if (!room || room.hostId !== hostId) return socket.emit('room-closed');
    connectHost(socket, room);
  });

  socket.on('set-mode', (mode) => {
    const room = findHostedRoom(socket);
    if (!room) return;
    game.setMode(room, mode);
    sendHostState(room);
  });

  socket.on('start-game', () => {
    const room = findHostedRoom(socket);
    if (!room) return;
    const error = game.getStartError(room);
    if (error) return socket.emit('problem', error);
    startRound(room);
  });

  socket.on('next-round', () => {
    const room = findHostedRoom(socket);
    if (room && room.phase === 'results') startRound(room);
  });

  socket.on('play-again', () => {
    const room = findHostedRoom(socket);
    if (!room || room.phase !== 'finished') return;
    game.resetRoom(room);
    sendStateToAll(room);
  });

  socket.on('join', (code, name) => {
    if (findPlayer(socket).player) return; // double tap on join
    const room = game.getRoom(toText(code).trim().toUpperCase());
    if (!room) return socket.emit('problem', 'No room with that code.');

    const { player, error } = game.addPlayer(room, toText(name));
    if (error) return socket.emit('problem', error);
    room.lastActivity = Date.now();
    connectPlayer(socket, room, player);
  });

  socket.on('rejoin', (code, playerId) => {
    const room = game.getRoom(code);
    const player = room && room.players.find((p) => p.id === playerId);
    if (!player) return socket.emit('room-closed');
    connectPlayer(socket, room, player);
  });

  socket.on('math-answer', (answer) => {
    const { room, player } = findPlayer(socket);
    if (!player || !game.checkAnswer(room, player, answer)) return;
    if (game.needsMoreSums(room, player)) {
      socket.emit('math-more', { round: room.round, sums: room.sums });
    }
    sendProgressSoon(room);
  });

  socket.on('leave', () => {
    const { room, player } = findPlayer(socket);
    if (!player) return;
    game.removePlayer(room, player);
    player.socketId = null;
    socket.leave(room.code);
    sendHostState(room);
  });

  socket.on('disconnect', () => {
    const room = game.getRoom(socket.data.code);
    if (!room) return;
    // after a reconnect the room already has the new socket id, so an old
    // socket closing late doesn't match anything here
    if (room.hostSocketId === socket.id) room.hostSocketId = null;

    const player = room.players.find((p) => p.socketId === socket.id);
    if (!player) return;
    player.connected = false;
    sendHostState(room);
  });
});

setInterval(() => {
  for (const room of game.getIdleRooms()) closeRoom(room);
}, 60 * 1000);

server.listen(PORT, () => {
  console.log(`listening on ${PORT}`);
  if (process.env.NODE_ENV === 'production') return;

  // phones can't open localhost, so print the wifi address too
  for (const address of Object.values(os.networkInterfaces()).flat()) {
    if (address.family === 'IPv4' && !address.internal) {
      console.log(`on wifi: http://${address.address}:${PORT}`);
    }
  }
});
