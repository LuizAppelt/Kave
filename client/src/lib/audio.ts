import type { InputProfile } from '../types';

export interface MicSession {
  rawStream: MediaStream;
  outputStream: MediaStream;
  getLevel: () => number;
  setGateOpen: (open: boolean) => void;
  cleanup: () => void;
}

/**
 * Acquires microphone audio configured according to the selected InputProfile:
 * - 'voice-isolation': browser NS + AEC + AGC + lightweight 85Hz high-pass filter
 *   and gentle compressor to suppress keyboard/fan rumble with minimal CPU.
 * - 'normal': raw/natural audio with browser processing disabled for lowest latency.
 *
 * Includes a unity GainNode (default 1.0, transparent passthrough) used only when
 * the user activates Noise Gate or Push-to-Talk, avoiding pops/clicks via smooth ramping.
 */
export async function createMicSession(
  profile: InputProfile,
  deviceId?: string
): Promise<MicSession> {
  const isIsolated = profile === 'voice-isolation';

  const baseConstraints: MediaTrackConstraints = {
    echoCancellation: isIsolated,
    noiseSuppression: isIsolated,
    autoGainControl: isIsolated,
  };

  let rawStream: MediaStream;
  try {
    rawStream = await navigator.mediaDevices.getUserMedia({
      audio: deviceId
        ? { ...baseConstraints, deviceId: { ideal: deviceId } }
        : baseConstraints,
      video: false,
    });
  } catch {
    // Fallback to default system microphone if saved device was unplugged
    rawStream = await navigator.mediaDevices.getUserMedia({
      audio: baseConstraints,
      video: false,
    });
  }

  const audioCtx = new AudioContext({ latencyHint: 'interactive' });
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  const source = audioCtx.createMediaStreamSource(rawStream);
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.6;

  // Transparent unity gain node (1.0 when open, 0.0 when gated)
  const gateGain = audioCtx.createGain();
  gateGain.gain.value = 1;

  const destination = audioCtx.createMediaStreamDestination();

  if (isIsolated) {
    // Lightweight high-pass filter cuts low-frequency fan/desk rumble (< 85 Hz)
    const highpass = audioCtx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 85;

    // Gentle dynamics compressor evens out sudden loud peaks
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
  const dataArray = new Uint8Array(analyser.frequencyBinCount);

  const getLevel = () => {
    analyser.getByteFrequencyData(dataArray);
    let sum = 0;
    for (let i = 0; i < dataArray.length; i++) {
      sum += dataArray[i];
    }
    const avg = sum / dataArray.length;
    return Math.min(100, Math.round((avg / 90) * 100));
  };

  let lastGateOpen = true;
  const setGateOpen = (open: boolean) => {
    if (open === lastGateOpen) return;
    lastGateOpen = open;
    const now = audioCtx.currentTime;
    // Fast attack (8ms) so speech starts cleanly; smooth release (55ms) to avoid abrupt cuts
    gateGain.gain.setTargetAtTime(open ? 1 : 0, now, open ? 0.008 : 0.055);
  };

  const cleanup = () => {
    rawStream.getTracks().forEach((t) => t.stop());
    outputStream.getTracks().forEach((t) => t.stop());
    audioCtx.close().catch(() => {});
  };

  return { rawStream, outputStream, getLevel, setGateOpen, cleanup };
}

/**
 * Enhances WebRTC SDP for Opus dynamically (detects Opus PT from a=rtpmap).
 */
export function preferStereoOpusSdp(sdp: string): string {
  const match = sdp.match(/a=rtpmap:(\d+)\s+opus\/48000\/2/i);
  const pt = match ? match[1] : '111';
  const fmtpRe = new RegExp(`a=fmtp:${pt} ((?!.*stereo=1).*)`, 'g');
  return sdp.replace(
    fmtpRe,
    `a=fmtp:${pt} $1;stereo=1;sprop-stereo=1;maxaveragebitrate=128000`
  );
}
