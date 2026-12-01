import { invoke, isTauri } from '@tauri-apps/api/core';

export const GLOBAL_MUTE_SHORTCUT = 'CommandOrControl+Shift+M';
export const GLOBAL_DEAFEN_SHORTCUT = 'CommandOrControl+Shift+D';

export function isTauriEnv(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return isTauri();
  } catch {
    return '__TAURI_INTERNALS__' in window;
  }
}

interface CallControlsHandlers {
  onToggleMute: () => void;
  onToggleDeafen: () => void;
}

// Serializes bind/unbind operations so React 19 StrictMode double-mounts never race
let controlsQueue: Promise<void> = Promise.resolve();

function enqueueControlsOp<T>(op: () => Promise<T>): Promise<T> {
  const next = controlsQueue.then(op, op);
  controlsQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

/**
 * Registers Tauri System Tray listeners and Global Shortcuts (Mute / Deafen)
 * so the user can control voice even while in a fullscreen game.
 * Uses serialized operations, isolated try/catch per shortcut, and AbortSignal
 * to prevent leaked OS hotkeys or StrictMode race conditions.
 */
export function bindTauriCallControls(
  handlers: CallControlsHandlers,
  signal?: AbortSignal
): Promise<() => void> {
  if (!isTauriEnv() || signal?.aborted) {
    return Promise.resolve(() => {});
  }

  return enqueueControlsOp(async () => {
    if (signal?.aborted) return () => {};

    const cleanups: Array<() => Promise<void> | void> = [];
    const runCleanups = async () => {
      const fns = cleanups.splice(0, cleanups.length).reverse();
      for (const fn of fns) {
        try {
          await fn();
        } catch {
          // Ignore individual cleanup errors
        }
      }
    };

    // 1. Tray event listeners (isolated)
    try {
      const { listen } = await import('@tauri-apps/api/event');
      if (signal?.aborted) {
        await runCleanups();
        return () => {};
      }
      const unlistenMute = await listen('tray-toggle-mute', () => {
        handlers.onToggleMute();
      });
      cleanups.push(unlistenMute);

      if (signal?.aborted) {
        await runCleanups();
        return () => {};
      }
      const unlistenDeafen = await listen('tray-toggle-deafen', () => {
        handlers.onToggleDeafen();
      });
      cleanups.push(unlistenDeafen);
    } catch {
      // Ignore if event API is unavailable
    }

    if (signal?.aborted) {
      await runCleanups();
      return () => {};
    }

    // 2. Global shortcuts (each registered & tracked independently so failure of #2 never leaks #1)
    try {
      const { register, unregister, isRegistered } = await import(
        '@tauri-apps/plugin-global-shortcut'
      );

      const shortcuts: Array<{ combo: string; action: () => void }> = [
        { combo: GLOBAL_MUTE_SHORTCUT, action: () => handlers.onToggleMute() },
        { combo: GLOBAL_DEAFEN_SHORTCUT, action: () => handlers.onToggleDeafen() },
      ];

      for (const { combo, action } of shortcuts) {
        if (signal?.aborted) {
          await runCleanups();
          return () => {};
        }
        try {
          if (await isRegistered(combo)) {
            await unregister(combo);
          }
          if (signal?.aborted) {
            await runCleanups();
            return () => {};
          }
          await register(combo, (event) => {
            if (event.state === 'Pressed') {
              action();
            }
          });
          cleanups.push(() => unregister(combo).catch(() => {}));
        } catch {
          // Shortcut may already be claimed by OS/another app; continue with remaining shortcuts
        }
      }
    } catch {
      // Ignore if global shortcut plugin is unavailable
    }

    if (signal?.aborted) {
      await runCleanups();
      return () => {};
    }

    let cleaned = false;
    return () => {
      if (cleaned) return;
      cleaned = true;
      void enqueueControlsOp(runCleanups);
    };
  });
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function generatePkcePair(): Promise<{ verifier: string; challenge: string }> {
  const raw = new Uint8Array(48);
  crypto.getRandomValues(raw);
  const verifier = toBase64Url(raw);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = toBase64Url(new Uint8Array(digest));
  return { verifier, challenge };
}

function generateOAuthState(): string {
  const raw = new Uint8Array(24);
  crypto.getRandomValues(raw);
  return toBase64Url(raw);
}

/**
 * Runs RFC 8252 Desktop Google OAuth 2.0 flow using PKCE S256 + local 127.0.0.1 loopback server
 * in Rust and opens Google Sign-In in the user's default system browser.
 */
export async function startDesktopGoogleOAuth(clientId: string): Promise<{
  code: string;
  codeVerifier: string;
  redirectUri: string;
}> {
  const { verifier, challenge } = await generatePkcePair();
  const state = generateOAuthState();

  const res = await invoke<{ code: string; redirectUri: string }>('start_oauth_loopback', {
    clientId,
    codeChallenge: challenge,
    state,
  });

  return {
    code: res.code,
    codeVerifier: verifier,
    redirectUri: res.redirectUri,
  };
}
