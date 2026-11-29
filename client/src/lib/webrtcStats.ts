export interface VideoStreamStats {
  width: number;
  height: number;
  fps: number;
  bitrateKbps: number;
  packetsLost?: number;
  codec?: string;
}

export interface ConnectionStats {
  peerCount: number;
  rttMs: number | null;
  audioBitrateKbps: number;
  audioPacketsLost: number;
  videoInbound: VideoStreamStats | null;
  videoOutbound: VideoStreamStats | null;
}

export interface StatsPrevSample {
  bytes: number;
  timestamp: number;
}

export async function collectWebRTCStats(
  peers: Map<string, RTCPeerConnection>,
  prevSamples: Map<string, StatsPrevSample>
): Promise<ConnectionStats> {
  let rttSum = 0;
  let rttCount = 0;
  let audioBitrateKbps = 0;
  let audioPacketsLost = 0;
  let videoInbound: VideoStreamStats | null = null;
  let videoOutbound: VideoStreamStats | null = null;

  const calcKbps = (key: string, bytes: number, timestamp: number): number => {
    const prev = prevSamples.get(key);
    prevSamples.set(key, { bytes, timestamp });
    if (!prev || timestamp <= prev.timestamp || bytes < prev.bytes) return 0;
    const dtSec = (timestamp - prev.timestamp) / 1000;
    if (dtSec <= 0) return 0;
    return Math.round(((bytes - prev.bytes) * 8) / dtSec / 1000);
  };

  for (const [peerId, pc] of peers.entries()) {
    let report: RTCStatsReport;
    try {
      report = await pc.getStats();
    } catch {
      continue;
    }

    const codecs = new Map<string, string>();
    report.forEach((stat) => {
      if (stat.type === 'codec' && typeof stat.mimeType === 'string') {
        codecs.set(stat.id, stat.mimeType.replace(/^(video|audio)\//, '').toUpperCase());
      }
    });

    report.forEach((stat) => {
      if (
        stat.type === 'candidate-pair' &&
        (stat.state === 'succeeded' || stat.nominated) &&
        typeof stat.currentRoundTripTime === 'number'
      ) {
        rttSum += stat.currentRoundTripTime * 1000;
        rttCount += 1;
      }

      if (stat.type === 'inbound-rtp' && stat.kind === 'audio') {
        if (typeof stat.bytesReceived === 'number') {
          audioBitrateKbps += calcKbps(`${peerId}:in-audio:${stat.id}`, stat.bytesReceived, stat.timestamp);
        }
        if (typeof stat.packetsLost === 'number') {
          audioPacketsLost += stat.packetsLost;
        }
      }

      if (stat.type === 'outbound-rtp' && stat.kind === 'audio') {
        if (typeof stat.bytesSent === 'number') {
          audioBitrateKbps += calcKbps(`${peerId}:out-audio:${stat.id}`, stat.bytesSent, stat.timestamp);
        }
      }

      if (stat.type === 'inbound-rtp' && stat.kind === 'video') {
        const kbps =
          typeof stat.bytesReceived === 'number'
            ? calcKbps(`${peerId}:in-video:${stat.id}`, stat.bytesReceived, stat.timestamp)
            : 0;
        const width = stat.frameWidth || 0;
        const height = stat.frameHeight || 0;
        const fps = Math.round(stat.framesPerSecond || 0);
        if (width > 0 || kbps > 0) {
          videoInbound = {
            width,
            height,
            fps,
            bitrateKbps: kbps,
            packetsLost: typeof stat.packetsLost === 'number' ? stat.packetsLost : 0,
            codec: stat.codecId ? codecs.get(stat.codecId) : undefined,
          };
        }
      }

      if (stat.type === 'outbound-rtp' && stat.kind === 'video') {
        const kbps =
          typeof stat.bytesSent === 'number'
            ? calcKbps(`${peerId}:out-video:${stat.id}`, stat.bytesSent, stat.timestamp)
            : 0;
        const width = stat.frameWidth || 0;
        const height = stat.frameHeight || 0;
        const fps = Math.round(stat.framesPerSecond || 0);
        if (width > 0 || kbps > 0) {
          videoOutbound = {
            width,
            height,
            fps,
            bitrateKbps: kbps,
            codec: stat.codecId ? codecs.get(stat.codecId) : undefined,
          };
        }
      }
    });
  }

  return {
    peerCount: peers.size,
    rttMs: rttCount > 0 ? Math.round(rttSum / rttCount) : null,
    audioBitrateKbps,
    audioPacketsLost,
    videoInbound,
    videoOutbound,
  };
}
