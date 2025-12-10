// server/src/index.ts
import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import { v4 as uuid } from 'uuid';
import cors from 'cors';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import type { Room, Player } from './types'; // usa las interfaces compartidas
import { WORDS } from './words';

const app = express();
app.use(cors());
app.use(express.json());

// Configurar directorio de uploads
const UPLOADS_DIR = path.join(__dirname, '../uploads');
const SOUNDS_DB_FILE = path.join(__dirname, '../sounds-db.json');

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// Estructura para almacenar información de sonidos subidos
interface SoundFile {
  id: string;
  originalName: string;
  filename: string;
  size: number;
  uploadedAt: number;
  uploadedBy: string;
}

// Funciones para manejo de la base de datos JSON
function loadSoundsDB(): SoundFile[] {
  try {
    if (fs.existsSync(SOUNDS_DB_FILE)) {
      const data = fs.readFileSync(SOUNDS_DB_FILE, 'utf-8');
      return JSON.parse(data);
    }
  } catch (error) {
    console.error('Error al cargar sounds-db.json:', error);
  }
  return [];
}

function saveSoundsDB(sounds: SoundFile[]): void {
  try {
    fs.writeFileSync(SOUNDS_DB_FILE, JSON.stringify(sounds, null, 2), 'utf-8');
  } catch (error) {
    console.error('Error al guardar sounds-db.json:', error);
  }
}

// Cargar sonidos al iniciar el servidor
let soundFiles: SoundFile[] = loadSoundsDB();
console.log(`Loaded ${soundFiles.length} sounds from database`);

// Configurar multer para subida de archivos
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (req, file, cb) => {
    const uniqueName = `${uuid()}-${Date.now()}${path.extname(file.originalname)}`;
    cb(null, uniqueName);
  }
});

const upload = multer({
  storage,
  limits: {
    fileSize: 1 * 1024 * 1024 // 1MB máximo
  },
  fileFilter: (req, file, cb) => {
    const allowedMimes = ['audio/mpeg', 'audio/mp3'];
    if (allowedMimes.includes(file.mimetype) || file.originalname.endsWith('.mp3')) {
      cb(null, true);
    } else {
      cb(new Error('Solo se permiten archivos MP3'));
    }
  }
});

// Hacer accesible la carpeta uploads
app.use('/uploads', express.static(UPLOADS_DIR));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const rooms: Record<string, Room> = {}; // en memoria
const roomTimers: Record<string, NodeJS.Timeout> = {}; // Para controlar los timers activos

// helper: pick random element(s)
const pickRandom = <T>(arr: T[], n = 1) => {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, n);
};

// ==================== REST API ENDPOINTS ====================

// Endpoint para subir un archivo de sonido
app.post('/api/sounds/upload', upload.single('sound'), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No se proporcionó ningún archivo' });
    }

    const soundFile: SoundFile = {
      id: uuid(),
      originalName: req.file.originalname,
      filename: req.file.filename,
      size: req.file.size,
      uploadedAt: Date.now(),
      uploadedBy: req.body.uploadedBy || 'Anónimo'
    };

    soundFiles.push(soundFile);

    // Guardar en el archivo JSON
    saveSoundsDB(soundFiles);

    res.json({
      success: true,
      sound: {
        id: soundFile.id,
        originalName: soundFile.originalName,
        url: `/uploads/${soundFile.filename}`,
        size: soundFile.size
      }
    });
  } catch (error) {
    console.error('Error al subir archivo:', error);
    res.status(500).json({ error: 'Error al subir el archivo' });
  }
});

// Endpoint para obtener la lista de sonidos
app.get('/api/sounds', (req, res) => {
  const sounds = soundFiles.map(sound => ({
    id: sound.id,
    originalName: sound.originalName,
    url: `/uploads/${sound.filename}`,
    size: sound.size,
    uploadedAt: sound.uploadedAt,
    uploadedBy: sound.uploadedBy
  }));

  res.json({ sounds });
});

// Endpoint para eliminar un sonido
app.delete('/api/sounds/:id', (req, res) => {
  const { id } = req.params;
  const soundIndex = soundFiles.findIndex(s => s.id === id);

  if (soundIndex === -1) {
    return res.status(404).json({ error: 'Sonido no encontrado' });
  }

  const sound = soundFiles[soundIndex];
  const filePath = path.join(UPLOADS_DIR, sound.filename);

  // Eliminar archivo físico
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }

  // Eliminar de la lista
  soundFiles.splice(soundIndex, 1);

  // Guardar cambios en el archivo JSON
  saveSoundsDB(soundFiles);

  res.json({ success: true, message: 'Sonido eliminado' });
});

// Endpoint de health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', sounds: soundFiles.length });
});

// ==================== SOCKET.IO ====================

io.on('connection', (socket) => {

  socket.on('create_room', (payload: { name: string; avatar?: string; bg?: string; config?: Partial<Room['config']> }, cb) => {
    const roomId = uuid().slice(0, 6);
    const host: Player = { id: socket.id, name: payload.name || 'Host', avatar: payload.avatar, bg: payload.bg, isHost: true, connected: true, vote: null };
    const config = { rounds: 2, turnTimerSeconds: 30, impostorCount: 1, ...(payload.config || {}) };
    rooms[roomId] = {
      id: roomId,
      hostId: socket.id,
      players: [host],
      config,
      state: 'waiting',
      impostorIds: [],
      roundIndex: 0,
    } as Room;
    socket.join(roomId);
    cb({ roomId });
    io.to(roomId).emit('room_update', rooms[roomId]);
  });

  socket.on('join_room', (payload: { roomId: string; name: string; avatar?: string; bg?: string }, cb) => {
    const r = rooms[payload.roomId];
    if (!r) return cb({ error: 'Room not found' });
    const player: Player = { id: socket.id, name: payload.name, avatar: payload.avatar, bg: payload.bg, connected: true, vote: null };
    r.players.push(player);
    
    socket.join(payload.roomId);
    io.to(payload.roomId).emit('room_update', r);
    cb({ ok: true, room: r });
  });

  socket.on('reconnect_player', (payload: { roomId: string; oldPlayerId: string }, cb) => {
    const r = rooms[payload.roomId];
    if (!r) return cb({ error: 'Room not found' });
    
    // Buscar el jugador por su ID anterior
    const player = r.players.find(p => p.id === payload.oldPlayerId);
    if (!player) return cb({ error: 'Player not found in room' });
    
    // Actualizar el ID del jugador y marcarlo como conectado
    player.id = socket.id;
    player.connected = true;
    
    // Si era el host, actualizar el hostId
    if (r.hostId === payload.oldPlayerId) {
      r.hostId = socket.id;
      player.isHost = true;
    }
    
    // Actualizar el voto si estaba en votación
    if (r.votes && payload.oldPlayerId in r.votes) {
      r.votes[socket.id] = r.votes[payload.oldPlayerId];
      delete r.votes[payload.oldPlayerId];
    }
    
    // Actualizar el speakerOrder si está en el turno actual
    if (r.currentTurn) {
      r.currentTurn.speakerOrder = r.currentTurn.speakerOrder.map(id => 
        id === payload.oldPlayerId ? socket.id : id
      );
    }
    
    // Actualizar secretWords
    if (r.secretWords && payload.oldPlayerId in r.secretWords) {
      r.secretWords[socket.id] = r.secretWords[payload.oldPlayerId];
      delete r.secretWords[payload.oldPlayerId];
      // Reenviar la palabra al jugador reconectado
      io.to(socket.id).emit('show_word', { word: r.secretWords[socket.id] });
    }
    
    // Unirse a la sala
    socket.join(payload.roomId);
    
    // Notificar a todos
    io.to(payload.roomId).emit('room_update', r);
    
    // Reenviar el estado actual del juego al jugador reconectado
    if (r.state === 'inRound' && r.currentTurn) {
      const currentSpeakerId = r.currentTurn.speakerOrder[r.currentTurn.currentSpeakerIndex];
      io.to(socket.id).emit('turn_started', { 
        speakerId: currentSpeakerId, 
        remainingSeconds: r.config.turnTimerSeconds 
      });
    }
    
    if (r.state === 'voting') {
      io.to(socket.id).emit('voting_started', {});
      if (r.votes) {
        io.to(socket.id).emit('vote_update', { 
          votes: r.votes, 
          votersCount: Object.keys(r.votes).length, 
          total: r.players.length 
        });
      }
    }
    
    cb({ ok: true, room: r });
  });

  socket.on('check_room', ({ roomId }: { roomId: string }, cb) => {
    const r = rooms[roomId];
    cb({ exists: !!r });
  });

  socket.on('leave_room', ({ roomId }: { roomId: string }) => {
    const r = rooms[roomId];
    if (!r) return;
    
    // Remover jugador de la sala
    const playerIndex = r.players.findIndex(p => p.id === socket.id);
    if (playerIndex === -1) return;
    
    const leavingPlayer = r.players[playerIndex];
    r.players.splice(playerIndex, 1);
    
    // Si era el host y quedan jugadores, asignar nuevo host
    if (r.hostId === socket.id && r.players.length > 0) {
      r.hostId = r.players[0].id;
      r.players[0].isHost = true;
    }
    
    socket.leave(roomId);
    
    // Si no quedan jugadores, eliminar la sala y limpiar timer
    if (r.players.length === 0) {
      clearRoomTimer(roomId);
      delete rooms[roomId];
    } else {
      // Notificar a los demás jugadores
      io.to(roomId).emit('room_update', r);
    }
  });

  socket.on('kick_player', ({ roomId, playerId }: { roomId: string; playerId: string }, cb) => {
    const r = rooms[roomId];
    if (!r) return cb?.({ error: 'Room not found' });
    
    // Solo el host puede expulsar
    if (socket.id !== r.hostId) return cb?.({ error: 'Only host can kick players' });
    
    // No puede expulsarse a sí mismo
    if (playerId === socket.id) return cb?.({ error: 'Cannot kick yourself' });
    
    // Buscar jugador
    const playerIndex = r.players.findIndex(p => p.id === playerId);
    if (playerIndex === -1) return cb?.({ error: 'Player not found' });
    
    const kickedPlayer = r.players[playerIndex];
    
    // Remover jugador
    r.players.splice(playerIndex, 1);
    
    // Notificar al jugador expulsado
    io.to(playerId).emit('player_kicked', {});
    
    // Hacer que el jugador salga de la sala de Socket.IO
    const kickedSocket = io.sockets.sockets.get(playerId);
    if (kickedSocket) {
      kickedSocket.leave(roomId);
    }
    
    // Notificar a los demás jugadores
    io.to(roomId).emit('room_update', r);
    
    
    cb?.({ ok: true });
  });

  socket.on('start_game', (payload: { roomId: string }, cb) => {
    const r = rooms[payload.roomId];
    if (!r) return cb?.({ error: 'Room not found' });
    if (socket.id !== r.hostId) return cb?.({ error: 'Only host can start' });
    // choose impostor(s)
    const impostors = pickRandom(r.players.map(p => p.id), r.config.impostorCount || 1);
    r.impostorIds = impostors;
    // pick a single word from a small list (debería venir de DB o archivo)
    
    const chosen = pickRandom(WORDS, 1)[0];
    r.secretWords = {};
    r.players.forEach(p => {
      r.secretWords![p.id] = r.impostorIds.includes(p.id) ? 'IMPOSTOR' : chosen;
      // send private word
      io.to(p.id).emit('show_word', { word: r.secretWords![p.id] });
    });
    // Preparar orden de oradores: secuencial y rotativo
    // Primero, elegir al azar quién empieza
    const playerIds = r.players.map(p => p.id);
    const startIndex = Math.floor(Math.random() * playerIds.length);
    
    // Crear orden rotativo empezando desde el jugador aleatorio
    const rotatedPlayers: string[] = [];
    for (let i = 0; i < playerIds.length; i++) {
      rotatedPlayers.push(playerIds[(startIndex + i) % playerIds.length]);
    }
    
    // Repetir el orden para cada ronda
    const speakerOrder: string[] = [];
    for (let round = 0; round < r.config.rounds; round++) {
      speakerOrder.push(...rotatedPlayers);
    }
    
    r.currentTurn = { roundIndex: 0, speakerOrder, currentSpeakerIndex: 0 };
    r.state = 'inRound';
    io.to(r.id).emit('game_started', r);
    startTurnTimer(r.id);
    cb?.({ ok: true });
  });

  socket.on('restart_game', (payload: { roomId: string }, cb) => {
    const r = rooms[payload.roomId];
    if (!r) return cb?.({ error: 'Room not found' });
    if (socket.id !== r.hostId) return cb?.({ error: 'Only host can restart' });
    if (r.state !== 'ended') return cb?.({ error: 'Game is not ended yet' });
    
    // Cancelar cualquier timer activo
    clearRoomTimer(payload.roomId);
    
    // Resetear estado del juego
    r.state = 'waiting';
    r.impostorIds = [];
    r.secretWords = undefined;
    r.currentTurn = undefined;
    r.roundIndex = 0;
    r.votes = undefined;
    
    // Resetear votos de jugadores
    r.players.forEach(p => {
      p.vote = null;
    });
    
    // Notificar a todos
    io.to(r.id).emit('game_restarted', {});
    io.to(r.id).emit('room_update', r);
    
    cb?.({ ok: true });
  });

  socket.on('pass_turn', ({ roomId }) => {
    const r = rooms[roomId];
    if (!r || !r.currentTurn) return;
    // only current speaker can pass
    const currentSpeakerId = r.currentTurn.speakerOrder[r.currentTurn.currentSpeakerIndex];
    if (socket.id !== currentSpeakerId) return;
    endCurrentTurn(roomId);
  });

  socket.on('submit_vote', ({ roomId, votedFor }: { roomId: string; votedFor: string | 'abstain' }) => {
    const r = rooms[roomId];
    if (!r) return;
    r.votes = r.votes || {};
    r.votes[socket.id] = votedFor;
    // make public partial view: who has voted and for whom (you can show names)
    io.to(roomId).emit('vote_update', { votes: r.votes, votersCount: Object.keys(r.votes).length, total: r.players.length });
    // if all voted -> finish voting
    if (Object.keys(r.votes).length >= r.players.length) {
      finishVoting(roomId);
    }
  });

  socket.on('send_chat_message', ({ roomId, message, playerName }: { roomId: string; message: string; playerName: string }) => {
    const r = rooms[roomId];
    if (!r) return;
    
    const chatMessage = {
      id: uuid(),
      playerId: socket.id,
      playerName,
      message,
      timestamp: Date.now()
    };
    
    // Enviar mensaje a todos en la sala
    io.to(roomId).emit('chat_message', chatMessage);
  });

  socket.on('play_sound', ({ roomId, soundId }: { roomId: string; soundId: string }) => {
    const r = rooms[roomId];

    if (!r) return;
    
    const sound = soundFiles.find(s => s.id === soundId);
    if (!sound) return;

    // Enviar evento a todos en la sala para reproducir el sonido
    io.to(roomId).emit('sound_play', {
      soundId: sound.id,
      url: `/uploads/${sound.filename}`,
      playedBy: socket.id
    });
  });

  socket.on('disconnect', () => {
    // marcar desconectado si estaba en una sala
    for (const roomId in rooms) {
      const r = rooms[roomId];
      const p = r.players.find(pl => pl.id === socket.id);
      if (p) {
        p.connected = false;
        io.to(roomId).emit('room_update', r);
        
        // Si todos están desconectados por más de 5 minutos, eliminar la sala
        const allDisconnected = r.players.every(player => !player.connected);
        if (allDisconnected) {
          setTimeout(() => {
            const stillAllDisconnected = r.players.every(player => !player.connected);
            if (stillAllDisconnected) {
              clearRoomTimer(roomId);
              delete rooms[roomId];
            }
          }, 5 * 60 * 1000); // 5 minutos
        }
      }
    }
  });

  // helper functions defined inline
  function clearRoomTimer(roomId: string) {
    if (roomTimers[roomId]) {
      clearTimeout(roomTimers[roomId]);
      delete roomTimers[roomId];
    }
  }

  function startTurnTimer(roomId: string) {
    const r = rooms[roomId];
    if (!r || !r.currentTurn) return;
    
    // Cancelar cualquier timer anterior para esta sala
    clearRoomTimer(roomId);
    
    const idx = r.currentTurn.currentSpeakerIndex;
    const speakerId = r.currentTurn.speakerOrder[idx];
    
    // Guardar el tiempo restante del turno actual
    r.currentTurn.turnRemainingSeconds = r.config.turnTimerSeconds;

    
    io.to(roomId).emit('turn_started', { speakerId, remainingSeconds: r.config.turnTimerSeconds });
    
    // Crear nuevo timer y guardarlo
    roomTimers[roomId] = setTimeout(() => {
      // Verificar que la sala y el turno todavía existen
      const rr = rooms[roomId];
      if (!rr || !rr.currentTurn) {
        clearRoomTimer(roomId);
        return;
      }
      
      // Verificar que seguimos en el mismo turno (índice no ha cambiado)
      if (rr.currentTurn.currentSpeakerIndex === idx) {
        endCurrentTurn(roomId);
      }
      
      // Limpiar el timer del registro
      delete roomTimers[roomId];
    }, r.config.turnTimerSeconds * 1000);
  }

  function endCurrentTurn(roomId: string) {
    const r = rooms[roomId];
    if (!r || !r.currentTurn) return;
    
    // Cancelar el timer activo antes de cambiar de turno
    clearRoomTimer(roomId);

    
    const idx = r.currentTurn.currentSpeakerIndex;
    const speakerId = r.currentTurn.speakerOrder[idx];
    
    io.to(roomId).emit('turn_ended', { speakerId });
    
    r.currentTurn.currentSpeakerIndex += 1;
    
    if (r.currentTurn.currentSpeakerIndex >= r.currentTurn.speakerOrder.length) {
      // all rounds finished - skip discussion and go directly to voting
      r.state = 'voting';
      r.votes = {};
      io.to(roomId).emit('voting_started', {});
      io.to(roomId).emit('room_update', r);
    } else {
      // continue next turn
      io.to(roomId).emit('room_update', r);
      startTurnTimer(roomId);
    }
  }

  function finishVoting(roomId: string) {
    const r = rooms[roomId];
    if (!r || !r.votes) return;
    // tally
    const tally: Record<string, number> = {};
    for (const voter in r.votes) {
      const votedFor = r.votes[voter];
      if (votedFor === 'abstain') continue;
      tally[votedFor] = (tally[votedFor] || 0) + 1;
    }
    // find max
    let max = 0;
    let winner: string | null = null;
    for (const id in tally) {
      if (tally[id] > max) {
        max = tally[id];
        winner = id;
      } else if (tally[id] === max) {
        winner = null; // empate
      }
    }
    r.state = 'ended';
    io.to(roomId).emit('voting_result', { winnerId: winner ?? null, tally });
    io.to(roomId).emit('room_update', r);
  }

});

const PORT = process.env.PORT || 4021;
server.listen(PORT, () => console.log(`listening ${PORT}`));

