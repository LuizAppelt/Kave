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
  packetsLost?: number;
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

  // Prune stale samples from peers that left
  const activePeerIds = new Set(peers.keys());
  for (const key of Array.from(prevSamples.keys())) {
    const peerPrefix = key.split(':')[0];
    if (!activePeerIds.has(peerPrefix)) {
      prevSamples.delete(key);
    }
  }

  const calcKbps = (key: string, bytes: number, timestamp: number): number => {
    const prev = prevSamples.get(key);
    prevSamples.set(key, { bytes, timestamp, packetsLost: prev?.packetsLost });
    if (!prev || timestamp <= prev.timestamp || bytes < prev.bytes) return 0;
    const dtSec = (timestamp - prev.timestamp) / 1000;
    if (dtSec <= 0) return 0;
    return Math.round(((bytes - prev.bytes) * 8) / dtSec / 1000);
  };

  const calcLossDelta = (key: string, cumulativeLost: number, timestamp: number): number => {
    const prev = prevSamples.get(key);
    prevSamples.set(key, {
      bytes: prev?.bytes ?? 0,
      timestamp,
      packetsLost: cumulativeLost,
    });
    if (!prev || prev.packetsLost === undefined) return 0;
    return Math.max(0, cumulativeLost - prev.packetsLost);
  };

  for (const [peerId, pc] of peers.entries()) {
    let report: RTCStatsReport;
    try {
      report = await pc.getStats();
    } catch {
      continue;
    }

    const codecs = new Map<string, string>();
    let selectedPairId: string | null = null;

    report.forEach((stat) => {
      if (stat.type === 'codec' && typeof stat.mimeType === 'string') {
        codecs.set(stat.id, stat.mimeType.replace(/^(video|audio)\//, '').toUpperCase());
      }
      if (stat.type === 'transport' && typeof stat.selectedCandidatePairId === 'string') {
        selectedPairId = stat.selectedCandidatePairId;
      }
    });

    report.forEach((stat) => {
      if (stat.type === 'candidate-pair' && typeof stat.currentRoundTripTime === 'number') {
        const isSelected = selectedPairId
          ? stat.id === selectedPairId
          : stat.nominated && stat.state === 'succeeded';
        if (isSelected) {
          rttSum += stat.currentRoundTripTime * 1000;
          rttCount += 1;
        }
      }

      if (stat.type === 'inbound-rtp' && stat.kind === 'audio') {
        if (typeof stat.bytesReceived === 'number') {
          audioBitrateKbps += calcKbps(
            `${peerId}:in-audio:${stat.id}`,
            stat.bytesReceived,
            stat.timestamp
          );
        }
        if (typeof stat.packetsLost === 'number') {
          audioPacketsLost += calcLossDelta(
            `${peerId}:loss-audio:${stat.id}`,
            stat.packetsLost,
            stat.timestamp
          );
        }
      }

      if (stat.type === 'outbound-rtp' && stat.kind === 'audio') {
        if (typeof stat.bytesSent === 'number') {
          audioBitrateKbps += calcKbps(
            `${peerId}:out-audio:${stat.id}`,
            stat.bytesSent,
            stat.timestamp
          );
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
          const lossDelta =
            typeof stat.packetsLost === 'number'
              ? calcLossDelta(`${peerId}:loss-video:${stat.id}`, stat.packetsLost, stat.timestamp)
              : 0;
          videoInbound = {
            width,
            height,
            fps,
            bitrateKbps: (videoInbound?.bitrateKbps || 0) + kbps,
            packetsLost: (videoInbound?.packetsLost || 0) + lossDelta,
            codec: stat.codecId ? codecs.get(stat.codecId) : videoInbound?.codec,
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
          // Aggregate total outbound upload across all P2P viewers
          videoOutbound = {
            width: Math.max(width, videoOutbound?.width || 0),
            height: Math.max(height, videoOutbound?.height || 0),
            fps: Math.max(fps, videoOutbound?.fps || 0),
            bitrateKbps: (videoOutbound?.bitrateKbps || 0) + kbps,
            codec: stat.codecId ? codecs.get(stat.codecId) : videoOutbound?.codec,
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
