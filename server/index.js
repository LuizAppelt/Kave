import express from 'express';
import http from 'http';
import cors from 'cors';
import { Server } from 'socket.io';

const app = express();
app.use(cors());

app.get('/health', (_req, res) => {
  let usersOnline = 0;
  for (const u of usersDirectory.values()) {
    if (u.sockets.size > 0) usersOnline++;
  }
  res.json({ ok: true, rooms: rooms.size, usersOnline });
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

/**
 * rooms: Map<roomId, { id, name, password, hostId, participants: Map<socketId, Participant>, messages: ChatMessage[] }>
 */
const rooms = new Map();

/**
 * socketRoomMap: Map<socketId, currentRoomId>
 */
const socketRoomMap = new Map();

/**
 * usersDirectory: Map<userId, { id, name, email, avatarUrl, sockets: Set<string>, lastSeen: number }>
 */
const usersDirectory = new Map();

/**
 * pendingQueues: Map<userId, Array<{ event: string, payload: any }>>
 */
const pendingQueues = new Map();
const MAX_PENDING_QUEUE = 60;

function toPublicUser(u) {
  return {
    id: u.id,
    name: u.name,
    avatarUrl: u.avatarUrl || '',
    online: u.sockets.size > 0,
    lastSeen: u.lastSeen,
  };
}

function deliverOrQueue(userId, event, payload) {
  const target = usersDirectory.get(userId);
  if (target && target.sockets.size > 0) {
    io.to(`user:${userId}`).emit(event, payload);
    return;
  }
  let queue = pendingQueues.get(userId);
  if (!queue) {
    queue = [];
    pendingQueues.set(userId, queue);
  }
  queue.push({ event, payload });
  if (queue.length > MAX_PENDING_QUEUE) {
    queue.shift();
  }
}

io.on('connection', (socket) => {
  let registeredUserId = null;

  const handleLeave = () => {
    const currentRoomId = socketRoomMap.get(socket.id);
    if (!currentRoomId || !rooms.has(currentRoomId)) {
      socketRoomMap.delete(socket.id);
      return;
    }
    const room = rooms.get(currentRoomId);
    room.participants.delete(socket.id);
    socketRoomMap.delete(socket.id);
    socket.to(currentRoomId).emit('user-left', { id: socket.id });
    socket.leave(currentRoomId);

    if (room.participants.size === 0) {
      rooms.delete(currentRoomId);
    } else if (room.hostId === socket.id) {
      room.hostId = room.participants.keys().next().value;
      io.to(room.id).emit('room-updated', {
        roomId: room.id,
        oldRoomId: room.id,
        roomName: room.name,
        hasPassword: Boolean(room.password),
        hostId: room.hostId,
      });
    }
  };

  socket.on('join-room', ({ roomId, roomName, password, userName, muted = false, deafened = false } = {}) => {
    const cleanRoomId = String(roomId || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 16);
    if (!cleanRoomId) return;

    if (rooms.has(cleanRoomId)) {
      const existingRoom = rooms.get(cleanRoomId);
      if (existingRoom.password && String(password || '') !== existingRoom.password) {
        socket.emit('room-auth-required', {
          roomId: cleanRoomId,
          roomName: existingRoom.name,
          wrongPassword: Boolean(password),
        });
        return;
      }
    }

    // Leave previous room if any
    handleLeave();

    if (!rooms.has(cleanRoomId)) {
      rooms.set(cleanRoomId, {
        id: cleanRoomId,
        name: String(roomName || '').trim().slice(0, 32) || ('Sala #' + cleanRoomId),
        password: String(password || '').trim().slice(0, 32),
        hostId: socket.id,
        participants: new Map(),
        messages: [],
      });
    }
    const room = rooms.get(cleanRoomId);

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
    socketRoomMap.set(socket.id, cleanRoomId);
    socket.join(cleanRoomId);

    // Send existing participants and recent chat history to newcomer
    socket.emit('room-joined', {
      roomId: cleanRoomId,
      roomName: room.name,
      hasPassword: Boolean(room.password),
      hostId: room.hostId,
      selfId: socket.id,
      participants: existingParticipants,
      messages: room.messages,
    });

    // Notify existing participants
    socket.to(cleanRoomId).emit('user-joined', participant);
  });

  socket.on('room:update', ({ name, code, password } = {}, cb) => {
    const oldRoomId = socketRoomMap.get(socket.id);
    const room = oldRoomId ? rooms.get(oldRoomId) : null;
    if (!room) {
      cb?.({ ok: false, error: 'Sala não encontrada.' });
      return;
    }
    if (room.hostId !== socket.id) {
      cb?.({ ok: false, error: 'Apenas o host pode editar a sala.' });
      return;
    }

    if (code !== undefined) {
      const newCode = String(code)
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 16);
      if (newCode.length < 2) {
        cb?.({ ok: false, error: 'Código precisa ter pelo menos 2 caracteres.' });
        return;
      }
      if (newCode !== oldRoomId) {
        if (rooms.has(newCode)) {
          cb?.({ ok: false, error: 'Esse código já está em uso.' });
          return;
        }
        rooms.delete(oldRoomId);
        room.id = newCode;
        rooms.set(newCode, room);

        for (const sid of room.participants.keys()) {
          socketRoomMap.set(sid, newCode);
          const s = io.sockets.sockets.get(sid);
          if (s) {
            s.leave(oldRoomId);
            s.join(newCode);
          }
        }
      }
    }

    if (name !== undefined) {
      room.name = String(name).trim().slice(0, 32) || ('Sala #' + room.id);
    }
    if (password !== undefined) {
      room.password = String(password).trim().slice(0, 32);
    }

    io.to(room.id).emit('room-updated', {
      roomId: room.id,
      oldRoomId,
      roomName: room.name,
      hasPassword: Boolean(room.password),
      hostId: room.hostId,
    });

    cb?.({
      ok: true,
      roomId: room.id,
      roomName: room.name,
      hasPassword: Boolean(room.password),
    });
  });

  socket.on('update-status', (patch) => {
    const currentRoomId = socketRoomMap.get(socket.id);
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
    const currentRoomId = socketRoomMap.get(socket.id);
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

  // =========================================================================
  // Social & Chat Engine (zero-database, in-memory)
  // =========================================================================

  socket.on('social:register', ({ id, name, email, avatarUrl } = {}) => {
    const cleanId = String(id || '').trim().slice(0, 64);
    if (!cleanId) return;

    const cleanName = String(name || '').trim().slice(0, 24) || 'Convidado';
    const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 120);
    const cleanAvatar = String(avatarUrl || '').trim().slice(0, 300);

    // Leave old user room if switching accounts on the same socket
    if (registeredUserId && registeredUserId !== cleanId) {
      const prevUser = usersDirectory.get(registeredUserId);
      socket.leave(`user:${registeredUserId}`);
      if (prevUser) {
        prevUser.sockets.delete(socket.id);
        if (prevUser.sockets.size === 0) {
          prevUser.lastSeen = Date.now();
          io.emit('social:presence', {
            userId: registeredUserId,
            online: false,
            lastSeen: prevUser.lastSeen,
          });
        }
      }
    }

    let user = usersDirectory.get(cleanId);
    if (user) {
      user.name = cleanName;
      user.email = cleanEmail;
      user.avatarUrl = cleanAvatar;
      user.lastSeen = Date.now();
    } else {
      user = {
        id: cleanId,
        name: cleanName,
        email: cleanEmail,
        avatarUrl: cleanAvatar,
        sockets: new Set(),
        lastSeen: Date.now(),
      };
      usersDirectory.set(cleanId, user);
    }

    user.sockets.add(socket.id);
    registeredUserId = cleanId;
    socket.join(`user:${cleanId}`);

    // Flush any queued offline events
    const queued = pendingQueues.get(cleanId);
    if (queued && queued.length > 0) {
      for (const item of queued) {
        socket.emit(item.event, item.payload);
      }
      pendingQueues.delete(cleanId);
    }

    io.emit('social:presence', { userId: cleanId, online: true });
  });

  socket.on('social:presence-check', ({ userIds } = {}, cb) => {
    if (typeof cb !== 'function') return;
    const result = {};
    if (Array.isArray(userIds)) {
      for (const uid of userIds) {
        const u = usersDirectory.get(uid);
        result[uid] = Boolean(u && u.sockets.size > 0);
      }
    }
    cb(result);
  });

  socket.on('social:search', ({ query } = {}, cb) => {
    if (typeof cb !== 'function') return;
    const q = String(query || '').trim();
    const matches = [];

    if (q.includes('@')) {
      const targetEmail = q.toLowerCase();
      for (const u of usersDirectory.values()) {
        if (u.id === registeredUserId) continue;
        if (u.email && u.email === targetEmail) {
          matches.push(u);
        }
      }
    } else if (q.length >= 2) {
      const targetName = q.toLowerCase();
      for (const u of usersDirectory.values()) {
        if (u.id === registeredUserId) continue;
        if (u.name.toLowerCase().includes(targetName)) {
          matches.push(u);
          if (matches.length >= 15) break;
        }
      }
    }

    cb({ results: matches.map(toPublicUser) });
  });

  socket.on('friend:request', ({ toUserId } = {}, cb) => {
    const sender = registeredUserId ? usersDirectory.get(registeredUserId) : null;
    if (!sender || !toUserId || toUserId === registeredUserId || !usersDirectory.has(toUserId)) {
      cb?.({ ok: false, error: 'Usuário inválido ou não encontrado.' });
      return;
    }

    deliverOrQueue(toUserId, 'friend:request-received', {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      from: toPublicUser(sender),
      timestamp: Date.now(),
    });

    cb?.({ ok: true });
  });

  socket.on('friend:respond', ({ toUserId, accepted } = {}, cb) => {
    const responder = registeredUserId ? usersDirectory.get(registeredUserId) : null;
    if (!responder || !toUserId || toUserId === registeredUserId) {
      cb?.({ ok: false, error: 'Solicitação inválida.' });
      return;
    }

    if (accepted) {
      deliverOrQueue(toUserId, 'friend:accepted', {
        friend: toPublicUser(responder),
        timestamp: Date.now(),
      });
    }

    cb?.({ ok: true });
  });

  socket.on('group:create', ({ id, name, members } = {}, cb) => {
    if (!registeredUserId || !id) {
      cb?.({ ok: false, error: 'Dados do grupo inválidos.' });
      return;
    }

    const cleanName = String(name || '').trim().slice(0, 40) || 'Grupo';
    const memberList = Array.isArray(members) ? members : [];

    for (const m of memberList) {
      if (m && m.id && m.id !== registeredUserId) {
        deliverOrQueue(m.id, 'group:created', {
          id,
          name: cleanName,
          members: memberList,
          createdBy: registeredUserId,
          timestamp: Date.now(),
        });
      }
    }

    cb?.({ ok: true });
  });

  socket.on(
    'dm:send',
    ({ conversationId, type, recipientIds, text, conversationName, members } = {}, cb) => {
      const sender = registeredUserId ? usersDirectory.get(registeredUserId) : null;
      const cleanText = String(text || '').trim().slice(0, 1000);
      if (!sender || !cleanText) {
        cb?.({ ok: false, error: 'Mensagem inválida.' });
        return;
      }

      const message = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        conversationId,
        senderId: registeredUserId,
        senderName: sender.name,
        text: cleanText,
        timestamp: Date.now(),
      };

      const recipients = Array.isArray(recipientIds) ? recipientIds : [];
      const conversationType = type === 'group' ? 'group' : 'dm';
      const payload = {
        message,
        conversationType,
        conversationName: conversationName || '',
        sender: toPublicUser(sender),
        members: Array.isArray(members) ? members : [],
      };

      for (const rid of recipients) {
        if (rid && rid !== registeredUserId) {
          deliverOrQueue(rid, 'dm:message', payload);
        }
      }

      cb?.({ ok: true, message });
    }
  );

  socket.on('leave-room', handleLeave);
  socket.on('disconnect', () => {
    handleLeave();
    if (registeredUserId) {
      const user = usersDirectory.get(registeredUserId);
      if (user) {
        user.sockets.delete(socket.id);
        if (user.sockets.size === 0) {
          user.lastSeen = Date.now();
          io.emit('social:presence', {
            userId: registeredUserId,
            online: false,
            lastSeen: user.lastSeen,
          });
        }
      }
      registeredUserId = null;
    }
  });
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`[kave] Server listening on http://localhost:${PORT}`);
});
