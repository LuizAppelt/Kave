/**
 * Zero-asset subtle call sound effects synthesized via Web Audio API.
 */
let sharedCtx: AudioContext | null = null;
let sfxSinkId = '';

type SinkCapableAudioContext = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

function applySinkToCtx(ctx: AudioContext) {
  const sinkCtx = ctx as SinkCapableAudioContext;
  if (typeof sinkCtx.setSinkId === 'function') {
    sinkCtx.setSinkId(sfxSinkId || '').catch(() => {
      if (sfxSinkId) {
        sinkCtx.setSinkId?.('').catch(() => {});
      }
    });
  }
}

export function setSfxOutputDevice(deviceId: string): void {
  sfxSinkId = deviceId || '';
  if (sharedCtx && sharedCtx.state !== 'closed') {
    applySinkToCtx(sharedCtx);
  }
}

function getCtx(): AudioContext | null {
  try {
    if (!sharedCtx || sharedCtx.state === 'closed') {
      sharedCtx = new AudioContext();
      applySinkToCtx(sharedCtx);
    }
    if (sharedCtx.state === 'suspended') {
      sharedCtx.resume().catch(() => {});
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

function playTone(freq: number, duration: number, startOffset = 0, gainPeak = 0.06) {
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.onended = () => {
    try {
      osc.disconnect();
      gain.disconnect();
    } catch {
      // ignore disconnect errors
    }
  };

  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export const sfx = {
  mute() {
    playTone(340, 0.08, 0, 0.05);
    playTone(250, 0.09, 0.05, 0.045);
  },
  unmute() {
    playTone(280, 0.07, 0, 0.045);
    playTone(420, 0.09, 0.05, 0.05);
  },
  join() {
    playTone(440, 0.09, 0, 0.045);
    playTone(587, 0.12, 0.07, 0.05);
  },
  leave() {
    playTone(440, 0.09, 0, 0.045);
    playTone(310, 0.13, 0.07, 0.045);
  },
  message() {
    playTone(660, 0.06, 0, 0.03);
  },
};

/**
 * Deterministic accent color palette for user avatars based on name/id.
 */
const AVATAR_STYLES = [
  'bg-[#252a4a] text-[#c7d2fe] border-transparent',
  'bg-[#332614] text-[#fde68a] border-transparent',
  'bg-[#152e22] text-[#a7f3d0] border-transparent',
  'bg-[#162b3b] text-[#bae6fd] border-transparent',
  'bg-[#2a1e3f] text-[#ddd6fe] border-transparent',
  'bg-[#381b24] text-[#fecdd3] border-transparent',
];

export function getAvatarStyle(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_STYLES[Math.abs(hash) % AVATAR_STYLES.length];
}
