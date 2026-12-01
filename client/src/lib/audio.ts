import type { InputProfile } from '../types';

export interface MicSession {
  rawStream: MediaStream;
  outputStream: MediaStream;
  getLevel: () => number;
  getDbfs: () => number;
  setGateOpen: (open: boolean) => void;
  cleanup: () => void;
}

const MIN_DBFS = -60;
const MAX_DBFS = -10;

/**
 * Acquires microphone audio configured according to the selected InputProfile:
 * - 'voice-isolation': browser NS + AEC + AGC + lightweight 85Hz high-pass filter
 *   and gentle compressor to suppress keyboard/fan rumble with minimal CPU.
 * - 'normal': raw/natural audio with browser processing disabled for lowest latency.
 *
 * Uses time-domain RMS dBFS for VAD / Noise Gate calibration instead of linear FFT
 * averages, eliminating false positives from high-frequency hiss/fans.
 */
export async function createMicSession(
  profile: InputProfile,
  deviceId?: string
): Promise<MicSession> {
  const isIsolated = profile === 'voice-isolation';

  const audioConstraints: MediaTrackConstraints = {
    echoCancellation: isIsolated,
    noiseSuppression: isIsolated,
    autoGainControl: isIsolated,
    channelCount: { ideal: 1 },
    ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
  };

  let rawStream: MediaStream;
  try {
    rawStream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraints,
      video: false,
    });
  } catch {
    // Fallback to default device if saved deviceId is unplugged
    rawStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: isIsolated,
        noiseSuppression: isIsolated,
        autoGainControl: isIsolated,
      },
      video: false,
    });
  }

  const audioCtx = new AudioContext({ latencyHint: 'interactive' });
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  const source = audioCtx.createMediaStreamSource(rawStream);
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 512;

  // Transparent unity gain node (1.0 when open, 0.0 when gated)
  const gateGain = audioCtx.createGain();
  gateGain.gain.value = 1;

  const destination = audioCtx.createMediaStreamDestination();

  if (isIsolated) {
    const highpass = audioCtx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 85;

    const compressor = audioCtx.createDynamicsCompressor();
    compressor.threshold.value = -24;
    compressor.knee.value = 20;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.12;

    source.connect(highpass);
    highpass.connect(compressor);
    compressor.connect(analyser);
    compressor.connect(gateGain);
    gateGain.connect(destination);
  } else {
    source.connect(analyser);
    source.connect(gateGain);
    gateGain.connect(destination);
  }

  const outputStream = destination.stream;
  const timeDomainBuf = new Float32Array(analyser.fftSize);

  const getDbfs = (): number => {
    analyser.getFloatTimeDomainData(timeDomainBuf);
    let sumSq = 0;
    for (let i = 0; i < timeDomainBuf.length; i++) {
      const sample = timeDomainBuf[i];
      sumSq += sample * sample;
    }
    const rms = Math.sqrt(sumSq / timeDomainBuf.length);
    if (rms <= 1e-6) return -100;
    return 20 * Math.log10(rms);
  };

  // Maps dBFS [-60 dBFS .. -10 dBFS] to a clean 0..100 UI/Noise Gate scale
  const getLevel = (): number => {
    const dbfs = getDbfs();
    if (dbfs <= MIN_DBFS) return 0;
    if (dbfs >= MAX_DBFS) return 100;
    return Math.round(((dbfs - MIN_DBFS) / (MAX_DBFS - MIN_DBFS)) * 100);
  };

  let lastGateOpen = true;
  const setGateOpen = (open: boolean) => {
    if (open === lastGateOpen) return;
    lastGateOpen = open;
    const now = audioCtx.currentTime;
    gateGain.gain.setTargetAtTime(open ? 1 : 0, now, open ? 0.008 : 0.055);
  };

  const cleanup = () => {
    rawStream.getTracks().forEach((t) => t.stop());
    outputStream.getTracks().forEach((t) => t.stop());
    audioCtx.close().catch(() => {});
  };

  return { rawStream, outputStream, getLevel, getDbfs, setGateOpen, cleanup };
}

/**
 * Dynamically discovers the Opus payload type via a=rtpmap and tunes SDP parameters:
 * - Voice-only (default): Opus mono + usedtx=1 + useinbandfec=1 (~40 kbps) for low CPU/bandwidth up to 10 peers.
 * - Media/Screen audio (stereoMedia=true): Opus stereo 128 kbps + useinbandfec=1.
 */
export function tuneOpusSdp(
  sdp: string,
  options: { stereoMedia?: boolean } = {}
): string {
  const { stereoMedia = false } = options;
  const rtpmapMatch = sdp.match(/a=rtpmap:(\d+)\s+opus\/48000(?:\/2)?/i);
  if (!rtpmapMatch) return sdp;
  const pt = rtpmapMatch[1];

  const desiredParams: Record<string, string> = stereoMedia
    ? {
        stereo: '1',
        'sprop-stereo': '1',
        useinbandfec: '1',
        maxaveragebitrate: '128000',
      }
    : {
        stereo: '0',
        'sprop-stereo': '0',
        usedtx: '1',
        useinbandfec: '1',
        maxaveragebitrate: '40000',
      };

  const fmtpRegex = new RegExp(`a=fmtp:${pt} ([^\\r\\n]+)`, 'g');
  if (!fmtpRegex.test(sdp)) {
    const paramStr = Object.entries(desiredParams)
      .map(([k, v]) => `${k}=${v}`)
      .join(';');
    return sdp.replace(
      new RegExp(`(a=rtpmap:${pt}\\s+opus\\/48000(?:\\/2)?\\r?\\n)`, 'i'),
      `$1a=fmtp:${pt} ${paramStr}\r\n`
    );
  }

  return sdp.replace(new RegExp(`a=fmtp:${pt} ([^\\r\\n]+)`, 'g'), (_match, existingParams: string) => {
    const map = new Map<string, string>();
    for (const part of existingParams.split(';')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf('=');
      if (eq > 0) {
        map.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
      } else {
        map.set(trimmed, '');
      }
    }
    if (stereoMedia) {
      map.delete('usedtx');
    }
    for (const [k, v] of Object.entries(desiredParams)) {
      map.set(k, v);
    }
    const merged = Array.from(map.entries())
      .map(([k, v]) => (v === '' ? k : `${k}=${v}`))
      .join(';');
    return `a=fmtp:${pt} ${merged}`;
  });
}

/**
 * Backward-compatible helper: tunes Opus SDP for stereo media or mono voice with DTX.
 */
export function preferStereoOpusSdp(sdp: string, stereoMedia = false): string {
  return tuneOpusSdp(sdp, { stereoMedia });
}
