import {
  Room,
  RoomEvent,
  Track,
  type LocalTrackPublication,
  type RemoteTrack,
  type RemoteParticipant,
} from 'livekit-client';
import { SERVER_URL } from './social';
import { getStoredSessionToken } from './auth';

export interface SfuConfig {
  enabled: boolean;
  threshold: number;
  url: string | null;
}

export interface LiveKitShareSession {
  room: Room;
  publishStream: (stream: MediaStream, maxBitrateBps: number, maxFps: number) => Promise<void>;
  unpublishStream: () => Promise<void>;
  disconnect: () => void;
}

async function fetchLiveKitToken(roomId: string, userName: string): Promise<{
  url: string;
  token: string;
} | null> {
  const token = getStoredSessionToken();
  const res = await fetch(`${SERVER_URL}/rtc/livekit-token`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ roomId, userName }),
  });

  if (!res.ok) return null;
  const data = await res.json().catch(() => ({}));
  if (!data?.ok || !data?.url || !data?.token) return null;
  return { url: String(data.url), token: String(data.token) };
}

/**
 * Connects an optional LiveKit SFU session for screen/video streaming in larger calls (6-10 users).
 * The streamer encodes and uploads only ONCE to the SFU instead of N-1 times in P2P mesh.
 */
export async function connectLiveKitShareSession(opts: {
  roomId: string;
  userName: string;
  onRemoteVideoStream: (peerIdentity: string, stream: MediaStream) => void;
  onRemoteVideoEnded: (peerIdentity: string) => void;
}): Promise<LiveKitShareSession | null> {
  const creds = await fetchLiveKitToken(opts.roomId, opts.userName);
  if (!creds) return null;

  const room = new Room({
    adaptiveStream: true,
    dynacast: true,
  });

  const published: LocalTrackPublication[] = [];

  room.on(
    RoomEvent.TrackSubscribed,
    (track: RemoteTrack, _pub, participant: RemoteParticipant) => {
      if (track.kind === Track.Kind.Video && track.mediaStreamTrack) {
        const stream = new MediaStream([track.mediaStreamTrack]);
        // Attach any sibling audio track from the same remote publisher
        for (const audioPub of participant.audioTrackPublications.values()) {
          if (audioPub.track?.mediaStreamTrack) {
            stream.addTrack(audioPub.track.mediaStreamTrack);
          }
        }
        opts.onRemoteVideoStream(`sfu:${participant.identity}`, stream);
      }
    }
  );

  room.on(
    RoomEvent.TrackUnsubscribed,
    (track: RemoteTrack, _pub, participant: RemoteParticipant) => {
      if (track.kind === Track.Kind.Video) {
        opts.onRemoteVideoEnded(`sfu:${participant.identity}`);
      }
    }
  );

  await room.connect(creds.url, creds.token);

  const publishStream = async (stream: MediaStream, maxBitrateBps: number, maxFps: number) => {
    await unpublishStream();
    for (const track of stream.getTracks()) {
      const pub = await room.localParticipant.publishTrack(track, {
        source:
          track.kind === 'video' ? Track.Source.ScreenShare : Track.Source.ScreenShareAudio,
        videoEncoding:
          track.kind === 'video'
            ? {
                maxBitrate: maxBitrateBps,
                maxFramerate: maxFps,
              }
            : undefined,
        audioPreset:
          track.kind === 'audio'
            ? {
                maxBitrate: 128_000,
              }
            : undefined,
      });
      published.push(pub);
    }
  };

  const unpublishStream = async () => {
    while (published.length > 0) {
      const pub = published.pop();
      if (pub?.track) {
        try {
          await room.localParticipant.unpublishTrack(pub.track, false);
        } catch {
          // ignore
        }
      }
    }
  };

  const disconnect = () => {
    unpublishStream().catch(() => {});
    room.disconnect().catch(() => {});
  };

  return { room, publishStream, unpublishStream, disconnect };
}
