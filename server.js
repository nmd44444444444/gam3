
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const crypto = require('crypto');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const rooms = new Map();
const port = process.env.PORT || 3000;

const games = [
  'pregunta relámpago',
  'dibujo secreto',
  'dos verdades y una mentira',
  'palabra encadenada',
  '¿quién soy?',
  'memoria colectiva',
  'categorías',
  'historia compartida',
  'mímica',
  'el intruso',
  'definición inventada',
  'orden secreto',
  'código oculto',
  'trivia visual',
  'la encuesta',
  'frase incompleta',
  'detective',
  'asociación rápida',
  'mayor o menor',
  'reto de pistas',
  'anagrama',
  'sonidos misteriosos',
  'conexión',
  'la lista',
  'respuesta prohibida',
  'mini debate',
  'palabra infiltrada',
  'estimación',
  'orden de eventos',
  'acertijo grupal'
];

app.use(express.static(path.join(__dirname)));

function createRoomId() {
  let roomId;
  do {
    roomId = crypto.randomBytes(3).toString('hex').toUpperCase();
  } while (rooms.has(roomId));
  return roomId;
}

function getBaseUrl(socket) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const forwardedProtocol = socket.handshake.headers['x-forwarded-proto'];
  const protocol = forwardedProtocol ? forwardedProtocol.split(',')[0].trim() : 'http';
  const host = socket.handshake.headers.host || `localhost:${port}`;
  return `${protocol}://${host}`;
}

function getRoomState(room) {
  return {
    roomId: room.id,
    players: room.players.map(player => ({
      id: player.id,
      name: player.name,
      isHost: player.isHost,
      ready: player.ready
    }))
  };
}

function broadcastRoom(room) {
  io.to(room.id).emit('room-state', getRoomState(room));
}

function chooseGames() {
  const shuffled = [...games];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, 4);
}

function checkRoomReady(room) {
  if (room.stage !== 'lobby' || room.players.length === 0) return;
  if (!room.players.every(player => player.ready)) return;
  room.stage = 'games';
  room.options = chooseGames();
  io.to(room.id).emit('game-options', { roomId: room.id, games: room.options });
}

io.on('connection', socket => {
  socket.on('create-room', async (payload, callback) => {
    const name = typeof payload?.name === 'string' ? payload.name.trim().slice(0, 20) : '';
    if (!name) return callback?.({ ok: false, error: 'escribe un nombre para continuar.' });

    const roomId = createRoomId();
    const joinUrl = `${getBaseUrl(socket)}/?room=${roomId}`;
    let qrDataUrl;

    try {
      qrDataUrl = await QRCode.toDataURL(joinUrl, {
        width: 240,
        margin: 1,
        errorCorrectionLevel: 'M'
      });
    } catch {
      return callback?.({ ok: false, error: 'no se pudo generar el qr.' });
    }

    const room = {
      id: roomId,
      joinUrl,
      qrDataUrl,
      stage: 'lobby',
      options: [],
      players: [{
        id: socket.id,
        name,
        isHost: true,
        ready: false
      }]
    };

    rooms.set(roomId, room);
    socket.join(roomId);

    callback?.({
      ok: true,
      roomId,
      joinUrl,
      qrDataUrl,
      players: getRoomState(room).players
    });

    broadcastRoom(room);
  });

  socket.on('join-room', (payload, callback) => {
    const roomId = typeof payload?.roomId === 'string' ? payload.roomId.trim().toUpperCase() : '';
    const name = typeof payload?.name === 'string' ? payload.name.trim().slice(0, 20) : '';
    const room = rooms.get(roomId);

    if (!name) return callback?.({ ok: false, error: 'escribe un nombre para continuar.' });
    if (!room) return callback?.({ ok: false, error: 'no existe una sala con ese código.' });
    if (room.stage !== 'lobby') return callback?.({ ok: false, error: 'esta partida ya ha comenzado.' });

    room.players.push({
      id: socket.id,
      name,
      isHost: false,
      ready: false
    });

    socket.join(roomId);

    callback?.({
      ok: true,
      roomId,
      joinUrl: room.joinUrl,
      qrDataUrl: room.qrDataUrl,
      players: getRoomState(room).players
    });

    broadcastRoom(room);
  });

  socket.on('toggle-ready', payload => {
    const roomId = typeof payload?.roomId === 'string' ? payload.roomId.toUpperCase() : '';
    const room = rooms.get(roomId);

    if (!room || room.stage !== 'lobby') return;

    const player = room.players.find(item => item.id === socket.id);
    if (!player) return;

    player.ready = !player.ready;

    broadcastRoom(room);
    checkRoomReady(room);
  });

  socket.on('disconnect', () => {
    for (const [roomId, room] of rooms) {
      const playerIndex = room.players.findIndex(player => player.id === socket.id);

      if (playerIndex === -1) continue;

      const player = room.players[playerIndex];

      if (player.isHost) {
        io.to(roomId).emit('room-closed');
        rooms.delete(roomId);
      } else {
        room.players.splice(playerIndex, 1);
        broadcastRoom(room);
        checkRoomReady(room);
      }

      break;
    }
  });
});

server.listen(port, '0.0.0.0', () => {
  process.stdout.write(`servidor disponible en el puerto ${port}\n`);
});
