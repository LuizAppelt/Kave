import type { Conversation, FixedServer, FriendRequest, PublicUser } from '../types';

export const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';

const KEY_USER_ID = 'kave_user_id';
const KEY_USER_SUFFIX = 'kave_user_suffix';
const KEY_EMAIL = 'kave_email';
const KEY_FRIENDS = 'kave_friends';
const KEY_FRIEND_REQUESTS = 'kave_friend_requests';
const KEY_CONVERSATIONS = 'kave_conversations';
const KEY_SERVERS = 'kave_servers';

export const MAX_MESSAGES_PER_CONVERSATION = 200;

export function getOrCreateUserId(): string {
  const existing = localStorage.getItem(KEY_USER_ID);
  if (existing) return existing;
  const generated =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `u_${crypto.randomUUID().slice(0, 12)}`
      : `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  localStorage.setItem(KEY_USER_ID, generated);
  return generated;
}

export function getOrCreateUserSuffix(): string {
  const existing = localStorage.getItem(KEY_USER_SUFFIX);
  if (existing && /^[A-Z0-9]{4}$/.test(existing)) return existing;
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  localStorage.setItem(KEY_USER_SUFFIX, out);
  return out;
}

export function sanitizeRoomPrefix(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '')
    .slice(0, 11);
}

export function stripUserSuffix(code: string, suffix: string): string {
  const upper = code.trim().toUpperCase();
  const tag = `-${suffix}`;
  return upper.endsWith(tag) ? upper.slice(0, -tag.length) : upper.replace(/[^A-Z0-9_]/g, '').slice(0, 11);
}

export function buildRoomCodeWithSuffix(prefix: string, suffix: string): string {
  const clean = sanitizeRoomPrefix(prefix);
  if (!clean) return '';
  return `${clean}-${suffix}`;
}

export function makeDmConversationId(idA: string, idB: string): string {
  return 'dm:' + [idA, idB].sort().join(':');
}

export function makeGroupConversationId(): string {
  return 'grp:' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
}

export function loadEmail(): string {
  return localStorage.getItem(KEY_EMAIL) || '';
}

export function saveEmail(email: string): void {
  localStorage.setItem(KEY_EMAIL, email);
}

export function loadFriends(userId?: string): PublicUser[] {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(`${KEY_FRIENDS}_${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveFriends(friends: PublicUser[], userId?: string): void {
  if (!userId) return;
  try {
    localStorage.setItem(`${KEY_FRIENDS}_${userId}`, JSON.stringify(friends));
  } catch {
    // ignore quota errors
  }
}

export function loadFriendRequests(userId?: string): FriendRequest[] {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(`${KEY_FRIEND_REQUESTS}_${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveFriendRequests(requests: FriendRequest[], userId?: string): void {
  if (!userId) return;
  try {
    localStorage.setItem(`${KEY_FRIEND_REQUESTS}_${userId}`, JSON.stringify(requests));
  } catch {
    // ignore quota errors
  }
}

export function loadConversations(userId?: string): Conversation[] {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(`${KEY_CONVERSATIONS}_${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveConversations(conversations: Conversation[], userId?: string): void {
  if (!userId) return;
  try {
    const trimmed = conversations.map((c) => {
      const sliced =
        c.messages.length > MAX_MESSAGES_PER_CONVERSATION
          ? c.messages.slice(-MAX_MESSAGES_PER_CONVERSATION)
          : c.messages;
      const sanitizedMessages = sliced.map((m) =>
        m.imageUrl && m.imageUrl.startsWith('data:')
          ? { ...m, imageUrl: undefined }
          : m
      );
      return {
        ...c,
        messages: sanitizedMessages,
      };
    });
    localStorage.setItem(`${KEY_CONVERSATIONS}_${userId}`, JSON.stringify(trimmed));
  } catch {
    // ignore quota errors
  }
}

export function clearLegacyUnscopedSocialStorage(): void {
  try {
    localStorage.removeItem(KEY_FRIENDS);
    localStorage.removeItem(KEY_FRIEND_REQUESTS);
    localStorage.removeItem(KEY_CONVERSATIONS);
    localStorage.removeItem(KEY_EMAIL);
  } catch {
    // ignore storage errors
  }
}

export function loadServers(userId?: string): FixedServer[] {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(`${KEY_SERVERS}_${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveServers(servers: FixedServer[], userId?: string): void {
  if (!userId) return;
  try {
    localStorage.setItem(`${KEY_SERVERS}_${userId}`, JSON.stringify(servers));
  } catch {
    // ignore quota errors
  }
}

export function buildInviteLink(inviteCode: string): string {
  const clean = inviteCode.trim().toUpperCase();
  const configuredBase = (import.meta.env.VITE_APP_URL || '').trim().replace(/\/+$/, '');
  if (configuredBase) {
    return `${configuredBase}/?invite=${clean}`;
  }
  if (
    typeof window !== 'undefined' &&
    window.location?.origin?.startsWith('http') &&
    !window.location.origin.includes('tauri.localhost')
  ) {
    return `${window.location.origin}/?invite=${clean}`;
  }
  return `kave://invite/${clean}`;
}

export interface AckSocketLike {
  connected: boolean;
  emit: (event: string, payload: unknown, cb: (res?: unknown) => void) => void;
}

/**
 * Emits a Socket.IO event expecting an acknowledgement with a guaranteed timeout,
 * preventing modals and buttons from hanging indefinitely on network drops.
 */
export function emitWithAck<T = Record<string, unknown>>(
  socket: AckSocketLike | null | undefined,
  event: string,
  payload: unknown,
  timeoutMs = 8000
): Promise<{ ok: true; data: T } | { ok: false; error: string; timedOut?: boolean }> {
  return new Promise((resolve) => {
    if (!socket || !socket.connected) {
      resolve({ ok: false, error: 'Sem conexão com o servidor.' });
      return;
    }

    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({
        ok: false,
        timedOut: true,
        error: 'Tempo limite excedido ao comunicar com o servidor.',
      });
    }, timeoutMs);

    socket.emit(event, payload, (res?: unknown) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve({ ok: true, data: (res ?? {}) as T });
    });
  });
}

export function extractInviteCode(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  try {
    if (trimmed.includes('://') || trimmed.includes('invite=')) {
      const url = new URL(trimmed.startsWith('http') ? trimmed : `https://kave.local/${trimmed.replace(/^\?/, '?')}`);
      const q = url.searchParams.get('invite');
      if (q) return q.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const segments = url.pathname.split('/').filter(Boolean);
      const last = segments[segments.length - 1] || '';
      if (last) return last.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    }
  } catch {
    // fallback below
  }
  return trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
}
