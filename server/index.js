import express from 'express';
import http from 'http';
import cors from 'cors';
import { Server } from 'socket.io';

const app = express();
app.use(cors());

app.get('/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.size });
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

/**
 * rooms: Map<roomId, { participants: Map<socketId, Participant>, messages: ChatMessage[] }>
 */
const rooms = new Map();

function getOrCreateRoom(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, {
      participants: new Map(),
      messages: [],
    });
  }
  return rooms.get(roomId);
}

io.on('connection', (socket) => {
  let currentRoomId = null;

  socket.on('join-room', ({ roomId, userName, muted = false, deafened = false }) => {
    const cleanRoomId = String(roomId || '').trim().toUpperCase();
    if (!cleanRoomId) return;

    // Leave previous room if any
    if (currentRoomId && rooms.has(currentRoomId)) {
      const prevRoom = rooms.get(currentRoomId);
      prevRoom.participants.delete(socket.id);
      socket.to(currentRoomId).emit('user-left', { id: socket.id });
      socket.leave(currentRoomId);
      if (prevRoom.participants.size === 0) {
        rooms.delete(currentRoomId);
      }
    }

    currentRoomId = cleanRoomId;
    const room = getOrCreateRoom(cleanRoomId);

    const participant = {
      id: socket.id,
      name: (userName || 'Convidado').trim().slice(0, 24),
      muted: Boolean(muted),
      deafened: Boolean(deafened),
      speaking: false,
      sharing: null, // null | 'screen' | 'video'
    };

    const existingParticipants = Array.from(room.participants.values());

    room.participants.set(socket.id, participant);
    socket.join(cleanRoomId);

    // Send existing participants and recent chat history to newcomer
    socket.emit('room-joined', {
      roomId: cleanRoomId,
      selfId: socket.id,
      participants: existingParticipants,
      messages: room.messages,
    });

    // Notify existing participants
    socket.to(cleanRoomId).emit('user-joined', participant);
  });

  socket.on('update-status', (patch) => {
    if (!currentRoomId || !rooms.has(currentRoomId)) return;
    const room = rooms.get(currentRoomId);
    const user = room.participants.get(socket.id);
    if (!user) return;

    const allowed = ['muted', 'deafened', 'speaking', 'sharing'];
    for (const key of allowed) {
      if (patch && key in patch) {
        user[key] = patch[key];
      }
    }

    socket.to(currentRoomId).emit('user-status-updated', {
      id: socket.id,
      ...user,
    });
  });

  // Basic room chat
  socket.on('chat-message', ({ text }) => {
    if (!currentRoomId || !rooms.has(currentRoomId)) return;
    const cleanText = String(text || '').trim().slice(0, 500);
    if (!cleanText) return;

    const room = rooms.get(currentRoomId);
    const sender = room.participants.get(socket.id);
    if (!sender) return;

    const msg = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      senderId: socket.id,
      senderName: sender.name,
      text: cleanText,
      timestamp: Date.now(),
    };

    room.messages.push(msg);
    if (room.messages.length > 60) {
      room.messages.shift();
    }

    io.to(currentRoomId).emit('chat-message', msg);
  });

  // WebRTC signaling
  socket.on('webrtc-offer', ({ to, offer }) => {
    if (!to || !offer) return;
    io.to(to).emit('webrtc-offer', { from: socket.id, offer });
  });

  socket.on('webrtc-answer', ({ to, answer }) => {
    if (!to || !answer) return;
    io.to(to).emit('webrtc-answer', { from: socket.id, answer });
  });

  socket.on('webrtc-ice-candidate', ({ to, candidate }) => {
    if (!to || !candidate) return;
    io.to(to).emit('webrtc-ice-candidate', { from: socket.id, candidate });
  });

  // Latency ping
  socket.on('ping-check', (ts, cb) => {
    if (typeof cb === 'function') cb(ts);
  });

  const handleLeave = () => {
    if (!currentRoomId || !rooms.has(currentRoomId)) return;
    const room = rooms.get(currentRoomId);
    room.participants.delete(socket.id);
    socket.to(currentRoomId).emit('user-left', { id: socket.id });
    if (room.participants.size === 0) {
      rooms.delete(currentRoomId);
    }
    socket.leave(currentRoomId);
    currentRoomId = null;
  };

  socket.on('leave-room', handleLeave);
  socket.on('disconnect', handleLeave);
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`[kave] Server listening on http://localhost:${PORT}`);
});
