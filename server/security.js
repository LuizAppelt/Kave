import crypto from 'crypto';

// ============================================================================
// Password Hashing (crypto.scrypt + crypto.timingSafeEqual)
// ============================================================================

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

export function isPasswordHashed(stored) {
  return typeof stored === 'string' && stored.startsWith('scrypt$');
}

export function hashPassword(plain) {
  const clean = String(plain || '').trim().slice(0, 64);
  if (!clean) return '';
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto
    .scryptSync(clean, salt, SCRYPT_KEYLEN, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
    })
    .toString('hex');
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived}`;
}

/**
 * Verifies a plaintext password against a stored scrypt hash (or legacy plaintext).
 * Uses crypto.timingSafeEqual in all paths to prevent timing attacks.
 */
export function verifyPassword(plain, stored) {
  if (!stored) return { valid: true, needsRehash: false };
  const candidate = String(plain || '');
  if (!candidate) return { valid: false, needsRehash: false };

  if (isPasswordHashed(stored)) {
    const parts = stored.split('$');
    if (parts.length !== 6) return { valid: false, needsRehash: false };
    const [, nStr, rStr, pStr, salt, expectedHex] = parts;
    const N = Number(nStr);
    const r = Number(rStr);
    const p = Number(pStr);
    if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p) || !salt || !expectedHex) {
      return { valid: false, needsRehash: false };
    }
    try {
      const expectedBuf = Buffer.from(expectedHex, 'hex');
      const derivedBuf = crypto.scryptSync(candidate, salt, expectedBuf.length, { N, r, p });
      const valid =
        derivedBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(derivedBuf, expectedBuf);
      return { valid, needsRehash: false };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  // Legacy plaintext migration path: constant-time compare via SHA-256 digests
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(String(stored)).digest();
  const valid = crypto.timingSafeEqual(a, b);
  return { valid, needsRehash: valid };
}

// ============================================================================
// Password Brute-Force Backoff (per IP / target)
// ============================================================================

const passwordFailures = new Map();
const MAX_BACKOFF_ENTRIES = 5000;

export function checkPasswordBackoff(key) {
  const entry = passwordFailures.get(key);
  if (!entry) return { blocked: false, retryAfterMs: 0 };
  const now = Date.now();
  if (entry.blockedUntil > now) {
    return { blocked: true, retryAfterMs: entry.blockedUntil - now };
  }
  if (now - entry.lastAttempt > 15 * 60 * 1000) {
    passwordFailures.delete(key);
  }
  return { blocked: false, retryAfterMs: 0 };
}

export function recordPasswordFailure(key) {
  const now = Date.now();
  if (passwordFailures.size > MAX_BACKOFF_ENTRIES) {
    // Evict oldest entries
    for (const [k, v] of passwordFailures.entries()) {
      if (now - v.lastAttempt > 15 * 60 * 1000) passwordFailures.delete(k);
    }
  }
  const prev = passwordFailures.get(key) || { count: 0, blockedUntil: 0, lastAttempt: now };
  const count = prev.count + 1;
  // Exponential backoff starting after 3 failed attempts: 2s, 4s, 8s, 16s, max 60s
  const delayMs = count >= 3 ? Math.min(60_000, 1000 * Math.pow(2, count - 2)) : 0;
  passwordFailures.set(key, {
    count,
    lastAttempt: now,
    blockedUntil: delayMs > 0 ? now + delayMs : 0,
  });
}

export function clearPasswordFailure(key) {
  passwordFailures.delete(key);
}

// ============================================================================
// Per-Socket Rate Limiter
// ============================================================================

export function createSocketRateLimiter() {
  const buckets = new Map();

  return {
    /**
     * Returns true if allowed, false if rate-limited.
     */
    consume(bucketKey, maxCount, windowMs) {
      const now = Date.now();
      let entry = buckets.get(bucketKey);
      if (!entry || now >= entry.resetAt) {
        entry = { count: 1, resetAt: now + windowMs };
        buckets.set(bucketKey, entry);
        return true;
      }
      entry.count += 1;
      return entry.count <= maxCount;
    },
    clear() {
      buckets.clear();
    },
  };
}

// ============================================================================
// URL Validation (Blocks base64 over WS, SVG XSS, javascript:, file://)
// ============================================================================

export function sanitizeUploadedImageUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return undefined;

  // Reject all data: URIs over WebSocket (no base64 in WS/RAM/localStorage)
  if (/^data:/i.test(trimmed)) return undefined;

  // Allow relative server-hosted upload paths (/api/uploads/<id>.<ext>)
  if (/^\/api\/uploads\/[a-zA-Z0-9._-]+$/.test(trimmed)) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    // Allow http only for localhost/127.0.0.1 in dev
    if (
      parsed.protocol === 'http:' &&
      parsed.hostname !== 'localhost' &&
      parsed.hostname !== '127.0.0.1'
    ) {
      return undefined;
    }
    if (/\.svg(\?.*)?$/i.test(parsed.pathname)) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function sanitizeAvatarUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return '';
  if (/^\/api\/uploads\/[a-zA-Z0-9._-]+$/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    if (/\.svg(\?.*)?$/i.test(parsed.pathname)) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}
