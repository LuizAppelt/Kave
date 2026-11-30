import express from 'express';
import http from 'http';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, 'data');
const SERVERS_FILE = path.join(DATA_DIR, 'servers.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const PENDING_QUEUES_FILE = path.join(DATA_DIR, 'pending_queues.json');

// Lightweight .env loader (no extra dependency)
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || '').trim();
if (!GOOGLE_CLIENT_ID) {
  console.warn(
    '[kave-auth] AVISO: GOOGLE_CLIENT_ID não configurado no .env. O login com Google ficará indisponível até ser definido.'
  );
}

const RAW_JWT_SECRET = (process.env.JWT_SECRET || '').trim();
if (!RAW_JWT_SECRET) {
  console.warn(
    '[kave-auth] AVISO: JWT_SECRET não configurado no .env. Usando chave temporária de desenvolvimento.'
  );
}
const SESSION_SECRET = new TextEncoder().encode(
  RAW_JWT_SECRET || crypto.createHash('sha256').update(`kave-dev-${__dirname}`).digest('hex')
);
const SESSION_COOKIE_NAME = 'kave_session';
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 days
const GOOGLE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/oauth2/v3/certs')
);

const app = express();
app.use(
  cors({
    origin: true,
    credentials: true,
  })
);
app.use(express.json());

// ============================================================================
// Persistent Auth Users Store (server/data/users.json)
// ============================================================================

const usersById = new Map();
const usersByGoogleSub = new Map();

function loadUsersFromDisk() {
  try {
    if (!fs.existsSync(USERS_FILE)) return;
    const raw = fs.readFileSync(USERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    for (const u of parsed) {
      if (!u?.id || !u?.google_sub) continue;
      usersById.set(u.id, u);
      usersByGoogleSub.set(u.google_sub, u);
      if (!usersDirectory.has(u.id)) {
        usersDirectory.set(u.id, {
          id: u.id,
          name: (u.name || 'Usuário').slice(0, 24),
          email: (u.email || '').toLowerCase(),
          avatarUrl: u.avatar_url || '',
          sockets: new Set(),
          lastSeen: u.updated_at || u.created_at || Date.now(),
        });
      }
    }
  } catch (err) {
    console.error('[kave-auth] Failed to load users.json:', err.message);
  }
}

function saveUsersToDisk() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const serialized = Array.from(usersById.values());
    fs.writeFileSync(USERS_FILE, JSON.stringify(serialized, null, 2), 'utf8');
  } catch (err) {
    console.error('[kave-auth] Failed to save users.json:', err.message);
  }
}

loadUsersFromDisk();

function toPublicAuthUser(user) {
  return {
    id: user.id,
    google_sub: user.google_sub,
    email: user.email,
    name: user.name,
    avatar_url: user.avatar_url || null,
    onboarding_completed: Boolean(user.onboarding_completed),
    created_at: user.created_at,
    updated_at: user.updated_at,
  };
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function extractSessionToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return cookies[SESSION_COOKIE_NAME];
  }
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

async function getAuthenticatedUser(req) {
  const token = extractSessionToken(req);
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, SESSION_SECRET, {
      algorithms: ['HS256'],
    });
    const uid = typeof payload.sub === 'string' ? payload.sub : '';
    if (!uid) return null;
    return usersById.get(uid) || null;
  } catch {
    return null;
  }
}

function setSessionCookie(res, token) {
  const isProd = process.env.NODE_ENV === 'production';
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    path: '/',
    maxAge: SESSION_MAX_AGE_SEC * 1000,
  });
}

// POST /auth/google — Verify Google id_token via JWKS, upsert user by google_sub, issue 30d JWT cookie
app.post('/auth/google', async (req, res) => {
  if (!GOOGLE_CLIENT_ID) {
    return res.status(503).json({
      error: 'GOOGLE_CLIENT_ID não configurado no servidor (.env).',
    });
  }

  const credential = typeof req.body?.credential === 'string' ? req.body.credential.trim() : '';
  if (!credential) {
    return res.status(400).json({ error: 'Token credential do Google ausente.' });
  }

  try {
    const { payload } = await jwtVerify(credential, GOOGLE_JWKS, {
      issuer: ['accounts.google.com', 'https://accounts.google.com'],
      audience: GOOGLE_CLIENT_ID,
    });

    const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    const name =
      typeof payload.name === 'string' && payload.name.trim()
        ? payload.name.trim().slice(0, 24)
        : email.split('@')[0]?.slice(0, 24) || 'Usuário';
    const picture = typeof payload.picture === 'string' ? payload.picture.trim() : null;

    if (!sub || !email) {
      return res.status(401).json({ error: 'Token do Google inválido (sub/email ausente).' });
    }

    const now = Date.now();
    let user = usersByGoogleSub.get(sub);
    if (!user) {
      user = {
        id: crypto.randomUUID(),
        google_sub: sub,
        email,
        name,
        avatar_url: picture,
        onboarding_completed: false,
        created_at: now,
        updated_at: now,
      };
      usersById.set(user.id, user);
      usersByGoogleSub.set(sub, user);
    } else {
      user.email = email;
      user.name = name || user.name;
      if (picture) user.avatar_url = picture;
      user.updated_at = now;
    }

    saveUsersToDisk();

    if (!usersDirectory.has(user.id)) {
      usersDirectory.set(user.id, {
        id: user.id,
        name: user.name,
        email: user.email,
        avatarUrl: user.avatar_url || '',
        sockets: new Set(),
        lastSeen: now,
      });
    } else {
      const dirUser = usersDirectory.get(user.id);
      dirUser.name = user.name;
      dirUser.email = user.email;
      if (user.avatar_url) dirUser.avatarUrl = user.avatar_url;
    }

    const sessionToken = await new SignJWT({
      sub: user.id,
      google_sub: user.google_sub,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('30d')
      .sign(SESSION_SECRET);

    setSessionCookie(res, sessionToken);

    return res.json({
      user: toPublicAuthUser(user),
      token: sessionToken,
    });
  } catch (err) {
    console.error('[kave-auth] Google token verification failed:', err?.message || err);
    return res.status(401).json({ error: 'Falha na verificação da conta Google.' });
  }
});

// GET /auth/me — Restore session from HttpOnly cookie or Bearer token
app.get('/auth/me', async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({
      error: 'Não autenticado.',
      googleClientId: GOOGLE_CLIENT_ID || null,
    });
  }
  return res.json({
    user: toPublicAuthUser(user),
    googleClientId: GOOGLE_CLIENT_ID || null,
  });
});

// POST /auth/logout — Clear session cookie
app.post('/auth/logout', (_req, res) => {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
  });
  return res.json({ ok: true });
});

// PATCH /auth/onboarding — Mark first-access tutorial as completed
app.patch('/auth/onboarding', async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Não autenticado.' });
  }
  user.onboarding_completed = true;
  user.updated_at = Date.now();
  saveUsersToDisk();
  return res.json({ ok: true, user: toPublicAuthUser(user) });
});

app.get('/health', (_req, res) => {
  let usersOnline = 0;
  for (const u of usersDirectory.values()) {
    if (u.sockets.size > 0) usersOnline++;
  }
  res.json({
    ok: true,
    rooms: rooms.size,
    servers: fixedServers.size,
    usersOnline,
  });
});

const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 5e6,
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

function loadPendingQueuesFromDisk() {
  try {
    if (!fs.existsSync(PENDING_QUEUES_FILE)) return;
    const raw = fs.readFileSync(PENDING_QUEUES_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    for (const [uid, items] of Object.entries(parsed)) {
      if (uid && Array.isArray(items) && items.length > 0) {
        pendingQueues.set(uid, items.slice(-MAX_PENDING_QUEUE));
      }
    }
  } catch (err) {
    console.error('[kave] Failed to load pending_queues.json:', err.message);
  }
}

function savePendingQueuesToDisk() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const obj = {};
    for (const [uid, items] of pendingQueues.entries()) {
      if (Array.isArray(items) && items.length > 0) {
        obj[uid] = items;
      }
    }
    fs.writeFileSync(PENDING_QUEUES_FILE, JSON.stringify(obj), 'utf8');
  } catch (err) {
    console.error('[kave] Failed to save pending_queues.json:', err.message);
  }
}

loadPendingQueuesFromDisk();

/**
 * Fixed Servers (persistent metadata on disk, ephemeral messages cleared when voice empties)
 * fixedServers: Map<serverId, FixedServerRecord>
 * inviteIndex: Map<inviteCode, serverId>
 * voiceRoomToServerId: Map<voiceRoomId, serverId>
 */
const fixedServers = new Map();
const inviteIndex = new Map();
const voiceRoomToServerId = new Map();
const MAX_SERVER_MESSAGES = 200;

function generateUniqueInviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 30; attempt++) {
    let code = '';
    for (let i = 0; i < 8; i++) {
      code += chars[crypto.randomInt(0, chars.length)];
    }
    if (!inviteIndex.has(code)) return code;
  }
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

function toPublicServer(srv) {
  return {
    id: srv.id,
    inviteCode: srv.inviteCode,
    name: srv.name,
    hasPassword: Boolean(srv.password),
    ownerId: srv.ownerId,
    voiceRoomId: srv.voiceRoomId,
    voiceChannelName: srv.voiceChannelName,
    textChannelName: srv.textChannelName,
    createdAt: srv.createdAt,
    voiceCount: srv.voiceParticipants.size,
  };
}

function getServerMembersList(srv) {
  const list = [];
  for (const uid of srv.memberUserIds) {
    const liveUser = usersDirectory.get(uid);
    const authRecord = usersById.get(uid);
    const saved = srv.members?.get(uid);
    const online = Boolean(liveUser && liveUser.sockets.size > 0);
    list.push({
      id: uid,
      name: (liveUser?.name || authRecord?.name || saved?.name || 'Membro').slice(0, 24),
      avatarUrl: liveUser?.avatarUrl || authRecord?.avatar_url || '',
      online,
      lastSeen: liveUser?.lastSeen || saved?.lastSeen || srv.createdAt,
    });
  }
  list.sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    if (a.id === srv.ownerId) return -1;
    if (b.id === srv.ownerId) return 1;
    return a.name.localeCompare(b.name);
  });
  return list;
}

function upsertServerMember(srv, uid, fallbackName = '') {
  if (!uid) return false;
  const liveUser = usersDirectory.get(uid);
  const name = (liveUser?.name || fallbackName || 'Membro').trim().slice(0, 24) || 'Membro';
  const lastSeen = liveUser?.lastSeen || Date.now();
  const prev = srv.members.get(uid);
  const hadId = srv.memberUserIds.has(uid);
  srv.memberUserIds.add(uid);
  srv.members.set(uid, { id: uid, name, lastSeen });
  return !hadId || !prev || prev.name !== name;
}

function broadcastServerMembers(srv) {
  io.to(`server:${srv.id}`).emit('server:members-updated', {
    serverId: srv.id,
    members: getServerMembersList(srv),
  });
}

function broadcastPresenceForUserServers(userId, updatedName) {
  if (!userId) return;
  let dirty = false;
  for (const srv of fixedServers.values()) {
    if (srv.memberUserIds.has(userId)) {
      if (updatedName) {
        const changed = upsertServerMember(srv, userId, updatedName);
        if (changed) dirty = true;
      }
      broadcastServerMembers(srv);
    }
  }
  if (dirty) saveServersToDisk();
}

function saveServersToDisk() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const serializable = Array.from(fixedServers.values()).map((srv) => ({
      id: srv.id,
      inviteCode: srv.inviteCode,
      name: srv.name,
      password: srv.password,
      ownerId: srv.ownerId,
      voiceRoomId: srv.voiceRoomId,
      voiceChannelName: srv.voiceChannelName,
      textChannelName: srv.textChannelName,
      createdAt: srv.createdAt,
      memberUserIds: Array.from(srv.memberUserIds),
      members: Array.from(srv.members.values()),
    }));
    fs.writeFileSync(SERVERS_FILE, JSON.stringify(serializable, null, 2), 'utf8');
  } catch (err) {
    console.error('[kave] Failed to persist servers.json:', err);
  }
}

function loadServersFromDisk() {
  try {
    if (!fs.existsSync(SERVERS_FILE)) return;
    const raw = fs.readFileSync(SERVERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;

    for (const item of parsed) {
      if (!item?.id || !item?.inviteCode) continue;
      const voiceRoomId = String(
        item.voiceRoomId || `SRV_${String(item.id).replace(/[^A-Za-z0-9_-]/g, '')}`
      ).toUpperCase();
      const memberMap = new Map();
      if (Array.isArray(item.members)) {
        for (const m of item.members) {
          if (m?.id) {
            memberMap.set(String(m.id), {
              id: String(m.id),
              name: String(m.name || 'Membro').slice(0, 24),
              lastSeen: Number(m.lastSeen) || Date.now(),
            });
          }
        }
      }
      const memberIds = new Set(Array.isArray(item.memberUserIds) ? item.memberUserIds : []);
      if (item.ownerId) memberIds.add(String(item.ownerId));
      for (const mid of memberIds) {
        if (!memberMap.has(mid)) {
          memberMap.set(mid, { id: mid, name: 'Membro', lastSeen: Number(item.createdAt) || Date.now() });
        }
      }

      const srv = {
        id: String(item.id),
        inviteCode: String(item.inviteCode).toUpperCase(),
        name: String(item.name || 'Servidor').slice(0, 32),
        password: String(item.password || '').slice(0, 32),
        ownerId: String(item.ownerId || ''),
        voiceRoomId,
        voiceChannelName: String(item.voiceChannelName || 'Voz Geral').slice(0, 32),
        textChannelName: String(item.textChannelName || 'chat-geral').slice(0, 32),
        createdAt: Number(item.createdAt) || Date.now(),
        memberUserIds: memberIds,
        members: memberMap,
        voiceParticipants: new Map(),
        messages: [],
      };
      fixedServers.set(srv.id, srv);
      inviteIndex.set(srv.inviteCode, srv.id);
      voiceRoomToServerId.set(srv.voiceRoomId, srv.id);
    }
    console.log(`[kave] Loaded ${fixedServers.size} fixed server(s) from disk`);
  } catch (err) {
    console.error('[kave] Failed to load servers.json:', err);
  }
}

loadServersFromDisk();

function syncServerVoiceState(voiceRoomId, { clearMessagesIfEmpty = false } = {}) {
  const serverId = voiceRoomToServerId.get(voiceRoomId);
  if (!serverId) return;
  const srv = fixedServers.get(serverId);
  if (!srv) return;

  const room = rooms.get(voiceRoomId);
  srv.voiceParticipants = room ? new Map(room.participants) : new Map();
  const participants = Array.from(srv.voiceParticipants.values());

  io.to(`server:${srv.id}`).emit('server:voice-state', {
    serverId: srv.id,
    participants,
  });
  io.emit('server:voice-count', {
    serverId: srv.id,
    voiceCount: participants.length,
  });

  if (clearMessagesIfEmpty && participants.length === 0) {
    srv.messages = [];
    io.to(`server:${srv.id}`).emit('server:messages-cleared', {
      serverId: srv.id,
      reason: 'voice-empty',
      timestamp: Date.now(),
    });
  }
}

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
  savePendingQueuesToDisk();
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

    // If this voice room belongs to a Fixed Server, sync voice state and wipe messages when empty
    if (voiceRoomToServerId.has(currentRoomId)) {
      syncServerVoiceState(currentRoomId, { clearMessagesIfEmpty: true });
    }
  };

  socket.on('join-room', ({ roomId, roomName, password, userName, userId, avatarUrl, muted = false, deafened = false } = {}) => {
    const cleanRoomId = String(roomId || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 32);
    if (!cleanRoomId) return;

    const linkedServerId = voiceRoomToServerId.get(cleanRoomId);
    const linkedServer = linkedServerId ? fixedServers.get(linkedServerId) : null;

    if (linkedServer) {
      const cleanUserId = String(userId || registeredUserId || '').trim();
      const isMember = cleanUserId && linkedServer.memberUserIds.has(cleanUserId);
      if (linkedServer.password && !isMember && String(password || '') !== linkedServer.password) {
        socket.emit('room-auth-required', {
          roomId: cleanRoomId,
          roomName: linkedServer.name,
          wrongPassword: Boolean(password),
        });
        return;
      }
    } else if (rooms.has(cleanRoomId)) {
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
        name: linkedServer
          ? `${linkedServer.name} • ${linkedServer.voiceChannelName}`
          : String(roomName || '').trim().slice(0, 32) || ('Sala #' + cleanRoomId),
        password: linkedServer
          ? linkedServer.password
          : String(password || '').trim().slice(0, 32),
        hostId: socket.id,
        participants: new Map(),
        messages: [],
      });
    }
    const room = rooms.get(cleanRoomId);

    const cleanUidForAvatar = String(userId || registeredUserId || '').trim();
    const resolvedAvatar =
      String(avatarUrl || '').trim() ||
      usersDirectory.get(cleanUidForAvatar)?.avatarUrl ||
      usersById.get(cleanUidForAvatar)?.avatar_url ||
      '';

    const participant = {
      id: socket.id,
      name: (userName || 'Convidado').trim().slice(0, 24),
      avatarUrl: resolvedAvatar,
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

    if (linkedServer) {
      syncServerVoiceState(cleanRoomId);
    }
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

    if (voiceRoomToServerId.has(currentRoomId)) {
      syncServerVoiceState(currentRoomId);
    }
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

  socket.on('webrtc-request-renegotiate', ({ to }) => {
    if (!to) return;
    io.to(to).emit('webrtc-request-renegotiate', { from: socket.id });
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
      savePendingQueuesToDisk();
    }

    io.emit('social:presence', { userId: cleanId, online: true });
    broadcastPresenceForUserServers(cleanId, cleanName);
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
        if (u.email && u.email.toLowerCase().includes(targetEmail)) {
          matches.push(u);
          if (matches.length >= 15) break;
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

  socket.on('friend:respond', ({ toUserId, fromUserId, accepted, accept } = {}, cb) => {
    const targetId = toUserId || fromUserId;
    const isAccepted = accepted !== undefined ? Boolean(accepted) : Boolean(accept);
    const responder = registeredUserId ? usersDirectory.get(registeredUserId) : null;
    if (!responder || !targetId || targetId === registeredUserId) {
      cb?.({ ok: false, error: 'Solicitação inválida.' });
      return;
    }

    if (isAccepted) {
      deliverOrQueue(targetId, 'friend:accepted', {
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
    ({ conversationId, type, recipientIds, text, imageUrl, conversationName, members } = {}, cb) => {
      const sender = registeredUserId ? usersDirectory.get(registeredUserId) : null;
      const cleanText = String(text || '').trim().slice(0, 1000);
      const cleanImageUrl =
        typeof imageUrl === 'string' && imageUrl.startsWith('data:image/') && imageUrl.length <= 4_500_000
          ? imageUrl
          : undefined;
      if (!sender || (!cleanText && !cleanImageUrl)) {
        cb?.({ ok: false, error: 'Mensagem inválida.' });
        return;
      }

      const message = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        conversationId,
        senderId: registeredUserId,
        senderName: sender.name,
        text: cleanText,
        ...(cleanImageUrl ? { imageUrl: cleanImageUrl } : {}),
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

  // =========================================================================
  // Fixed Servers (1 Voice Channel + 1 Text Channel, messages wiped on empty voice)
  // =========================================================================

  socket.on('server:create', ({ name, password, ownerId, ownerName } = {}, cb) => {
    const cleanName = String(name || '').trim().slice(0, 32);
    if (!cleanName) {
      cb?.({ ok: false, error: 'Informe um nome para o servidor.' });
      return;
    }

    const uid = String(ownerId || registeredUserId || '').trim();
    const id = `srv_${crypto.randomBytes(4).toString('hex')}`;
    const inviteCode = generateUniqueInviteCode();
    const voiceRoomId = `SRV_${id.toUpperCase()}`;

    const srv = {
      id,
      inviteCode,
      name: cleanName,
      password: String(password || '').trim().slice(0, 32),
      ownerId: uid,
      voiceRoomId,
      voiceChannelName: 'Voz Geral',
      textChannelName: 'chat-geral',
      createdAt: Date.now(),
      memberUserIds: new Set(uid ? [uid] : []),
      members: new Map(),
      voiceParticipants: new Map(),
      messages: [],
    };
    if (uid) {
      upsertServerMember(srv, uid, ownerName);
    }

    fixedServers.set(srv.id, srv);
    inviteIndex.set(srv.inviteCode, srv.id);
    voiceRoomToServerId.set(srv.voiceRoomId, srv.id);
    saveServersToDisk();

    socket.join(`server:${srv.id}`);
    cb?.({
      ok: true,
      server: toPublicServer(srv),
      messages: srv.messages,
      voiceParticipants: [],
      members: getServerMembersList(srv),
    });
  });

  socket.on('server:join-by-invite', ({ inviteCode, password, userId, userName } = {}, cb) => {
    const cleanCode = String(inviteCode || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    if (!cleanCode) {
      cb?.({ ok: false, error: 'Código de convite inválido.' });
      return;
    }

    const serverId = inviteIndex.get(cleanCode);
    const srv = serverId ? fixedServers.get(serverId) : null;
    if (!srv) {
      cb?.({ ok: false, error: 'Servidor não encontrado para este convite.' });
      return;
    }

    const uid = String(userId || registeredUserId || '').trim();
    const alreadyMember = uid && srv.memberUserIds.has(uid);

    if (srv.password && !alreadyMember && String(password || '') !== srv.password) {
      cb?.({
        ok: false,
        authRequired: true,
        wrongPassword: Boolean(password),
        serverPreview: {
          id: srv.id,
          name: srv.name,
          inviteCode: srv.inviteCode,
        },
      });
      return;
    }

    if (uid && upsertServerMember(srv, uid, userName)) {
      saveServersToDisk();
      broadcastServerMembers(srv);
    }

    socket.join(`server:${srv.id}`);
    cb?.({
      ok: true,
      server: toPublicServer(srv),
      messages: srv.messages,
      voiceParticipants: Array.from(srv.voiceParticipants.values()),
      members: getServerMembersList(srv),
    });
  });

  socket.on('server:subscribe', ({ serverId, userId } = {}, cb) => {
    const srv = serverId ? fixedServers.get(String(serverId)) : null;
    if (!srv) {
      cb?.({ ok: false, error: 'Servidor não encontrado.' });
      return;
    }

    const uid = String(userId || registeredUserId || '').trim();
    if (!uid || !srv.memberUserIds.has(uid)) {
      cb?.({
        ok: false,
        inviteRequired: true,
        error: 'Acesso permitido apenas via link de convite.',
      });
      return;
    }

    socket.join(`server:${srv.id}`);
    cb?.({
      ok: true,
      server: toPublicServer(srv),
      messages: srv.messages,
      voiceParticipants: Array.from(srv.voiceParticipants.values()),
      members: getServerMembersList(srv),
    });
  });

  socket.on('server:sync-list', ({ userId } = {}, cb) => {
    const uid = String(userId || registeredUserId || '').trim();
    const list = [];
    if (uid) {
      for (const srv of fixedServers.values()) {
        if (!srv.memberUserIds.has(uid)) continue;
        socket.join(`server:${srv.id}`);
        list.push(toPublicServer(srv));
      }
    }
    cb?.({ ok: true, servers: list });
  });

  socket.on('server:typing', ({ serverId, userId, userName, avatarUrl, isTyping } = {}) => {
    const srv = serverId ? fixedServers.get(String(serverId)) : null;
    const uid = String(userId || registeredUserId || '').trim();
    if (!srv || !uid || !srv.memberUserIds.has(uid)) return;
    socket.to(`server:${srv.id}`).emit('server:typing', {
      serverId: srv.id,
      userId: uid,
      userName: String(userName || usersDirectory.get(uid)?.name || 'Usuário').slice(0, 24),
      avatarUrl: String(avatarUrl || usersDirectory.get(uid)?.avatarUrl || usersById.get(uid)?.avatar_url || ''),
      isTyping: Boolean(isTyping),
    });
  });

  socket.on('dm:typing', ({ conversationId, toUserIds, senderId, senderName, avatarUrl, isTyping } = {}) => {
    const uid = String(senderId || registeredUserId || '').trim();
    if (!conversationId || !uid || !Array.isArray(toUserIds)) return;
    const payload = {
      conversationId,
      userId: uid,
      userName: String(senderName || usersDirectory.get(uid)?.name || 'Usuário').slice(0, 24),
      avatarUrl: String(avatarUrl || usersDirectory.get(uid)?.avatarUrl || usersById.get(uid)?.avatar_url || ''),
      isTyping: Boolean(isTyping),
    };
    for (const targetId of toUserIds) {
      if (!targetId || targetId === uid) continue;
      const targetUser = usersDirectory.get(String(targetId));
      if (targetUser && targetUser.sockets.size > 0) {
        for (const sid of targetUser.sockets) {
          io.to(sid).emit('dm:typing', payload);
        }
      }
    }
  });

  socket.on('server:chat-send', ({ serverId, text, imageUrl, senderId, senderName, senderAvatarUrl } = {}, cb) => {
    const srv = serverId ? fixedServers.get(String(serverId)) : null;
    const cleanText = String(text || '').trim().slice(0, 1000);
    const cleanImageUrl =
      typeof imageUrl === 'string' && imageUrl.startsWith('data:image/') && imageUrl.length <= 4_500_000
        ? imageUrl
        : undefined;
    if (!srv || (!cleanText && !cleanImageUrl)) {
      cb?.({ ok: false, error: 'Mensagem ou servidor inválido.' });
      return;
    }

    const uid = String(senderId || registeredUserId || socket.id).trim();
    const authorRecord = uid ? usersDirectory.get(uid) : null;
    const authRecord = uid ? usersById.get(uid) : null;
    const cleanSenderName =
      String(senderName || authorRecord?.name || authRecord?.name || 'Convidado').trim().slice(0, 24) || 'Convidado';
    const resolvedAvatar =
      String(senderAvatarUrl || '').trim() ||
      authorRecord?.avatarUrl ||
      authRecord?.avatar_url ||
      '';

    const msg = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      senderId: uid,
      senderName: cleanSenderName,
      avatarUrl: resolvedAvatar || undefined,
      ...(cleanImageUrl ? { imageUrl: cleanImageUrl } : {}),
      text: cleanText,
      timestamp: Date.now(),
    };

    srv.messages.push(msg);
    if (srv.messages.length > MAX_SERVER_MESSAGES) {
      srv.messages.shift();
    }

    io.to(`server:${srv.id}`).emit('server:chat-message', {
      serverId: srv.id,
      message: msg,
    });

    cb?.({ ok: true, message: msg });
  });

  socket.on('server:update', ({ serverId, userId, name, password, regenerateInvite } = {}, cb) => {
    const srv = serverId ? fixedServers.get(String(serverId)) : null;
    if (!srv) {
      cb?.({ ok: false, error: 'Servidor não encontrado.' });
      return;
    }
    const uid = String(userId || registeredUserId || '').trim();
    if (srv.ownerId && uid !== srv.ownerId) {
      cb?.({ ok: false, error: 'Apenas o criador do servidor pode editá-lo.' });
      return;
    }

    if (name !== undefined) {
      const cleanName = String(name).trim().slice(0, 32);
      if (cleanName) srv.name = cleanName;
    }
    if (password !== undefined) {
      srv.password = String(password).trim().slice(0, 32);
    }
    if (regenerateInvite) {
      inviteIndex.delete(srv.inviteCode);
      srv.inviteCode = generateUniqueInviteCode();
      inviteIndex.set(srv.inviteCode, srv.id);
    }

    saveServersToDisk();
    const publicSrv = toPublicServer(srv);
    io.to(`server:${srv.id}`).emit('server:updated', { server: publicSrv });
    cb?.({ ok: true, server: publicSrv });
  });

  socket.on('server:delete', ({ serverId, userId } = {}, cb) => {
    const srv = serverId ? fixedServers.get(String(serverId)) : null;
    if (!srv) {
      cb?.({ ok: false, error: 'Servidor não encontrado.' });
      return;
    }
    const uid = String(userId || registeredUserId || '').trim();
    if (srv.ownerId && uid !== srv.ownerId) {
      cb?.({ ok: false, error: 'Apenas o criador pode excluir o servidor.' });
      return;
    }

    fixedServers.delete(srv.id);
    inviteIndex.delete(srv.inviteCode);
    voiceRoomToServerId.delete(srv.voiceRoomId);
    saveServersToDisk();

    io.to(`server:${srv.id}`).emit('server:deleted', { serverId: srv.id });
    cb?.({ ok: true });
  });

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
          broadcastPresenceForUserServers(registeredUserId);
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
