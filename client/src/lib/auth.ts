import { SERVER_URL } from './social';

export interface AuthUser {
  id: string;
  google_sub: string;
  email: string;
  name: string;
  avatar_url: string | null;
  onboarding_completed: boolean;
  created_at: number;
  updated_at: number;
}

const SESSION_TOKEN_KEY = 'kave_session_token';

export function getStoredSessionToken(): string | null {
  try {
    return localStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredSessionToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(SESSION_TOKEN_KEY, token);
    else localStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

function buildAuthHeaders(): Record<string, string> {
  const token = getStoredSessionToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export async function fetchIceServers(): Promise<{
  iceServers: RTCIceServer[];
  hasTurn: boolean;
}> {
  try {
    const res = await fetch(`${SERVER_URL}/rtc/ice-servers`, {
      method: 'GET',
      credentials: 'include',
      headers: buildAuthHeaders(),
    });
    if (!res.ok) {
      return { iceServers: DEFAULT_ICE_SERVERS, hasTurn: false };
    }
    const data = await res.json().catch(() => ({}));
    if (Array.isArray(data?.iceServers) && data.iceServers.length > 0) {
      return {
        iceServers: data.iceServers as RTCIceServer[],
        hasTurn: Boolean(data.hasTurn),
      };
    }
    return { iceServers: DEFAULT_ICE_SERVERS, hasTurn: false };
  } catch {
    return { iceServers: DEFAULT_ICE_SERVERS, hasTurn: false };
  }
}

export async function fetchAuthMe(): Promise<{
  user: AuthUser | null;
  googleClientId: string | null;
  googleDesktopClientId: string | null;
}> {
  try {
    const res = await fetch(`${SERVER_URL}/auth/me`, {
      method: 'GET',
      credentials: 'include',
      headers: buildAuthHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    const envClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim() || null;
    const googleClientId = data?.googleClientId || envClientId;
    const googleDesktopClientId = data?.googleDesktopClientId || googleClientId;

    if (!res.ok || !data?.user) {
      if (res.status === 401) {
        setStoredSessionToken(null);
      }
      return { user: null, googleClientId, googleDesktopClientId };
    }

    return { user: data.user as AuthUser, googleClientId, googleDesktopClientId };
  } catch {
    const envClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim() || null;
    return { user: null, googleClientId: envClientId, googleDesktopClientId: envClientId };
  }
}

export async function loginWithGoogleDesktopCode(
  code: string,
  codeVerifier: string,
  redirectUri: string
): Promise<{
  ok: boolean;
  user?: AuthUser;
  error?: string;
}> {
  try {
    const res = await fetch(`${SERVER_URL}/auth/google/desktop`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, codeVerifier, redirectUri }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.user) {
      return {
        ok: false,
        error: data?.error || 'Não foi possível concluir o login Google Desktop.',
      };
    }
    if (data.token) {
      setStoredSessionToken(data.token);
    }
    return { ok: true, user: data.user as AuthUser };
  } catch {
    return { ok: false, error: 'Erro de conexão com o servidor.' };
  }
}

export async function loginWithGoogleCredential(credential: string): Promise<{
  ok: boolean;
  user?: AuthUser;
  error?: string;
}> {
  try {
    const res = await fetch(`${SERVER_URL}/auth/google`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.user) {
      return {
        ok: false,
        error: data?.error || 'Não foi possível entrar com o Google.',
      };
    }
    if (data.token) {
      setStoredSessionToken(data.token);
    }
    return { ok: true, user: data.user as AuthUser };
  } catch {
    return { ok: false, error: 'Erro de conexão com o servidor.' };
  }
}

export async function completeOnboardingOnServer(): Promise<void> {
  try {
    await fetch(`${SERVER_URL}/auth/onboarding`, {
      method: 'PATCH',
      credentials: 'include',
      headers: buildAuthHeaders(),
    });
  } catch {
    // non-fatal; localStorage fallback also persists
  }
}

export async function logoutFromServer(): Promise<void> {
  const headers = buildAuthHeaders();
  setStoredSessionToken(null);
  try {
    await fetch(`${SERVER_URL}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers,
    });
  } catch {
    // ignore network errors on logout
  }
}
