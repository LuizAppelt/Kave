import type { Conversation, FriendRequest, PublicUser } from '../types';

export const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';

const KEY_USER_ID = 'kave_user_id';
const KEY_USER_SUFFIX = 'kave_user_suffix';
const KEY_EMAIL = 'kave_email';
const KEY_FRIENDS = 'kave_friends';
const KEY_FRIEND_REQUESTS = 'kave_friend_requests';
const KEY_CONVERSATIONS = 'kave_conversations';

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

export function loadFriends(): PublicUser[] {
  try {
    const raw = localStorage.getItem(KEY_FRIENDS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveFriends(friends: PublicUser[]): void {
  try {
    localStorage.setItem(KEY_FRIENDS, JSON.stringify(friends));
  } catch {
    // ignore quota errors
  }
}

export function loadFriendRequests(): FriendRequest[] {
  try {
    const raw = localStorage.getItem(KEY_FRIEND_REQUESTS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveFriendRequests(requests: FriendRequest[]): void {
  try {
    localStorage.setItem(KEY_FRIEND_REQUESTS, JSON.stringify(requests));
  } catch {
    // ignore quota errors
  }
}

export function loadConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(KEY_CONVERSATIONS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveConversations(conversations: Conversation[]): void {
  try {
    const trimmed = conversations.map((c) => ({
      ...c,
      messages:
        c.messages.length > MAX_MESSAGES_PER_CONVERSATION
          ? c.messages.slice(-MAX_MESSAGES_PER_CONVERSATION)
          : c.messages,
    }));
    localStorage.setItem(KEY_CONVERSATIONS, JSON.stringify(trimmed));
  } catch {
    // ignore quota errors
  }
}
