import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';
import { hashPassword, isPasswordHashed } from './security.js';

const { Pool } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, 'data');
const SERVERS_FILE = path.join(DATA_DIR, 'servers.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const PENDING_QUEUES_FILE = path.join(DATA_DIR, 'pending_queues.json');

let pool = null;
let mode = 'json'; // 'postgres' | 'json'

function atomicWriteJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function shouldUseSsl(connectionString) {
  if (!connectionString) return false;
  if (/sslmode=disable/i.test(connectionString)) return false;
  if (/sslmode=require|sslmode=verify/i.test(connectionString)) return true;
  try {
    const u = new URL(connectionString);
    const localHosts = new Set(['localhost', '127.0.0.1', 'postgres', 'db']);
    return !localHosts.has(u.hostname);
  } catch {
    return false;
  }
}

async function runMigrations(pgPool) {
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      google_sub TEXT UNIQUE NOT NULL,
      email TEXT NOT NULL,
      name TEXT NOT NULL,
      avatar_url TEXT,
      onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fixed_servers (
      id TEXT PRIMARY KEY,
      invite_code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL DEFAULT '',
      owner_id TEXT NOT NULL,
      voice_room_id TEXT UNIQUE NOT NULL,
      voice_channel_name TEXT NOT NULL DEFAULT 'Voz Geral',
      text_channel_name TEXT NOT NULL DEFAULT 'chat-geral',
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS server_members (
      server_id TEXT NOT NULL REFERENCES fixed_servers(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      last_seen BIGINT NOT NULL,
      PRIMARY KEY (server_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS server_bans (
      server_id TEXT NOT NULL REFERENCES fixed_servers(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      banned_by TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      banned_at BIGINT NOT NULL,
      PRIMARY KEY (server_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS pending_queues (
      id BIGSERIAL PRIMARY KEY,
      user_id TEXT NOT NULL,
      event TEXT NOT NULL,
      payload JSONB NOT NULL,
      created_at BIGINT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_pending_queues_user_id ON pending_queues (user_id, id);
  `);
}

function readLegacyJsonArray(filePath) {
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error(`[kave-db] Failed to read legacy ${path.basename(filePath)}:`, err.message);
    return [];
  }
}

function readLegacyPendingQueues() {
  try {
    if (!fs.existsSync(PENDING_QUEUES_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(PENDING_QUEUES_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    console.error('[kave-db] Failed to read legacy pending_queues.json:', err.message);
    return {};
  }
}

/**
 * One-time automatic migration from legacy server/data/*.json into PostgreSQL
 * when the database tables are still empty.
 */
async function migrateLegacyJsonIfEmpty(pgPool) {
  const { rows: userCountRows } = await pgPool.query('SELECT COUNT(*)::int AS c FROM users');
  const { rows: srvCountRows } = await pgPool.query('SELECT COUNT(*)::int AS c FROM fixed_servers');

  if (userCountRows[0].c === 0 && fs.existsSync(USERS_FILE)) {
    const legacyUsers = readLegacyJsonArray(USERS_FILE);
    for (const u of legacyUsers) {
      if (!u?.id || !u?.google_sub) continue;
      await pgPool.query(
        `INSERT INTO users (id, google_sub, email, name, avatar_url, onboarding_completed, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO NOTHING`,
        [
          String(u.id),
          String(u.google_sub),
          String(u.email || '').toLowerCase(),
          String(u.name || 'Usuário').slice(0, 24),
          u.avatar_url || null,
          Boolean(u.onboarding_completed),
          Number(u.created_at) || Date.now(),
          Number(u.updated_at) || Date.now(),
        ]
      );
    }
    if (legacyUsers.length > 0) {
      console.log(`[kave-db] Migrated ${legacyUsers.length} user(s) from users.json to PostgreSQL.`);
    }
  }

  if (srvCountRows[0].c === 0 && fs.existsSync(SERVERS_FILE)) {
    const legacyServers = readLegacyJsonArray(SERVERS_FILE);
    for (const s of legacyServers) {
      if (!s?.id || !s?.inviteCode) continue;
      const rawPw = String(s.password || '').trim();
      const pwHash = rawPw ? (isPasswordHashed(rawPw) ? rawPw : hashPassword(rawPw)) : '';
      const voiceRoomId = String(
        s.voiceRoomId || `SRV_${String(s.id).replace(/[^A-Za-z0-9_-]/g, '')}`
      ).toUpperCase();

      await pgPool.query(
        `INSERT INTO fixed_servers (id, invite_code, name, password_hash, owner_id, voice_room_id, voice_channel_name, text_channel_name, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (id) DO NOTHING`,
        [
          String(s.id),
          String(s.inviteCode).toUpperCase(),
          String(s.name || 'Servidor').slice(0, 32),
          pwHash,
          String(s.ownerId || ''),
          voiceRoomId,
          String(s.voiceChannelName || 'Voz Geral').slice(0, 32),
          String(s.textChannelName || 'chat-geral').slice(0, 32),
          Number(s.createdAt) || Date.now(),
        ]
      );

      const memberMap = new Map();
      if (Array.isArray(s.members)) {
        for (const m of s.members) {
          if (m?.id) {
            memberMap.set(String(m.id), {
              id: String(m.id),
              name: String(m.name || 'Membro').slice(0, 24),
              lastSeen: Number(m.lastSeen) || Date.now(),
            });
          }
        }
      }
      if (Array.isArray(s.memberUserIds)) {
        for (const mid of s.memberUserIds) {
          if (mid && !memberMap.has(String(mid))) {
            memberMap.set(String(mid), {
              id: String(mid),
              name: 'Membro',
              lastSeen: Number(s.createdAt) || Date.now(),
            });
          }
        }
      }
      if (s.ownerId && !memberMap.has(String(s.ownerId))) {
        memberMap.set(String(s.ownerId), {
          id: String(s.ownerId),
          name: 'Dono',
          lastSeen: Number(s.createdAt) || Date.now(),
        });
      }

      for (const m of memberMap.values()) {
        await pgPool.query(
          `INSERT INTO server_members (server_id, user_id, name, last_seen)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (server_id, user_id) DO NOTHING`,
          [String(s.id), m.id, m.name, m.lastSeen]
        );
      }

      if (Array.isArray(s.bannedUserIds)) {
        for (const bid of s.bannedUserIds) {
          if (!bid) continue;
          await pgPool.query(
            `INSERT INTO server_bans (server_id, user_id, banned_by, reason, banned_at)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (server_id, user_id) DO NOTHING`,
            [String(s.id), String(bid), String(s.ownerId || ''), '', Date.now()]
          );
        }
      }
    }
    if (legacyServers.length > 0) {
      console.log(`[kave-db] Migrated ${legacyServers.length} server(s) from servers.json to PostgreSQL.`);
    }
  }

  const { rows: pqCountRows } = await pgPool.query('SELECT COUNT(*)::int AS c FROM pending_queues');
  if (pqCountRows[0].c === 0 && fs.existsSync(PENDING_QUEUES_FILE)) {
    const legacyQueues = readLegacyPendingQueues();
    let count = 0;
    for (const [uid, items] of Object.entries(legacyQueues)) {
      if (!uid || !Array.isArray(items)) continue;
      for (const item of items) {
        if (!item?.event) continue;
        await pgPool.query(
          `INSERT INTO pending_queues (user_id, event, payload, created_at)
           VALUES ($1, $2, $3::jsonb, $4)`,
          [uid, String(item.event), JSON.stringify(item.payload ?? {}), Date.now()]
        );
        count++;
      }
    }
    if (count > 0) {
      console.log(`[kave-db] Migrated ${count} pending event(s) to PostgreSQL.`);
    }
  }
}

export async function initDb() {
  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  if (!databaseUrl) {
    mode = 'json';
    if (process.env.NODE_ENV === 'production') {
      console.warn(
        '[kave-db] AVISO: DATABASE_URL não configurado em produção! Usando fallback JSON local (não recomendado em discos efêmeros).'
      );
    } else {
      console.log('[kave-db] DATABASE_URL ausente — usando persistência JSON atômica local (server/data/).');
    }
    return { mode };
  }

  pool = new Pool({
    connectionString: databaseUrl,
    ssl: shouldUseSsl(databaseUrl) ? { rejectUnauthorized: false } : undefined,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  pool.on('error', (err) => {
    console.error('[kave-db] Unexpected PostgreSQL pool error:', err.message);
  });

  await runMigrations(pool);
  await migrateLegacyJsonIfEmpty(pool);
  mode = 'postgres';
  console.log('[kave-db] Connected to PostgreSQL and verified schema.');
  return { mode };
}

export function getDbMode() {
  return mode;
}

export async function loadAllState() {
  if (mode === 'postgres' && pool) {
    const [usersRes, serversRes, membersRes, bansRes, queuesRes] = await Promise.all([
      pool.query('SELECT * FROM users'),
      pool.query('SELECT * FROM fixed_servers'),
      pool.query('SELECT * FROM server_members'),
      pool.query('SELECT * FROM server_bans'),
      pool.query('SELECT user_id, event, payload FROM pending_queues ORDER BY id ASC'),
    ]);

    const users = usersRes.rows.map((r) => ({
      id: r.id,
      google_sub: r.google_sub,
      email: r.email,
      name: r.name,
      avatar_url: r.avatar_url || null,
      onboarding_completed: Boolean(r.onboarding_completed),
      created_at: Number(r.created_at),
      updated_at: Number(r.updated_at),
    }));

    const membersByServer = new Map();
    for (const m of membersRes.rows) {
      if (!membersByServer.has(m.server_id)) membersByServer.set(m.server_id, []);
      membersByServer.get(m.server_id).push({
        id: m.user_id,
        name: m.name,
        lastSeen: Number(m.last_seen),
      });
    }

    const bansByServer = new Map();
    for (const b of bansRes.rows) {
      if (!bansByServer.has(b.server_id)) bansByServer.set(b.server_id, []);
      bansByServer.get(b.server_id).push({
        userId: b.user_id,
        bannedBy: b.banned_by,
        reason: b.reason || '',
        bannedAt: Number(b.banned_at),
      });
    }

    const servers = serversRes.rows.map((s) => {
      const members = membersByServer.get(s.id) || [];
      const bans = bansByServer.get(s.id) || [];
      return {
        id: s.id,
        inviteCode: s.invite_code,
        name: s.name,
        password: s.password_hash || '',
        ownerId: s.owner_id,
        voiceRoomId: s.voice_room_id,
        voiceChannelName: s.voice_channel_name,
        textChannelName: s.text_channel_name,
        createdAt: Number(s.created_at),
        members,
        memberUserIds: members.map((m) => m.id),
        bannedUserIds: bans.map((b) => b.userId),
      };
    });

    const pendingQueues = new Map();
    for (const row of queuesRes.rows) {
      if (!pendingQueues.has(row.user_id)) pendingQueues.set(row.user_id, []);
      pendingQueues.get(row.user_id).push({ event: row.event, payload: row.payload });
    }

    return { users, servers, pendingQueues };
  }

  // JSON fallback mode
  const users = readLegacyJsonArray(USERS_FILE).filter((u) => u?.id && u?.google_sub);
  const rawServers = readLegacyJsonArray(SERVERS_FILE).filter((s) => s?.id && s?.inviteCode);
  let migratedPlaintextPw = false;
  const servers = rawServers.map((s) => {
    let pw = String(s.password || '').trim();
    if (pw && !isPasswordHashed(pw)) {
      pw = hashPassword(pw);
      migratedPlaintextPw = true;
    }
    return {
      ...s,
      password: pw,
      bannedUserIds: Array.isArray(s.bannedUserIds) ? s.bannedUserIds : [],
    };
  });
  if (migratedPlaintextPw) {
    try {
      atomicWriteJson(SERVERS_FILE, servers);
    } catch {
      // ignore
    }
  }

  const rawQueues = readLegacyPendingQueues();
  const pendingQueues = new Map();
  for (const [uid, items] of Object.entries(rawQueues)) {
    if (uid && Array.isArray(items) && items.length > 0) {
      pendingQueues.set(uid, items);
    }
  }
  return { users, servers, pendingQueues };
}

// ============================================================================
// Write helpers (PostgreSQL when active, atomic JSON fallback otherwise)
// ============================================================================

export function persistUser(user, allUsersMap) {
  if (mode === 'postgres' && pool) {
    pool
      .query(
        `INSERT INTO users (id, google_sub, email, name, avatar_url, onboarding_completed, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO UPDATE SET
           email = EXCLUDED.email,
           name = EXCLUDED.name,
           avatar_url = EXCLUDED.avatar_url,
           onboarding_completed = EXCLUDED.onboarding_completed,
           updated_at = EXCLUDED.updated_at`,
        [
          user.id,
          user.google_sub,
          user.email,
          user.name,
          user.avatar_url || null,
          Boolean(user.onboarding_completed),
          Number(user.created_at) || Date.now(),
          Number(user.updated_at) || Date.now(),
        ]
      )
      .catch((err) => console.error('[kave-db] persistUser error:', err.message));
    return;
  }

  try {
    atomicWriteJson(USERS_FILE, Array.from(allUsersMap.values()));
  } catch (err) {
    console.error('[kave-db] Failed to save users.json:', err.message);
  }
}

function serializeServersForJson(allServersMap) {
  return Array.from(allServersMap.values()).map((srv) => ({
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
    bannedUserIds: Array.from(srv.bannedUserIds || []),
  }));
}

export function persistServer(srv, allServersMap) {
  if (mode === 'postgres' && pool) {
    pool
      .query(
        `INSERT INTO fixed_servers (id, invite_code, name, password_hash, owner_id, voice_room_id, voice_channel_name, text_channel_name, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (id) DO UPDATE SET
           invite_code = EXCLUDED.invite_code,
           name = EXCLUDED.name,
           password_hash = EXCLUDED.password_hash,
           voice_channel_name = EXCLUDED.voice_channel_name,
           text_channel_name = EXCLUDED.text_channel_name`,
        [
          srv.id,
          srv.inviteCode,
          srv.name,
          srv.password || '',
          srv.ownerId,
          srv.voiceRoomId,
          srv.voiceChannelName,
          srv.textChannelName,
          Number(srv.createdAt) || Date.now(),
        ]
      )
      .catch((err) => console.error('[kave-db] persistServer error:', err.message));
    return;
  }

  try {
    atomicWriteJson(SERVERS_FILE, serializeServersForJson(allServersMap));
  } catch (err) {
    console.error('[kave-db] Failed to save servers.json:', err.message);
  }
}

export function persistServerMember(serverId, member, allServersMap) {
  if (mode === 'postgres' && pool) {
    pool
      .query(
        `INSERT INTO server_members (server_id, user_id, name, last_seen)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (server_id, user_id) DO UPDATE SET
           name = EXCLUDED.name,
           last_seen = EXCLUDED.last_seen`,
        [serverId, member.id, member.name, Number(member.lastSeen) || Date.now()]
      )
      .catch((err) => console.error('[kave-db] persistServerMember error:', err.message));
    return;
  }

  try {
    atomicWriteJson(SERVERS_FILE, serializeServersForJson(allServersMap));
  } catch (err) {
    console.error('[kave-db] Failed to save servers.json:', err.message);
  }
}

export function removeServerMemberFromDb(serverId, userId, allServersMap) {
  if (mode === 'postgres' && pool) {
    pool
      .query('DELETE FROM server_members WHERE server_id = $1 AND user_id = $2', [serverId, userId])
      .catch((err) => console.error('[kave-db] removeServerMember error:', err.message));
    return;
  }

  try {
    atomicWriteJson(SERVERS_FILE, serializeServersForJson(allServersMap));
  } catch (err) {
    console.error('[kave-db] Failed to save servers.json:', err.message);
  }
}

export function persistServerBan(serverId, userId, bannedBy, reason, allServersMap) {
  if (mode === 'postgres' && pool) {
    pool
      .query(
        `INSERT INTO server_bans (server_id, user_id, banned_by, reason, banned_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (server_id, user_id) DO UPDATE SET
           banned_by = EXCLUDED.banned_by,
           reason = EXCLUDED.reason,
           banned_at = EXCLUDED.banned_at`,
        [serverId, userId, bannedBy || '', String(reason || '').slice(0, 160), Date.now()]
      )
      .catch((err) => console.error('[kave-db] persistServerBan error:', err.message));
    return;
  }

  try {
    atomicWriteJson(SERVERS_FILE, serializeServersForJson(allServersMap));
  } catch (err) {
    console.error('[kave-db] Failed to save servers.json:', err.message);
  }
}

export function removeServerFromDb(serverId, allServersMap) {
  if (mode === 'postgres' && pool) {
    pool
      .query('DELETE FROM fixed_servers WHERE id = $1', [serverId])
      .catch((err) => console.error('[kave-db] removeServerFromDb error:', err.message));
    return;
  }

  try {
    atomicWriteJson(SERVERS_FILE, serializeServersForJson(allServersMap));
  } catch (err) {
    console.error('[kave-db] Failed to save servers.json:', err.message);
  }
}

export function persistPendingEvent(userId, event, payload, allPendingQueuesMap, maxQueue = 60) {
  if (mode === 'postgres' && pool) {
    pool
      .query(
        `INSERT INTO pending_queues (user_id, event, payload, created_at)
         VALUES ($1, $2, $3::jsonb, $4)`,
        [userId, event, JSON.stringify(payload ?? {}), Date.now()]
      )
      .then(() =>
        pool.query(
          `DELETE FROM pending_queues
           WHERE id IN (
             SELECT id FROM pending_queues
             WHERE user_id = $1
             ORDER BY id DESC
             OFFSET $2
           )`,
          [userId, maxQueue]
        )
      )
      .catch((err) => console.error('[kave-db] persistPendingEvent error:', err.message));
    return;
  }

  try {
    const obj = {};
    for (const [uid, items] of allPendingQueuesMap.entries()) {
      if (Array.isArray(items) && items.length > 0) obj[uid] = items;
    }
    atomicWriteJson(PENDING_QUEUES_FILE, obj);
  } catch (err) {
    console.error('[kave-db] Failed to save pending_queues.json:', err.message);
  }
}

export function clearPendingEventsInDb(userId, allPendingQueuesMap) {
  if (mode === 'postgres' && pool) {
    pool
      .query('DELETE FROM pending_queues WHERE user_id = $1', [userId])
      .catch((err) => console.error('[kave-db] clearPendingEventsInDb error:', err.message));
    return;
  }

  try {
    const obj = {};
    for (const [uid, items] of allPendingQueuesMap.entries()) {
      if (Array.isArray(items) && items.length > 0) obj[uid] = items;
    }
    atomicWriteJson(PENDING_QUEUES_FILE, obj);
  } catch (err) {
    console.error('[kave-db] Failed to save pending_queues.json:', err.message);
  }
}

export async function closeDb() {
  if (pool) {
    await pool.end().catch(() => {});
    pool = null;
  }
}
