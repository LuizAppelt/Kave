export const GLOBAL_MUTE_SHORTCUT = 'CommandOrControl+Shift+M';
export const GLOBAL_DEAFEN_SHORTCUT = 'CommandOrControl+Shift+D';

export function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

interface CallControlsHandlers {
  onToggleMute: () => void;
  onToggleDeafen: () => void;
}

/**
 * Registers Tauri System Tray listeners and Global Shortcuts (Mute / Deafen)
 * so the user can control voice even while in a fullscreen game.
 * Gracefully no-ops when running in a standard browser.
 */
export async function bindTauriCallControls(
  handlers: CallControlsHandlers
): Promise<() => void> {
  if (!isTauriEnv()) {
    return () => {};
  }

  const cleanups: Array<() => void> = [];

  try {
    const { listen } = await import('@tauri-apps/api/event');
    const unlistenMute = await listen('tray-toggle-mute', () => {
      handlers.onToggleMute();
    });
    const unlistenDeafen = await listen('tray-toggle-deafen', () => {
      handlers.onToggleDeafen();
    });
    cleanups.push(unlistenMute, unlistenDeafen);
  } catch {
    // Ignore if event API is unavailable
  }

  try {
    const { register, unregister, isRegistered } = await import(
      '@tauri-apps/plugin-global-shortcut'
    );

    if (await isRegistered(GLOBAL_MUTE_SHORTCUT)) {
      await unregister(GLOBAL_MUTE_SHORTCUT);
    }
    await register(GLOBAL_MUTE_SHORTCUT, (event) => {
      if (event.state === 'Pressed') {
        handlers.onToggleMute();
      }
    });

    if (await isRegistered(GLOBAL_DEAFEN_SHORTCUT)) {
      await unregister(GLOBAL_DEAFEN_SHORTCUT);
    }
    await register(GLOBAL_DEAFEN_SHORTCUT, (event) => {
      if (event.state === 'Pressed') {
        handlers.onToggleDeafen();
      }
    });

    cleanups.push(() => {
      unregister(GLOBAL_MUTE_SHORTCUT).catch(() => {});
      unregister(GLOBAL_DEAFEN_SHORTCUT).catch(() => {});
    });
  } catch {
    // Ignore if global shortcut cannot be registered (e.g. already taken by OS)
  }

  return () => {
    for (const fn of cleanups) {
      try {
        fn();
      } catch {
        // Ignore cleanup errors
      }
    }
  };
}
