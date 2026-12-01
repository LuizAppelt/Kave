import express from 'express';
import http from 'http';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';
import { AccessToken } from 'livekit-server-sdk';
import {
  initDb,
  getDbMode,
  loadAllState,
  persistUser,
  persistServer,
  persistServerMember,
  removeServerMemberFromDb,
  persistServerBan,
  removeServerFromDb,
  persistPendingEvent,
  clearPendingEventsInDb,
  closeDb,
} from './db.js';
import {
  initStorage,
  getStorageMode,
  LOCAL_UPLOADS_DIR,
  createPresignedImageUpload,
  storeImageBuffer,
} from './storage.js';
import {
  hashPassword,
  verifyPassword,
  checkPasswordBackoff,
  recordPasswordFailure,
  clearPasswordFailure,
  createSocketRateLimiter,
  sanitizeUploadedImageUrl,
} from './security.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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

const isProd = process.env.NODE_ENV === 'production';

const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || '').trim();
const GOOGLE_DESKTOP_CLIENT_ID = (process.env.GOOGLE_DESKTOP_CLIENT_ID || '').trim();
const GOOGLE_DESKTOP_CLIENT_SECRET = (process.env.GOOGLE_DESKTOP_CLIENT_SECRET || '').trim();
const GOOGLE_ALLOWED_AUDIENCES = Array.from(
  new Set([GOOGLE_CLIENT_ID, GOOGLE_DESKTOP_CLIENT_ID].filter(Boolean))
);
if (!GOOGLE_CLIENT_ID) {
  if (isProd) {
    console.error('[kave-auth] FATAL: GOOGLE_CLIENT_ID obrigatório em produção.');
    process.exit(1);
  }
  console.warn(
    '[kave-auth] AVISO: GOOGLE_CLIENT_ID não configurado no .env. O login com Google ficará indisponível até ser definido.'
  );
}

const DEFAULT_STUN_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];
const TURN_TTL_SEC = Math.min(86400, Math.max(300, Number(process.env.TURN_TTL_SEC) || 43200));
const MAX_ROOM_PARTICIPANTS = 10;

// Optional LiveKit SFU for 6-10 person calls
const LIVEKIT_URL = (process.env.LIVEKIT_URL || '').trim();
const LIVEKIT_API_KEY = (process.env.LIVEKIT_API_KEY || '').trim();
const LIVEKIT_API_SECRET = (process.env.LIVEKIT_API_SECRET || '').trim();
const LIVEKIT_ENABLED = Boolean(LIVEKIT_URL && LIVEKIT_API_KEY && LIVEKIT_API_SECRET);
const LIVEKIT_SFU_THRESHOLD = Math.max(
  2,
  Math.min(10, Number(process.env.LIVEKIT_SFU_THRESHOLD || 6) || 6)
);

const RAW_JWT_SECRET = (process.env.JWT_SECRET || '').trim();
if (isProd && RAW_JWT_SECRET.length < 32) {
  console.error('[kave-auth] FATAL: JWT_SECRET obrigatório (mínimo 32 caracteres) em produção.');
  process.exit(1);
}
if (!RAW_JWT_SECRET) {
  console.warn(
    '[kave-auth] AVISO: JWT_SECRET não configurado no .env. Usando chave efêmera de desenvolvimento.'
  );
}
const SESSION_SECRET = new TextEncoder().encode(
  RAW_JWT_SECRET || crypto.randomBytes(32).toString('hex')
);
const SESSION_COOKIE_NAME = 'kave_session';
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 days
const GOOGLE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/oauth2/v3/certs')
);

const DEFAULT_DEV_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:1420',
  'http://127.0.0.1:1420',
  'http://tauri.localhost',
  'https://tauri.localhost',
  'tauri://localhost',
];

const ENV_ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const ALLOWED_ORIGINS_SET = new Set(
  isProd
    ? [
        ...ENV_ALLOWED_ORIGINS,
        'http://tauri.localhost',
        'https://tauri.localhost',
        'tauri://localhost',
      ]
    : [...DEFAULT_DEV_ORIGINS, ...ENV_ALLOWED_ORIGINS]
);

function isOriginAllowed(origin) {
  // Requests without Origin header (health checks, curl, native clients)
  if (!origin) return true;
  if (ALLOWED_ORIGINS_SET.has(origin)) return true;
  return false;
}

const corsOriginValidator = (origin, callback) => {
  if (isOriginAllowed(origin)) {
    callback(null, true);
  } else {
    callback(new Error('Origin not allowed by CORS'));
  }
};

function sanitizeAvatarUrl(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().slice(0, 1024);
  if (!trimmed) return '';
  if (/^\/api\/uploads\/[a-zA-Z0-9._-]+$/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' && !/\.svg(\?.*)?$/i.test(parsed.pathname)) {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return '';
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function safeCb(cb, payload) {
  if (typeof cb === 'function') {
    try {
      cb(payload);
    } catch {
      // ignore ack callback errors
    }
  }
}

const app = express();
app.disable('x-powered-by');
const trustProxyEnv = process.env.TRUST_PROXY;
if (trustProxyEnv !== undefined && trustProxyEnv !== '') {
  const num = Number(trustProxyEnv);
  app.set('trust proxy', Number.isFinite(num) ? num : trustProxyEnv === 'true' ? 1 : false);
} else if (isProd) {
  app.set('trust proxy', 1);
}

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: false,
  })
);
app.use(
  cors({
    origin: corsOriginValidator,
    credentials: true,
  })
);
app.use(express.json({ limit: '100kb' }));

const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Muitas requisições. Aguarde um momento.' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Muitas tentativas de autenticação. Tente novamente em alguns minutos.' },
});

const uploadLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 25,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Limite de uploads atingido. Aguarde alguns minutos.' },
});

const rtcLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 40,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Limite de tokens RTC atingido. Aguarde um momento.' },
});

app.use(generalLimiter);

// ============================================================================
// Persistent Auth Users Store (PostgreSQL via db.js, atomic JSON fallback)
// ============================================================================

const usersById = new Map();
const usersByGoogleSub = new Map();
const usersDirectory = new Map();
const pendingFriendRequests = new Map();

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

async function verifyGoogleIdTokenAndIssueSession(credential, res) {
  const { payload } = await jwtVerify(credential, GOOGLE_JWKS, {
    issuer: ['accounts.google.com', 'https://accounts.google.com'],
    audience: GOOGLE_ALLOWED_AUDIENCES,
  });

  if (payload.email_verified === false) {
    return res.status(401).json({ error: 'E-mail da conta Google não verificado.' });
  }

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
    if (!user.name) user.name = name;
    if (picture) user.avatar_url = picture;
    user.updated_at = now;
  }

  persistUser(user, usersById);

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
}

// POST /auth/google — Verify Google id_token via JWKS, upsert user by google_sub, issue 30d JWT cookie
app.post('/auth/google', authLimiter, async (req, res) => {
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
    return await verifyGoogleIdTokenAndIssueSession(credential, res);
  } catch (err) {
    console.error('[kave-auth] Google token verification failed:', err?.message || err);
    return res.status(401).json({ error: 'Falha na verificação da conta Google.' });
  }
});

// POST /auth/google/desktop — RFC 8252 OAuth Desktop code + PKCE exchange
app.post('/auth/google/desktop', authLimiter, async (req, res) => {
  const desktopClientId = GOOGLE_DESKTOP_CLIENT_ID || GOOGLE_CLIENT_ID;
  if (!desktopClientId) {
    return res.status(503).json({
      error: 'GOOGLE_CLIENT_ID não configurado no servidor (.env).',
    });
  }

  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const codeVerifier = typeof req.body?.codeVerifier === 'string' ? req.body.codeVerifier.trim() : '';
  const redirectUri = typeof req.body?.redirectUri === 'string' ? req.body.redirectUri.trim() : '';

  if (!code || !codeVerifier || !redirectUri) {
    return res.status(400).json({ error: 'Parâmetros OAuth Desktop incompletos.' });
  }

  // Strictly validate loopback redirect_uri per RFC 8252 Section 7.3
  let parsedRedirect;
  try {
    parsedRedirect = new URL(redirectUri);
  } catch {
    return res.status(400).json({ error: 'redirectUri inválido.' });
  }
  const isLoopbackHost =
    parsedRedirect.hostname === '127.0.0.1' ||
    parsedRedirect.hostname === 'localhost' ||
    parsedRedirect.hostname === '[::1]';
  if (parsedRedirect.protocol !== 'http:' || !isLoopbackHost || !parsedRedirect.port) {
    return res.status(400).json({ error: 'redirectUri deve apontar para loopback local.' });
  }

  try {
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: desktopClientId,
      code,
      code_verifier: codeVerifier,
      redirect_uri: redirectUri,
    });
    if (GOOGLE_DESKTOP_CLIENT_SECRET) {
      form.set('client_secret', GOOGLE_DESKTOP_CLIENT_SECRET);
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(10000),
    });

    const tokenData = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || typeof tokenData.id_token !== 'string') {
      console.error('[kave-auth] Desktop token exchange failed:', tokenData?.error || tokenRes.status);
      return res.status(401).json({
        error:
          tokenData?.error_description ||
          'Falha ao trocar o código OAuth com o Google. Verifique as credenciais Desktop.',
      });
    }

    return await verifyGoogleIdTokenAndIssueSession(tokenData.id_token, res);
  } catch (err) {
    console.error('[kave-auth] Desktop OAuth error:', err?.message || err);
    return res.status(401).json({ error: 'Falha na autenticação Google Desktop.' });
  }
});

// GET /auth/me — Restore session from HttpOnly cookie or Bearer token
app.get('/auth/me', async (req, res) => {
  const user = await getAuthenticatedUser(req);
  const desktopClientId = GOOGLE_DESKTOP_CLIENT_ID || GOOGLE_CLIENT_ID || null;
  if (!user) {
    return res.status(401).json({
      error: 'Não autenticado.',
      googleClientId: GOOGLE_CLIENT_ID || null,
      googleDesktopClientId: desktopClientId,
    });
  }
  return res.json({
    user: toPublicAuthUser(user),
    googleClientId: GOOGLE_CLIENT_ID || null,
    googleDesktopClientId: desktopClientId,
  });
});

// GET /rtc/ice-servers — Authenticated ICE/TURN server configuration (free TURN tiers + STUN)
async function buildIceServersForUser(userId) {
  const iceServers = [...DEFAULT_STUN_SERVERS];
  let hasTurn = false;

  // Option 1: Cloudflare Calls TURN (free tier: 1 TB/month)
  const cfKeyId = (process.env.CLOUDFLARE_TURN_KEY_ID || '').trim();
  const cfToken = (process.env.CLOUDFLARE_TURN_API_TOKEN || '').trim();
  if (cfKeyId && cfToken) {
    try {
      const cfRes = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfKeyId)}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ttl: TURN_TTL_SEC }),
          signal: AbortSignal.timeout(5000),
        }
      );
      if (cfRes.ok) {
        const cfData = await cfRes.json();
        const list = Array.isArray(cfData?.iceServers)
          ? cfData.iceServers
          : cfData?.iceServers
            ? [cfData.iceServers]
            : [];
        if (list.length > 0) {
          iceServers.push(...list);
          hasTurn = true;
        }
      }
    } catch (err) {
      console.warn('[kave-rtc] Cloudflare TURN fetch failed, falling back:', err?.message || err);
    }
  }

  // Option 2: coturn / TURN REST API (ephemeral HMAC-SHA1 credentials)
  const turnUrls = (process.env.TURN_URLS || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);
  const turnSecret = (process.env.TURN_SECRET || '').trim();
  if (!hasTurn && turnUrls.length > 0 && turnSecret) {
    const expiry = Math.floor(Date.now() / 1000) + TURN_TTL_SEC;
    const username = `${expiry}:${userId}`;
    const credential = crypto.createHmac('sha1', turnSecret).update(username).digest('base64');
    iceServers.push({
      urls: turnUrls,
      username,
      credential,
    });
    hasTurn = true;
  }

  // Option 3: Metered.ca OpenRelay (free tier)
  const meteredApp = (process.env.METERED_APP_NAME || '').trim();
  const meteredKey = (process.env.METERED_API_KEY || '').trim();
  if (!hasTurn && meteredApp && meteredKey) {
    try {
      const mRes = await fetch(
        `https://${encodeURIComponent(meteredApp)}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredKey)}`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (mRes.ok) {
        const mList = await mRes.json();
        if (Array.isArray(mList) && mList.length > 0) {
          iceServers.push(...mList);
          hasTurn = true;
        }
      }
    } catch (err) {
      console.warn('[kave-rtc] Metered TURN fetch failed, falling back:', err?.message || err);
    }
  }

  // Option 4: Static free TURN credentials (e.g. OpenRelay / ExpressTURN)
  const turnUsername = (process.env.TURN_USERNAME || '').trim();
  const turnCredential = (process.env.TURN_CREDENTIAL || '').trim();
  if (!hasTurn && turnUrls.length > 0 && turnUsername && turnCredential) {
    iceServers.push({
      urls: turnUrls,
      username: turnUsername,
      credential: turnCredential,
    });
    hasTurn = true;
  }

  return { iceServers, ttl: TURN_TTL_SEC, hasTurn };
}

app.get('/rtc/ice-servers', rtcLimiter, async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Não autenticado.' });
  }
  const config = await buildIceServersForUser(user.id);
  res.setHeader('Cache-Control', 'no-store');
  return res.json(config);
});

// ============================================================================
// HTTP Authenticated Image Upload Routes (Cloudflare R2 / S3 or local fallback)
// ============================================================================

app.post('/api/uploads/presign', uploadLimiter, async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Autenticação necessária para enviar imagens.' });
  }

  const contentType = typeof req.body?.contentType === 'string' ? req.body.contentType.trim() : '';
  const contentLength = Number(req.body?.contentLength || 0);

  if (getStorageMode() !== 'r2') {
    return res.json({ ok: true, mode: 'direct', uploadUrl: '/api/uploads/image' });
  }

  try {
    const presigned = await createPresignedImageUpload({
      userId: user.id,
      contentType,
      contentLength,
    });
    return res.json({ ok: true, mode: 'presigned', ...presigned });
  } catch (err) {
    return res.status(400).json({ error: err?.message || 'Parâmetros de upload inválidos.' });
  }
});

app.post(
  '/api/uploads/image',
  uploadLimiter,
  express.raw({
    type: ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/octet-stream'],
    limit: '5mb',
  }),
  async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Autenticação necessária para enviar imagens.' });
    }

    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      return res.status(400).json({ error: 'Corpo da imagem ausente.' });
    }

    try {
      const protocol = req.protocol || 'http';
      const host = req.get('host');
      const baseUrl = host ? `${protocol}://${host}` : '';
      const stored = await storeImageBuffer({ buffer: buf, userId: user.id, baseUrl });
      return res.json({ ok: true, url: stored.url, mime: stored.mime, bytes: stored.bytes });
    } catch (err) {
      return res.status(400).json({ error: err?.message || 'Falha ao processar imagem.' });
    }
  }
);

app.get('/api/uploads/:filename', (req, res) => {
  const filename = String(req.params.filename || '');
  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) return res.status(400).end();
  const fullPath = path.join(LOCAL_UPLOADS_DIR, filename);
  if (!fullPath.startsWith(LOCAL_UPLOADS_DIR) || !fs.existsSync(fullPath)) {
    return res.status(404).end();
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('Content-Disposition', 'inline');
  return res.sendFile(fullPath);
});

// ============================================================================
// Optional LiveKit SFU Endpoints (6-10 user calls)
// ============================================================================

app.get('/rtc/sfu-config', (_req, res) => {
  res.json({
    enabled: LIVEKIT_ENABLED,
    threshold: LIVEKIT_SFU_THRESHOLD,
    url: LIVEKIT_ENABLED ? LIVEKIT_URL : null,
  });
});

app.post('/rtc/livekit-token', rtcLimiter, async (req, res) => {
  if (!LIVEKIT_ENABLED) {
    return res.status(503).json({ ok: false, error: 'LiveKit SFU não configurado no servidor.' });
  }
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ ok: false, error: 'Autenticação necessária.' });
  }

  const cleanRoomId = String(req.body?.roomId || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
  if (!cleanRoomId) {
    return res.status(400).json({ ok: false, error: 'roomId inválido.' });
  }

  const linkedServerId = voiceRoomToServerId.get(cleanRoomId);
  if (linkedServerId) {
    const srv = fixedServers.get(linkedServerId);
    if (!srv || srv.bannedUserIds.has(user.id) || !srv.memberUserIds.has(user.id)) {
      return res.status(403).json({ ok: false, error: 'Sem permissão para esta sala.' });
    }
  }

  try {
    const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
      identity: user.id,
      name: (req.body?.userName || user.name || 'Usuário').toString().trim().slice(0, 24),
      ttl: '2h',
    });
    at.addGrant({
      roomJoin: true,
      room: cleanRoomId,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });
    const token = await at.toJwt();
    return res.json({
      ok: true,
      url: LIVEKIT_URL,
      token,
      threshold: LIVEKIT_SFU_THRESHOLD,
    });
  } catch (err) {
    console.error('[kave-livekit] Token generation failed:', err?.message || err);
    return res.status(500).json({ ok: false, error: 'Falha ao gerar token LiveKit.' });
  }
});

// POST /auth/logout — Clear session cookie
app.post('/auth/logout', (_req, res) => {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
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
  persistUser(user, usersById);
  return res.json({ ok: true, user: toPublicAuthUser(user) });
});

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    db: getDbMode(),
    storage: getStorageMode(),
    sfu: LIVEKIT_ENABLED ? 'livekit' : 'p2p',
  });
});

const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 256e3, // 256 KB max (images use HTTP/R2, never WS base64)
  cors: {
    origin: corsOriginValidator,
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

// Authenticate every Socket.IO connection via JWT (handshake auth token or HttpOnly cookie)
io.use(async (socket, next) => {
  try {
    const authToken =
      typeof socket.handshake.auth?.token === 'string'
        ? socket.handshake.auth.token.trim()
        : '';
    const cookies = parseCookies(socket.handshake.headers?.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME] || '';
    const candidates = [authToken, cookieToken].filter(Boolean);

    for (const token of candidates) {
      try {
        const { payload } = await jwtVerify(token, SESSION_SECRET, {
          algorithms: ['HS256'],
        });
        const uid = typeof payload.sub === 'string' ? payload.sub : '';
        const user = uid ? usersById.get(uid) : null;
        if (user) {
          socket.data.userId = user.id;
          socket.data.user = user;
          return next();
        }
      } catch {
        // try next token candidate
      }
    }

    return next(new Error('UNAUTHORIZED'));
  } catch {
    return next(new Error('UNAUTHORIZED'));
  }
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
 * pendingQueues: Map<userId, Array<{ event: string, payload: any }>>
 */
const pendingQueues = new Map();
const MAX_PENDING_QUEUE = 60;

/**
 * Fixed Servers (PostgreSQL via db.js, atomic JSON fallback)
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
  const memberObj = { id: uid, name, lastSeen };
  srv.members.set(uid, memberObj);
  if (!hadId || !prev || prev.name !== name) {
    persistServerMember(srv.id, memberObj, fixedServers);
    return true;
  }
  return false;
}

function broadcastServerMembers(srv) {
  io.to(`server:${srv.id}`).emit('server:members-updated', {
    serverId: srv.id,
    members: getServerMembersList(srv),
  });
}

function broadcastPresenceForUserServers(userId, updatedName) {
  if (!userId) return;
  for (const srv of fixedServers.values()) {
    if (srv.memberUserIds.has(userId)) {
      if (updatedName) {
        upsertServerMember(srv, userId, updatedName);
      }
      broadcastServerMembers(srv);
    }
  }
}

function evictUserFromServer(srv, targetUserId, eventName, reason = '') {
  const voiceRoom = rooms.get(srv.voiceRoomId);
  if (voiceRoom) {
    for (const [sid, participant] of Array.from(voiceRoom.participants.entries())) {
      if (participant.userId === targetUserId) {
        const s = io.sockets.sockets.get(sid);
        voiceRoom.participants.delete(sid);
        socketRoomMap.delete(sid);
        if (s) {
          s.leave(srv.voiceRoomId);
          s.emit('room-closed', { roomId: srv.voiceRoomId, reason: eventName });
        }
        io.to(srv.voiceRoomId).emit('user-left', { id: sid });
      }
    }
    if (voiceRoom.participants.size === 0) {
      rooms.delete(srv.voiceRoomId);
    } else if (!voiceRoom.participants.has(voiceRoom.hostId)) {
      voiceRoom.hostId = voiceRoom.participants.keys().next().value;
      io.to(voiceRoom.id).emit('room-updated', {
        roomId: voiceRoom.id,
        oldRoomId: voiceRoom.id,
        roomName: voiceRoom.name,
        hasPassword: Boolean(voiceRoom.password),
        hostId: voiceRoom.hostId,
      });
    }
    syncServerVoiceState(srv.voiceRoomId, { clearMessagesIfEmpty: true });
  }

  const targetDir = usersDirectory.get(targetUserId);
  if (targetDir && targetDir.sockets.size > 0) {
    for (const sid of targetDir.sockets) {
      io.sockets.sockets.get(sid)?.leave(`server:${srv.id}`);
    }
  }
  deliverOrQueue(targetUserId, eventName, {
    serverId: srv.id,
    serverName: srv.name,
    reason,
  });
}

function getSocketClientIp(socket) {
  const xff = socket.handshake.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return socket.handshake.address || 'unknown';
}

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
  persistPendingEvent(userId, event, payload, pendingQueues, MAX_PENDING_QUEUE);
}

io.on('connection', (socket) => {
  const authUserId = socket.data.userId;
  let registeredUserId = authUserId;
  const limiter = createSocketRateLimiter();
  const clientIp = getSocketClientIp(socket);

  const safeOn = (event, handler) => {
    socket.on(event, (...args) => {
      try {
        const result = handler(...args);
        if (result && typeof result.catch === 'function') {
          result.catch((err) => {
            console.error(`[kave] Async socket handler error (${event}):`, err?.message || err);
          });
        }
      } catch (err) {
        console.error(`[kave] Socket handler error (${event}):`, err?.message || err);
      }
    });
  };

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

  safeOn('join-room', (rawPayload) => {
    if (!limiter.consume('join-room', 12, 30_000)) return;
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const { roomId, roomName, password, userName, avatarUrl, muted = false, deafened = false } = payload;
    const cleanRoomId = String(roomId || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 32);
    if (!cleanRoomId) return;

    const linkedServerId = voiceRoomToServerId.get(cleanRoomId);
    const linkedServer = linkedServerId ? fixedServers.get(linkedServerId) : null;

    if (linkedServer) {
      if (linkedServer.bannedUserIds.has(authUserId)) {
        socket.emit('server:banned', {
          serverId: linkedServer.id,
          serverName: linkedServer.name,
          reason: 'Você foi banido deste servidor.',
        });
        return;
      }
      const isMember = linkedServer.memberUserIds.has(authUserId);
      if (!isMember) {
        const backoffKey = `room:${clientIp}:${cleanRoomId}`;
        const backoff = checkPasswordBackoff(backoffKey);
        const check = linkedServer.password
          ? verifyPassword(password, linkedServer.password)
          : { valid: false, needsRehash: false };
        if (backoff.blocked || !linkedServer.password || !check.valid) {
          if (password && linkedServer.password) recordPasswordFailure(backoffKey);
          socket.emit('room-auth-required', {
            roomId: cleanRoomId,
            roomName: linkedServer.name,
            wrongPassword: Boolean(password),
          });
          return;
        }
        clearPasswordFailure(backoffKey);
        if (check.needsRehash) {
          linkedServer.password = hashPassword(password);
          persistServer(linkedServer, fixedServers);
        }
      }
    } else if (rooms.has(cleanRoomId)) {
      const existingRoom = rooms.get(cleanRoomId);
      if (existingRoom.password) {
        const backoffKey = `room:${clientIp}:${cleanRoomId}`;
        const backoff = checkPasswordBackoff(backoffKey);
        const check = verifyPassword(password, existingRoom.password);
        if (backoff.blocked || !check.valid) {
          if (password) recordPasswordFailure(backoffKey);
          socket.emit('room-auth-required', {
            roomId: cleanRoomId,
            roomName: existingRoom.name,
            wrongPassword: Boolean(password),
          });
          return;
        }
        clearPasswordFailure(backoffKey);
      }
    }

    // Enforce max participants per call (foco inicial: até 10 pessoas)
    const targetRoomBeforeJoin = rooms.get(cleanRoomId);
    if (
      targetRoomBeforeJoin &&
      !targetRoomBeforeJoin.participants.has(socket.id) &&
      targetRoomBeforeJoin.participants.size >= MAX_ROOM_PARTICIPANTS
    ) {
      socket.emit('room-error', {
        code: 'ROOM_FULL',
        error: `A sala atingiu o limite máximo de ${MAX_ROOM_PARTICIPANTS} participantes.`,
      });
      return;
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
          : hashPassword(String(password || '').trim().slice(0, 32)),
        hostId: socket.id,
        participants: new Map(),
        messages: [],
      });
    }
    const room = rooms.get(cleanRoomId);

    const resolvedAvatar =
      sanitizeAvatarUrl(avatarUrl) ||
      sanitizeAvatarUrl(usersDirectory.get(authUserId)?.avatarUrl) ||
      sanitizeAvatarUrl(usersById.get(authUserId)?.avatar_url) ||
      '';

    const safeUserName =
      typeof userName === 'string' && userName.trim()
        ? userName.trim().slice(0, 24)
        : (usersDirectory.get(authUserId)?.name || usersById.get(authUserId)?.name || 'Convidado').slice(0, 24);

    const participant = {
      id: socket.id,
      userId: authUserId,
      name: safeUserName,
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
      sfu: {
        enabled: LIVEKIT_ENABLED,
        threshold: LIVEKIT_SFU_THRESHOLD,
        url: LIVEKIT_ENABLED ? LIVEKIT_URL : null,
      },
    });

    // Notify existing participants
    socket.to(cleanRoomId).emit('user-joined', participant);

    if (linkedServer) {
      syncServerVoiceState(cleanRoomId);
    }
  });

  safeOn('room:update', (rawPayload, cb) => {
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const { name, code, password } = payload;
    const oldRoomId = socketRoomMap.get(socket.id);
    const room = oldRoomId ? rooms.get(oldRoomId) : null;
    if (!room) {
      safeCb(cb, { ok: false, error: 'Sala não encontrada.' });
      return;
    }
    if (voiceRoomToServerId.has(oldRoomId)) {
      safeCb(cb, { ok: false, error: 'Use as configurações do servidor para editar o canal de voz.' });
      return;
    }
    if (room.hostId !== socket.id) {
      safeCb(cb, { ok: false, error: 'Apenas o host pode editar a sala.' });
      return;
    }

    if (code !== undefined) {
      const newCode = String(code)
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 16);
      if (newCode.length < 2) {
        safeCb(cb, { ok: false, error: 'Código precisa ter pelo menos 2 caracteres.' });
        return;
      }
      if (newCode.startsWith('SRV_') || voiceRoomToServerId.has(newCode)) {
        safeCb(cb, { ok: false, error: 'Código reservado para servidores.' });
        return;
      }
      if (newCode !== oldRoomId) {
        if (rooms.has(newCode)) {
          safeCb(cb, { ok: false, error: 'Esse código já está em uso.' });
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
      room.password = hashPassword(String(password).trim().slice(0, 32));
    }

    io.to(room.id).emit('room-updated', {
      roomId: room.id,
      oldRoomId,
      roomName: room.name,
      hasPassword: Boolean(room.password),
      hostId: room.hostId,
    });

    safeCb(cb, {
      ok: true,
      roomId: room.id,
      roomName: room.name,
      hasPassword: Boolean(room.password),
    });
  });

  safeOn('update-status', (patch) => {
    if (!isPlainObject(patch)) return;
    const currentRoomId = socketRoomMap.get(socket.id);
    if (!currentRoomId || !rooms.has(currentRoomId)) return;
    const room = rooms.get(currentRoomId);
    const user = room.participants.get(socket.id);
    if (!user) return;

    if ('muted' in patch && typeof patch.muted === 'boolean') user.muted = patch.muted;
    if ('deafened' in patch && typeof patch.deafened === 'boolean') user.deafened = patch.deafened;
    if ('speaking' in patch && typeof patch.speaking === 'boolean') user.speaking = patch.speaking;
    if ('sharing' in patch && (patch.sharing === null || patch.sharing === 'screen' || patch.sharing === 'video')) {
      user.sharing = patch.sharing;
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
  safeOn('chat-message', (rawPayload) => {
    if (!isPlainObject(rawPayload)) return;
    const currentRoomId = socketRoomMap.get(socket.id);
    if (!currentRoomId || !rooms.has(currentRoomId)) return;
    const cleanText = String(rawPayload.text || '').trim().slice(0, 500);
    if (!cleanText) return;

    const room = rooms.get(currentRoomId);
    const sender = room.participants.get(socket.id);
    if (!sender) return;

    const msg = {
      id: crypto.randomUUID(),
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

  // WebRTC signaling — strictly restricted to validated peers inside the same room
  const getSameRoomTargetSocket = (to) => {
    if (typeof to !== 'string' || !to || to === socket.id) return null;
    const currentRoomId = socketRoomMap.get(socket.id);
    if (!currentRoomId) return null;
    const room = rooms.get(currentRoomId);
    if (!room || !room.participants.has(socket.id) || !room.participants.has(to)) return null;
    if (socketRoomMap.get(to) !== currentRoomId) return null;
    return io.sockets.sockets.get(to) || null;
  };

  safeOn('webrtc-offer', (rawPayload) => {
    if (!isPlainObject(rawPayload)) return;
    const { to, offer } = rawPayload;
    if (!offer || !isPlainObject(offer)) return;
    const targetSocket = getSameRoomTargetSocket(to);
    if (!targetSocket) return;
    targetSocket.emit('webrtc-offer', { from: socket.id, offer });
  });

  safeOn('webrtc-answer', (rawPayload) => {
    if (!isPlainObject(rawPayload)) return;
    const { to, answer } = rawPayload;
    if (!answer || !isPlainObject(answer)) return;
    const targetSocket = getSameRoomTargetSocket(to);
    if (!targetSocket) return;
    targetSocket.emit('webrtc-answer', { from: socket.id, answer });
  });

  safeOn('webrtc-ice-candidate', (rawPayload) => {
    if (!isPlainObject(rawPayload)) return;
    const { to, candidate } = rawPayload;
    if (!candidate || !isPlainObject(candidate)) return;
    const targetSocket = getSameRoomTargetSocket(to);
    if (!targetSocket) return;
    targetSocket.emit('webrtc-ice-candidate', { from: socket.id, candidate });
  });

  safeOn('webrtc-request-renegotiate', (rawPayload) => {
    if (!isPlainObject(rawPayload)) return;
    const { to } = rawPayload;
    const targetSocket = getSameRoomTargetSocket(to);
    if (!targetSocket) return;
    targetSocket.emit('webrtc-request-renegotiate', { from: socket.id });
  });

  // Latency ping
  safeOn('ping-check', (ts, cb) => {
    safeCb(cb, ts);
  });

  // =========================================================================
  // Social & Chat Engine (JWT-authenticated identity)
  // =========================================================================

  safeOn('social:register', (rawPayload) => {
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const authUser = usersById.get(authUserId);
    const cleanId = authUserId;
    const cleanName =
      (typeof payload.name === 'string' ? payload.name.trim() : '').slice(0, 24) ||
      authUser?.name ||
      'Convidado';
    const cleanEmail = (authUser?.email || '').toLowerCase().slice(0, 120);
    const cleanAvatar =
      sanitizeAvatarUrl(payload.avatarUrl) || sanitizeAvatarUrl(authUser?.avatar_url || '');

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
      clearPendingEventsInDb(cleanId, pendingQueues);
    }

    io.emit('social:presence', { userId: cleanId, online: true });
    broadcastPresenceForUserServers(cleanId, cleanName);
  });

  safeOn('social:presence-check', (rawPayload, cb) => {
    if (typeof cb !== 'function') return;
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const userIds = Array.isArray(payload.userIds) ? payload.userIds.slice(0, 200) : [];
    const result = {};
    for (const uid of userIds) {
      if (typeof uid !== 'string') continue;
      const u = usersDirectory.get(uid);
      result[uid] = Boolean(u && u.sockets.size > 0);
    }
    safeCb(cb, result);
  });

  safeOn('social:search', (rawPayload, cb) => {
    if (typeof cb !== 'function') return;
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const q = String(payload.query || '').trim();
    const matches = [];

    if (q.includes('@') && q.length >= 4) {
      const targetEmail = q.toLowerCase();
      for (const u of usersDirectory.values()) {
        if (u.id === authUserId) continue;
        if (u.email && u.email.toLowerCase().includes(targetEmail)) {
          matches.push(u);
          if (matches.length >= 15) break;
        }
      }
    } else if (!q.includes('@') && q.length >= 2) {
      const targetName = q.toLowerCase();
      for (const u of usersDirectory.values()) {
        if (u.id === authUserId) continue;
        if (u.name.toLowerCase().includes(targetName)) {
          matches.push(u);
          if (matches.length >= 15) break;
        }
      }
    }

    safeCb(cb, { results: matches.map(toPublicUser) });
  });

  safeOn('friend:request', (rawPayload, cb) => {
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const toUserId = typeof payload.toUserId === 'string' ? payload.toUserId.trim() : '';
    const sender = usersDirectory.get(authUserId);
    if (!sender || !toUserId || toUserId === authUserId || !usersDirectory.has(toUserId)) {
      safeCb(cb, { ok: false, error: 'Usuário inválido ou não encontrado.' });
      return;
    }

    let reqSet = pendingFriendRequests.get(toUserId);
    if (!reqSet) {
      reqSet = new Set();
      pendingFriendRequests.set(toUserId, reqSet);
    }
    reqSet.add(authUserId);

    deliverOrQueue(toUserId, 'friend:request-received', {
      id: crypto.randomUUID(),
      from: toPublicUser(sender),
      timestamp: Date.now(),
    });

    safeCb(cb, { ok: true });
  });

  safeOn('friend:respond', (rawPayload, cb) => {
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const targetId = String(payload.toUserId || payload.fromUserId || '').trim();
    const isAccepted =
      payload.accepted !== undefined ? Boolean(payload.accepted) : Boolean(payload.accept);
    const responder = usersDirectory.get(authUserId);
    if (!responder || !targetId || targetId === authUserId) {
      safeCb(cb, { ok: false, error: 'Solicitação inválida.' });
      return;
    }

    const reqSet = pendingFriendRequests.get(authUserId);
    if (!reqSet || !reqSet.has(targetId)) {
      safeCb(cb, { ok: false, error: 'Solicitação de amizade não encontrada.' });
      return;
    }
    reqSet.delete(targetId);

    if (isAccepted) {
      deliverOrQueue(targetId, 'friend:accepted', {
        friend: toPublicUser(responder),
        timestamp: Date.now(),
      });
    }

    safeCb(cb, { ok: true });
  });

  safeOn('group:create', (rawPayload, cb) => {
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const id = typeof payload.id === 'string' ? payload.id.trim().slice(0, 64) : '';
    if (!id) {
      safeCb(cb, { ok: false, error: 'Dados do grupo inválidos.' });
      return;
    }

    const cleanName = String(payload.name || '').trim().slice(0, 40) || 'Grupo';
    const rawMembers = Array.isArray(payload.members)
      ? payload.members.slice(0, 50)
      : Array.isArray(payload.memberIds)
        ? payload.memberIds.slice(0, 50).map((mid) => {
            const u = usersDirectory.get(String(mid));
            return u ? toPublicUser(u) : null;
          }).filter(Boolean)
        : [];

    const creatorUser = usersDirectory.get(authUserId);
    if (creatorUser && !rawMembers.some((m) => m && m.id === authUserId)) {
      rawMembers.unshift(toPublicUser(creatorUser));
    }

    const now = Date.now();
    for (const m of rawMembers) {
      if (m && typeof m.id === 'string' && m.id !== authUserId && usersDirectory.has(m.id)) {
        deliverOrQueue(m.id, 'group:created', {
          id,
          name: cleanName,
          members: rawMembers,
          createdBy: authUserId,
          createdAt: now,
          timestamp: now,
        });
      }
    }

    safeCb(cb, { ok: true, id, members: rawMembers, createdAt: now });
  });

  safeOn('dm:send', (rawPayload, cb) => {
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const { conversationId, type, recipientIds, text, imageUrl, conversationName, members } = payload;
    const sender = usersDirectory.get(authUserId);
    const cleanText = String(text || '').trim().slice(0, 1000);
    const cleanImageUrl = sanitizeUploadedImageUrl(imageUrl);
    if (!sender || typeof conversationId !== 'string' || !conversationId.trim() || (!cleanText && !cleanImageUrl)) {
      safeCb(cb, { ok: false, error: 'Mensagem inválida.' });
      return;
    }

    const message = {
      id: crypto.randomUUID(),
      conversationId: conversationId.trim().slice(0, 128),
      senderId: authUserId,
      senderName: sender.name,
      text: cleanText,
      ...(cleanImageUrl ? { imageUrl: cleanImageUrl } : {}),
      timestamp: Date.now(),
    };

    const recipients = Array.isArray(recipientIds) ? recipientIds.slice(0, 50) : [];
    const conversationType = type === 'group' ? 'group' : 'dm';
    const outPayload = {
      message,
      conversationType,
      conversationName: String(conversationName || '').slice(0, 64),
      sender: toPublicUser(sender),
      members: Array.isArray(members) ? members.slice(0, 50) : [],
    };

    for (const rid of recipients) {
      if (typeof rid === 'string' && rid && rid !== authUserId && usersDirectory.has(rid)) {
        deliverOrQueue(rid, 'dm:message', outPayload);
      }
    }

    safeCb(cb, { ok: true, message });
  });

  // =========================================================================
  // Fixed Servers (1 Voice Channel + 1 Text Channel, messages wiped on empty voice)
  // =========================================================================

  safeOn('server:create', (rawPayload, cb) => {
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const cleanName = String(payload.name || '').trim().slice(0, 32);
    if (!cleanName) {
      safeCb(cb, { ok: false, error: 'Informe um nome para o servidor.' });
      return;
    }

    const uid = authUserId;
    const ownerName =
      typeof payload.ownerName === 'string' && payload.ownerName.trim()
        ? payload.ownerName.trim().slice(0, 24)
        : usersDirectory.get(uid)?.name || usersById.get(uid)?.name || 'Usuário';

    let id = `srv_${crypto.randomBytes(6).toString('hex')}`;
    while (fixedServers.has(id)) {
      id = `srv_${crypto.randomBytes(6).toString('hex')}`;
    }
    const inviteCode = generateUniqueInviteCode();
    const voiceRoomId = `SRV_${id.toUpperCase()}`;

    const srv = {
      id,
      inviteCode,
      name: cleanName,
      password: hashPassword(String(payload.password || '').trim().slice(0, 32)),
      ownerId: uid,
      voiceRoomId,
      voiceChannelName: 'Voz Geral',
      textChannelName: 'chat-geral',
      createdAt: Date.now(),
      memberUserIds: new Set([uid]),
      members: new Map(),
      bannedUserIds: new Set(),
      voiceParticipants: new Map(),
      messages: [],
    };
    fixedServers.set(srv.id, srv);
    inviteIndex.set(srv.inviteCode, srv.id);
    voiceRoomToServerId.set(srv.voiceRoomId, srv.id);
    persistServer(srv, fixedServers);
    upsertServerMember(srv, uid, ownerName);

    socket.join(`server:${srv.id}`);
    safeCb(cb, {
      ok: true,
      server: toPublicServer(srv),
      messages: srv.messages,
      voiceParticipants: [],
      members: getServerMembersList(srv),
    });
  });

  safeOn('server:join-by-invite', (rawPayload, cb) => {
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const cleanCode = String(payload.inviteCode || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    if (!cleanCode) {
      safeCb(cb, { ok: false, error: 'Código de convite inválido.' });
      return;
    }

    const serverId = inviteIndex.get(cleanCode);
    const srv = serverId ? fixedServers.get(serverId) : null;
    if (!srv) {
      safeCb(cb, { ok: false, error: 'Servidor não encontrado para este convite.' });
      return;
    }

    const uid = authUserId;
    if (srv.bannedUserIds.has(uid)) {
      safeCb(cb, { ok: false, error: 'Você foi banido deste servidor.' });
      return;
    }
    const alreadyMember = srv.memberUserIds.has(uid);

    if (srv.password && !alreadyMember) {
      const backoffKey = `srv:${clientIp}:${srv.id}`;
      const backoff = checkPasswordBackoff(backoffKey);
      const check = verifyPassword(payload.password, srv.password);
      if (backoff.blocked || !check.valid) {
        if (payload.password) recordPasswordFailure(backoffKey);
        safeCb(cb, {
          ok: false,
          authRequired: true,
          wrongPassword: Boolean(payload.password),
          error: backoff.blocked ? 'Muitas tentativas incorretas. Aguarde alguns segundos.' : undefined,
          serverPreview: {
            id: '',
            name: srv.name,
            inviteCode: srv.inviteCode,
          },
        });
        return;
      }
      clearPasswordFailure(backoffKey);
      if (check.needsRehash) {
        srv.password = hashPassword(payload.password);
        persistServer(srv, fixedServers);
      }
    }

    const userName =
      typeof payload.userName === 'string' && payload.userName.trim()
        ? payload.userName.trim().slice(0, 24)
        : usersDirectory.get(uid)?.name || usersById.get(uid)?.name || 'Usuário';

    if (upsertServerMember(srv, uid, userName)) {
      broadcastServerMembers(srv);
    }

    socket.join(`server:${srv.id}`);
    safeCb(cb, {
      ok: true,
      server: toPublicServer(srv),
      messages: srv.messages,
      voiceParticipants: Array.from(srv.voiceParticipants.values()),
      members: getServerMembersList(srv),
    });
  });

  safeOn('server:subscribe', (rawPayload, cb) => {
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const srv = payload.serverId ? fixedServers.get(String(payload.serverId)) : null;
    if (!srv) {
      safeCb(cb, { ok: false, error: 'Servidor não encontrado.' });
      return;
    }

    if (srv.bannedUserIds.has(authUserId)) {
      safeCb(cb, { ok: false, error: 'Você foi banido deste servidor.' });
      return;
    }
    if (!srv.memberUserIds.has(authUserId)) {
      safeCb(cb, {
        ok: false,
        inviteRequired: true,
        error: 'Acesso permitido apenas via link de convite.',
      });
      return;
    }

    socket.join(`server:${srv.id}`);
    safeCb(cb, {
      ok: true,
      server: toPublicServer(srv),
      messages: srv.messages,
      voiceParticipants: Array.from(srv.voiceParticipants.values()),
      members: getServerMembersList(srv),
    });
  });

  safeOn('server:sync-list', (_rawPayload, cb) => {
    const list = [];
    for (const srv of fixedServers.values()) {
      if (!srv.memberUserIds.has(authUserId)) continue;
      socket.join(`server:${srv.id}`);
      list.push(toPublicServer(srv));
    }
    safeCb(cb, { ok: true, servers: list });
  });

  safeOn('server:typing', (rawPayload) => {
    if (!isPlainObject(rawPayload)) return;
    const { serverId, userName, avatarUrl, isTyping } = rawPayload;
    const srv = serverId ? fixedServers.get(String(serverId)) : null;
    if (!srv || !srv.memberUserIds.has(authUserId)) return;
    socket.to(`server:${srv.id}`).emit('server:typing', {
      serverId: srv.id,
      userId: authUserId,
      userName: String(userName || usersDirectory.get(authUserId)?.name || 'Usuário').slice(0, 24),
      avatarUrl:
        sanitizeAvatarUrl(avatarUrl) ||
        sanitizeAvatarUrl(usersDirectory.get(authUserId)?.avatarUrl) ||
        sanitizeAvatarUrl(usersById.get(authUserId)?.avatar_url),
      isTyping: Boolean(isTyping),
    });
  });

  safeOn('dm:typing', (rawPayload) => {
    if (!isPlainObject(rawPayload)) return;
    const { conversationId, toUserIds, senderName, avatarUrl, isTyping } = rawPayload;
    if (typeof conversationId !== 'string' || !conversationId || !Array.isArray(toUserIds)) return;
    const outPayload = {
      conversationId: conversationId.slice(0, 128),
      userId: authUserId,
      userName: String(senderName || usersDirectory.get(authUserId)?.name || 'Usuário').slice(0, 24),
      avatarUrl:
        sanitizeAvatarUrl(avatarUrl) ||
        sanitizeAvatarUrl(usersDirectory.get(authUserId)?.avatarUrl) ||
        sanitizeAvatarUrl(usersById.get(authUserId)?.avatar_url),
      isTyping: Boolean(isTyping),
    };
    for (const targetId of toUserIds.slice(0, 50)) {
      if (typeof targetId !== 'string' || !targetId || targetId === authUserId) continue;
      const targetUser = usersDirectory.get(targetId);
      if (targetUser && targetUser.sockets.size > 0) {
        for (const sid of targetUser.sockets) {
          io.sockets.sockets.get(sid)?.emit('dm:typing', outPayload);
        }
      }
    }
  });

  safeOn('server:chat-send', (rawPayload, cb) => {
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const { serverId, text, imageUrl, senderName, senderAvatarUrl } = payload;
    const srv = serverId ? fixedServers.get(String(serverId)) : null;
    if (!srv || !srv.memberUserIds.has(authUserId)) {
      safeCb(cb, { ok: false, error: 'Acesso negado ou servidor inválido.' });
      return;
    }

    const cleanText = String(text || '').trim().slice(0, 1000);
    const cleanImageUrl = sanitizeUploadedImageUrl(imageUrl);
    if (!cleanText && !cleanImageUrl) {
      safeCb(cb, { ok: false, error: 'Mensagem ou imagem inválida.' });
      return;
    }

    const authorRecord = usersDirectory.get(authUserId);
    const authRecord = usersById.get(authUserId);
    const cleanSenderName =
      String(senderName || authorRecord?.name || authRecord?.name || 'Convidado')
        .trim()
        .slice(0, 24) || 'Convidado';
    const resolvedAvatar =
      sanitizeAvatarUrl(senderAvatarUrl) ||
      sanitizeAvatarUrl(authorRecord?.avatarUrl) ||
      sanitizeAvatarUrl(authRecord?.avatar_url) ||
      '';

    const msg = {
      id: crypto.randomUUID(),
      senderId: authUserId,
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

    safeCb(cb, { ok: true, message: msg });
  });

  safeOn('server:update', (rawPayload, cb) => {
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const { serverId, name, password, regenerateInvite } = payload;
    const srv = serverId ? fixedServers.get(String(serverId)) : null;
    if (!srv) {
      safeCb(cb, { ok: false, error: 'Servidor não encontrado.' });
      return;
    }
    if (!srv.ownerId || authUserId !== srv.ownerId) {
      safeCb(cb, { ok: false, error: 'Apenas o criador do servidor pode editá-lo.' });
      return;
    }

    if (name !== undefined) {
      const cleanName = String(name).trim().slice(0, 32);
      if (cleanName) srv.name = cleanName;
    }
    if (password !== undefined) {
      srv.password = hashPassword(String(password).trim().slice(0, 32));
    }
    if (regenerateInvite) {
      inviteIndex.delete(srv.inviteCode);
      srv.inviteCode = generateUniqueInviteCode();
      inviteIndex.set(srv.inviteCode, srv.id);
    }

    persistServer(srv, fixedServers);
    const publicSrv = toPublicServer(srv);
    io.to(`server:${srv.id}`).emit('server:updated', { server: publicSrv });
    safeCb(cb, { ok: true, server: publicSrv });
  });

  // Moderation: Kick member (removes from members & voice; can rejoin via invite)
  safeOn('server:kick', (rawPayload, cb) => {
    if (!limiter.consume('server:mod', 15, 60_000)) {
      safeCb(cb, { ok: false, error: 'Muitas ações de moderação seguidas.' });
      return;
    }
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const srv = payload.serverId ? fixedServers.get(String(payload.serverId)) : null;
    const targetId = String(payload.targetUserId || '').trim();
    if (!srv) {
      safeCb(cb, { ok: false, error: 'Servidor não encontrado.' });
      return;
    }
    if (!srv.ownerId || authUserId !== srv.ownerId) {
      safeCb(cb, { ok: false, error: 'Apenas o dono do servidor pode expulsar membros.' });
      return;
    }
    if (!targetId || targetId === srv.ownerId) {
      safeCb(cb, { ok: false, error: 'Alvo inválido.' });
      return;
    }
    srv.memberUserIds.delete(targetId);
    srv.members.delete(targetId);
    removeServerMemberFromDb(srv.id, targetId, fixedServers);
    const cleanReason = String(payload.reason || '').trim().slice(0, 160);
    evictUserFromServer(srv, targetId, 'server:kicked', cleanReason);
    broadcastServerMembers(srv);
    safeCb(cb, { ok: true, targetUserId: targetId });
  });

  // Moderation: Ban member (persisted ban list checked on invite, subscribe, chat, voice)
  safeOn('server:ban', (rawPayload, cb) => {
    if (!limiter.consume('server:mod', 15, 60_000)) {
      safeCb(cb, { ok: false, error: 'Muitas ações de moderação seguidas.' });
      return;
    }
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const srv = payload.serverId ? fixedServers.get(String(payload.serverId)) : null;
    const targetId = String(payload.targetUserId || '').trim();
    if (!srv) {
      safeCb(cb, { ok: false, error: 'Servidor não encontrado.' });
      return;
    }
    if (!srv.ownerId || authUserId !== srv.ownerId) {
      safeCb(cb, { ok: false, error: 'Apenas o dono do servidor pode banir membros.' });
      return;
    }
    if (!targetId || targetId === srv.ownerId) {
      safeCb(cb, { ok: false, error: 'Alvo inválido.' });
      return;
    }
    srv.memberUserIds.delete(targetId);
    srv.members.delete(targetId);
    srv.bannedUserIds.add(targetId);
    const cleanReason = String(payload.reason || '').trim().slice(0, 160);
    removeServerMemberFromDb(srv.id, targetId, fixedServers);
    persistServerBan(srv.id, targetId, authUserId, cleanReason, fixedServers);
    evictUserFromServer(srv, targetId, 'server:banned', cleanReason);
    broadcastServerMembers(srv);
    safeCb(cb, { ok: true, targetUserId: targetId });
  });

  safeOn('server:leave', (rawPayload, cb) => {
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const srv = payload.serverId ? fixedServers.get(String(payload.serverId)) : null;
    if (!srv) {
      safeCb(cb, { ok: false, error: 'Servidor não encontrado.' });
      return;
    }
    if (srv.bannedUserIds.has(authUserId)) {
      safeCb(cb, { ok: false, error: 'Você foi banido deste servidor.' });
      return;
    }
    if (!srv.memberUserIds.has(authUserId)) {
      safeCb(cb, { ok: true, serverId: srv.id });
      return;
    }
    if (srv.ownerId && srv.ownerId === authUserId) {
      safeCb(cb, {
        ok: false,
        error: 'O criador não pode sair do servidor. Exclua-o nas configurações.',
      });
      return;
    }

    srv.memberUserIds.delete(authUserId);
    srv.members.delete(authUserId);
    removeServerMemberFromDb(srv.id, authUserId, fixedServers);

    // Kick all sockets of this user from the server's text and voice rooms
    const userDir = usersDirectory.get(authUserId);
    const userSockets = userDir ? Array.from(userDir.sockets) : [socket.id];
    for (const sid of userSockets) {
      const s = io.sockets.sockets.get(sid);
      if (s) {
        s.leave(`server:${srv.id}`);
      }
      if (socketRoomMap.get(sid) === srv.voiceRoomId) {
        const vRoom = rooms.get(srv.voiceRoomId);
        if (vRoom) {
          vRoom.participants.delete(sid);
          socketRoomMap.delete(sid);
          if (s) {
            s.to(srv.voiceRoomId).emit('user-left', { id: sid });
            s.leave(srv.voiceRoomId);
            s.emit('room-closed', { roomId: srv.voiceRoomId, reason: 'server-left' });
          }
          if (vRoom.participants.size === 0) {
            rooms.delete(srv.voiceRoomId);
          }
        }
      }
    }

    syncServerVoiceState(srv.voiceRoomId, { clearMessagesIfEmpty: true });
    broadcastServerMembers(srv);
    safeCb(cb, { ok: true, serverId: srv.id });
  });

  safeOn('server:delete', (rawPayload, cb) => {
    const payload = isPlainObject(rawPayload) ? rawPayload : {};
    const srv = payload.serverId ? fixedServers.get(String(payload.serverId)) : null;
    if (!srv) {
      safeCb(cb, { ok: false, error: 'Servidor não encontrado.' });
      return;
    }
    if (!srv.ownerId || authUserId !== srv.ownerId) {
      safeCb(cb, { ok: false, error: 'Apenas o criador pode excluir o servidor.' });
      return;
    }

    // Close active voice room for this server and expel all voice participants
    const voiceRoom = rooms.get(srv.voiceRoomId);
    if (voiceRoom) {
      io.to(srv.voiceRoomId).emit('room-closed', {
        roomId: srv.voiceRoomId,
        reason: 'server-deleted',
      });
      for (const sid of voiceRoom.participants.keys()) {
        socketRoomMap.delete(sid);
      }
      io.socketsLeave(srv.voiceRoomId);
      rooms.delete(srv.voiceRoomId);
    }

    fixedServers.delete(srv.id);
    inviteIndex.delete(srv.inviteCode);
    voiceRoomToServerId.delete(srv.voiceRoomId);
    removeServerFromDb(srv.id, fixedServers);

    io.to(`server:${srv.id}`).emit('server:deleted', { serverId: srv.id });
    io.socketsLeave(`server:${srv.id}`);
    safeCb(cb, { ok: true });
  });

  safeOn('leave-room', handleLeave);
  socket.on('disconnect', () => {
    limiter.clear();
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

async function bootstrap() {
  initStorage();
  await initDb();

  const { users, servers, pendingQueues: loadedQueues } = await loadAllState();

  for (const u of users) {
    usersById.set(u.id, u);
    usersByGoogleSub.set(u.google_sub, u);
    usersDirectory.set(u.id, {
      id: u.id,
      name: String(u.name || 'Usuário').slice(0, 24),
      email: String(u.email || '').toLowerCase(),
      avatarUrl: sanitizeAvatarUrl(u.avatar_url || ''),
      sockets: new Set(),
      lastSeen: u.updated_at || u.created_at || Date.now(),
    });
  }

  for (const item of servers) {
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
        memberMap.set(mid, {
          id: mid,
          name: 'Membro',
          lastSeen: Number(item.createdAt) || Date.now(),
        });
      }
    }

    const srv = {
      id: String(item.id),
      inviteCode: String(item.inviteCode).toUpperCase(),
      name: String(item.name || 'Servidor').slice(0, 32),
      password: String(item.password || ''),
      ownerId: String(item.ownerId || ''),
      voiceRoomId,
      voiceChannelName: String(item.voiceChannelName || 'Voz Geral').slice(0, 32),
      textChannelName: String(item.textChannelName || 'chat-geral').slice(0, 32),
      createdAt: Number(item.createdAt) || Date.now(),
      memberUserIds: memberIds,
      members: memberMap,
      bannedUserIds: new Set(Array.isArray(item.bannedUserIds) ? item.bannedUserIds : []),
      voiceParticipants: new Map(),
      messages: [],
    };
    fixedServers.set(srv.id, srv);
    inviteIndex.set(srv.inviteCode, srv.id);
    voiceRoomToServerId.set(srv.voiceRoomId, srv.id);
  }

  for (const [uid, items] of loadedQueues.entries()) {
    pendingQueues.set(uid, items.slice(-MAX_PENDING_QUEUE));
  }

  console.log(
    `[kave] State hydrated (${getDbMode()}): ${usersById.size} user(s), ${fixedServers.size} server(s).`
  );

  const PORT = process.env.PORT || 3001;
  server.listen(PORT, () => {
    console.log(
      `[kave] Server listening on http://localhost:${PORT} (db=${getDbMode()}, storage=${getStorageMode()}, sfu=${LIVEKIT_ENABLED ? 'livekit' : 'p2p'})`
    );
  });
}

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[kave] Received ${signal}. Closing server gracefully...`);
  io.close();
  server.close(async () => {
    await closeDb();
    process.exit(0);
  });
  setTimeout(async () => {
    await closeDb();
    process.exit(0);
  }, 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

bootstrap().catch((err) => {
  console.error('[kave] Fatal error during server bootstrap:', err);
  process.exit(1);
});
