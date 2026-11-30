import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  Activity,
  Check,
  Copy,
  Film,
  Headphones,
  HeadphoneOff,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  PhoneOff,
  Radio,
  Send,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Subtitles,
  Users,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import { KaveWordmark } from './KaveLogo';
import {
  buildRoomCodeWithSuffix,
  getOrCreateUserSuffix,
  sanitizeRoomPrefix,
  stripUserSuffix,
} from '../lib/social';
import type { ChatMessage, InputProfile, Participant, StreamSettings } from '../types';
import { createMicSession, preferStereoOpusSdp, type MicSession } from '../lib/audio';
import { srtToVttBlobUrl } from '../lib/srt';
import { getAvatarStyle, sfx } from '../lib/sfx';
import { bindTauriCallControls, isTauriEnv } from '../lib/tauri';
import {
  collectWebRTCStats,
  type ConnectionStats,
  type StatsPrevSample,
} from '../lib/webrtcStats';

const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

interface RoomViewProps {
  roomId: string;
  initialRoomName?: string;
  initialPassword?: string;
  onRoomMetaUpdated?: (oldId: string, newId: string, newName: string) => void;
  userName: string;
  inputProfile: InputProfile;
  onChangeInputProfile: (profile: InputProfile) => void;
  selectedMicId: string;
  selectedOutputId: string;
  fpsMode: boolean;
  onToggleFpsMode: () => void;
  sfxEnabled: boolean;
  onLeave: () => void;
}

interface RemoteAudioProps {
  stream: MediaStream;
  volume: number;
  deafened: boolean;
  outputDeviceId: string;
}

let sharedRemoteAudioCtx: AudioContext | null = null;

function getSharedRemoteAudioContext(): AudioContext {
  if (!sharedRemoteAudioCtx || sharedRemoteAudioCtx.state === 'closed') {
    sharedRemoteAudioCtx = new AudioContext({ latencyHint: 'interactive' });
  }
  return sharedRemoteAudioCtx;
}

function RemoteAudio({ stream, volume, deafened, outputDeviceId }: RemoteAudioProps) {
  const outputRef = useRef<HTMLAudioElement | null>(null);
  const sinkKeepAliveRef = useRef<HTMLAudioElement | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const useDirectFallbackRef = useRef(false);

  // Route remote audio through a single shared Web Audio Context + per-peer GainNode (0%–200%)
  // while keeping setSinkId() working on the final <audio> element.
  useEffect(() => {
    let source: MediaStreamAudioSourceNode | null = null;
    let gain: GainNode | null = null;
    let dest: MediaStreamAudioDestinationNode | null = null;
    try {
      const ctx = getSharedRemoteAudioContext();
      source = ctx.createMediaStreamSource(stream);
      gain = ctx.createGain();
      gain.gain.value = deafened ? 0 : Math.min(2, Math.max(0, volume / 100));
      dest = ctx.createMediaStreamDestination();
      source.connect(gain);
      gain.connect(dest);

      gainNodeRef.current = gain;
      useDirectFallbackRef.current = false;

      // Chromium/WebView2 requires an <audio> attached to the raw WebRTC stream to pull frames
      if (sinkKeepAliveRef.current) {
        sinkKeepAliveRef.current.srcObject = stream;
        sinkKeepAliveRef.current.muted = true;
      }
      if (outputRef.current) {
        outputRef.current.srcObject = dest.stream;
        outputRef.current.volume = 1;
        outputRef.current.muted = deafened;
      }
    } catch {
      useDirectFallbackRef.current = true;
      if (outputRef.current) {
        outputRef.current.srcObject = stream;
      }
    }

    return () => {
      gainNodeRef.current = null;
      try {
        source?.disconnect();
        gain?.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    };
  }, [stream]);

  useEffect(() => {
    const normalized = Math.min(2, Math.max(0, volume / 100));
    if (!useDirectFallbackRef.current && gainNodeRef.current && sharedRemoteAudioCtx) {
      if (sharedRemoteAudioCtx.state === 'suspended') {
        sharedRemoteAudioCtx.resume().catch(() => {});
      }
      gainNodeRef.current.gain.setTargetAtTime(
        deafened ? 0 : normalized,
        sharedRemoteAudioCtx.currentTime,
        0.015
      );
      if (outputRef.current) {
        outputRef.current.muted = deafened;
      }
    } else if (outputRef.current) {
      outputRef.current.volume = deafened ? 0 : Math.min(1, normalized);
      outputRef.current.muted = deafened;
    }
  }, [volume, deafened]);

  useEffect(() => {
    const el = outputRef.current as
      | (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> })
      | null;
    if (el && el.setSinkId && outputDeviceId) {
      el.setSinkId(outputDeviceId).catch(() => {});
    }
  }, [outputDeviceId]);

  return (
    <>
      <audio ref={sinkKeepAliveRef} autoPlay playsInline muted className="hidden" />
      <audio ref={outputRef} autoPlay playsInline />
    </>
  );
}

function formatBitrate(kbps: number) {
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(1)} Mbps`;
  return `${kbps} kbps`;
}

function volStorageKey(name: string) {
  return name.trim().toLowerCase();
}

/** Renders chat text with clickable http(s) links */
function renderMessageText(text: string) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return parts.map((part, idx) =>
    /^https?:\/\//.test(part) ? (
      <a
        key={idx}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        className="text-indigo-400 underline underline-offset-2 hover:text-indigo-300 break-all"
      >
        {part}
      </a>
    ) : (
      <span key={idx}>{part}</span>
    )
  );
}

function formatTime(ts: number) {
  const d = new Date(ts);
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export function RoomView({
  roomId,
  initialRoomName,
  initialPassword,
  onRoomMetaUpdated,
  userName,
  inputProfile,
  onChangeInputProfile,
  selectedMicId,
  selectedOutputId,
  fpsMode,
  onToggleFpsMode,
  sfxEnabled,
  onLeave,
}: RoomViewProps) {
  const [connected, setConnected] = useState(false);
  const [selfId, setSelfId] = useState<string>('');
  const [currentRoomId, setCurrentRoomId] = useState<string>(roomId);
  const [roomName, setRoomName] = useState<string>(initialRoomName || `Sala #${roomId}`);
  const [hasPassword, setHasPassword] = useState<boolean>(Boolean(initialPassword));
  const [hostId, setHostId] = useState<string>('');
  const [authPrompt, setAuthPrompt] = useState<{
    roomId: string;
    roomName?: string;
    wrongPassword?: boolean;
  } | null>(null);
  const [authPasswordInput, setAuthPasswordInput] = useState('');
  const [showEditRoomModal, setShowEditRoomModal] = useState(false);
  const [editName, setEditName] = useState('');
  const [editCode, setEditCode] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editRemovePassword, setEditRemovePassword] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  const [participants, setParticipants] = useState<Participant[]>([]);
  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [selfSpeaking, setSelfSpeaking] = useState(false);
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  // Basic collapsible chat state
  const [chatOpen, setChatOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);

  // Per-participant local volume (0..200), persisted by participant name
  const [volumes, setVolumes] = useState<Record<string, number>>(() => {
    try {
      const saved = localStorage.getItem('kave_volumes');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [openVolumeFor, setOpenVolumeFor] = useState<string | null>(null);

  // Noise Gate (0 = disabled, 1..40 = threshold) & Push-to-Talk
  const [noiseGate, setNoiseGate] = useState<number>(() => {
    const raw = Number(localStorage.getItem('kave_noise_gate') || '0');
    return Number.isFinite(raw) ? Math.min(40, Math.max(0, raw)) : 0;
  });
  const [pttEnabled, setPttEnabled] = useState<boolean>(
    () => localStorage.getItem('kave_ptt_enabled') === '1'
  );
  const [pttKey, setPttKey] = useState<string>(
    () => localStorage.getItem('kave_ptt_key') || 'v'
  );
  const [capturingPttKey, setCapturingPttKey] = useState(false);
  const [pttPressed, setPttPressed] = useState(false);
  const [showAudioMenu, setShowAudioMenu] = useState(false);
  const [micLevel, setMicLevel] = useState(0);

  // Connection & WebRTC Stats monitor
  const [showStats, setShowStats] = useState(false);
  const [connStats, setConnStats] = useState<ConnectionStats | null>(null);

  // Remote media streams
  const [remoteAudioStreams, setRemoteAudioStreams] = useState<Record<string, MediaStream>>({});
  const [remoteVideoStream, setRemoteVideoStream] = useState<{
    peerId: string;
    stream: MediaStream;
  } | null>(null);

  // Local sharing state (Screen Share or Local Video .mkv/.mp4)
  const [sharingMode, setSharingMode] = useState<null | 'screen' | 'video'>(null);
  const [streamSettings, setStreamSettings] = useState<StreamSettings>({
    resolution: '1080p',
    fps: 30,
  });
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [localVideoUrl, setLocalVideoUrl] = useState<string | null>(null);
  const [localVideoName, setLocalVideoName] = useState<string>('');
  const [subtitleUrl, setSubtitleUrl] = useState<string | null>(null);

  // Refs
  const socketRef = useRef<Socket | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const micSessionRef = useRef<MicSession | null>(null);
  const shareStreamRef = useRef<MediaStream | null>(null);
  const localScreenVideoRef = useRef<HTMLVideoElement | null>(null);
  const localFileVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const subInputRef = useRef<HTMLInputElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const chatOpenRef = useRef(chatOpen);
  const sfxEnabledRef = useRef(sfxEnabled);
  const noiseGateRef = useRef(noiseGate);
  const pttEnabledRef = useRef(pttEnabled);
  const pttPressedRef = useRef(pttPressed);
  const pttReleaseUntilRef = useRef(0);
  const gateHoldUntilRef = useRef(0);
  const showAudioMenuRef = useRef(showAudioMenu);
  const statsPrevRef = useRef<Map<string, StatsPrevSample>>(new Map());
  const toggleMuteRef = useRef<() => void>(() => {});
  const toggleDeafenRef = useRef<() => void>(() => {});
  const currentRoomIdRef = useRef<string>(roomId);
  const initialRoomNameRef = useRef<string | undefined>(initialRoomName);
  const passwordRef = useRef<string | undefined>(initialPassword);
  const onRoomMetaUpdatedRef = useRef(onRoomMetaUpdated);

  useEffect(() => {
    onRoomMetaUpdatedRef.current = onRoomMetaUpdated;
  }, [onRoomMetaUpdated]);

  useEffect(() => {
    localStorage.setItem('kave_volumes', JSON.stringify(volumes));
  }, [volumes]);

  useEffect(() => {
    noiseGateRef.current = noiseGate;
    localStorage.setItem('kave_noise_gate', String(noiseGate));
  }, [noiseGate]);

  useEffect(() => {
    pttEnabledRef.current = pttEnabled;
    localStorage.setItem('kave_ptt_enabled', pttEnabled ? '1' : '0');
    if (!pttEnabled) {
      setPttPressed(false);
      pttPressedRef.current = false;
    }
  }, [pttEnabled]);

  useEffect(() => {
    localStorage.setItem('kave_ptt_key', pttKey);
  }, [pttKey]);

  useEffect(() => {
    showAudioMenuRef.current = showAudioMenu;
  }, [showAudioMenu]);

  useEffect(() => {
    chatOpenRef.current = chatOpen;
    if (chatOpen) setUnreadCount(0);
  }, [chatOpen]);

  useEffect(() => {
    sfxEnabledRef.current = sfxEnabled;
  }, [sfxEnabled]);

  useEffect(() => {
    if (chatOpen) {
      chatEndRef.current?.scrollIntoView({ behavior: fpsMode ? 'auto' : 'smooth' });
    }
  }, [messages, chatOpen, fpsMode]);

  const tuneVideoSender = async (pc: RTCPeerConnection, fps: 30 | 60) => {
    const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
    if (!sender || !sender.track) return;
    try {
      if ('contentHint' in sender.track) {
        sender.track.contentHint = 'motion';
      }
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = fps === 60 ? 6_000_000 : 4_000_000;
      params.encodings[0].maxFramerate = fps;
      await sender.setParameters(params);
    } catch {
      // Ignore if restricted
    }
  };

  const createPeer = useCallback((peerId: string, initiator: boolean) => {
    const existing = peersRef.current.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    peersRef.current.set(peerId, pc);

    const micTrack = micSessionRef.current?.outputStream.getAudioTracks()[0];
    if (micTrack) {
      pc.addTrack(micTrack, micSessionRef.current!.outputStream);
    }

    if (shareStreamRef.current) {
      shareStreamRef.current.getTracks().forEach((track) => {
        pc.addTrack(track, shareStreamRef.current!);
      });
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        socketRef.current?.emit('webrtc-ice-candidate', {
          to: peerId,
          candidate: event.candidate,
        });
      }
    };

    pc.ontrack = (event) => {
      const [stream] = event.streams;
      if (!stream) return;

      if (event.track.kind === 'video') {
        setRemoteVideoStream({ peerId, stream });
        event.track.onended = () => {
          setRemoteVideoStream((curr) => (curr?.peerId === peerId ? null : curr));
        };
      } else if (event.track.kind === 'audio') {
        setRemoteAudioStreams((prev) => ({ ...prev, [peerId]: stream }));
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        peersRef.current.delete(peerId);
      }
    };

    if (initiator) {
      pc.createOffer()
        .then(async (offer) => {
          if (offer.sdp) offer.sdp = preferStereoOpusSdp(offer.sdp);
          await pc.setLocalDescription(offer);
          socketRef.current?.emit('webrtc-offer', { to: peerId, offer });
        })
        .catch(() => {});
    }

    return pc;
  }, []);

  const renegotiateAll = useCallback(async () => {
    for (const [peerId, pc] of peersRef.current.entries()) {
      try {
        await tuneVideoSender(pc, streamSettings.fps);
        const offer = await pc.createOffer();
        if (offer.sdp) offer.sdp = preferStereoOpusSdp(offer.sdp);
        await pc.setLocalDescription(offer);
        socketRef.current?.emit('webrtc-offer', { to: peerId, offer });
      } catch {
        // Ignore renegotiation race
      }
    }
  }, [streamSettings.fps]);

  // Connect Mic + Socket
  useEffect(() => {
    let active = true;
    let speakInterval: number | null = null;
    let pingInterval: number | null = null;

    const init = async () => {
      try {
        const session = await createMicSession(inputProfile, selectedMicId || undefined);
        if (!active) {
          session.cleanup();
          return;
        }
        micSessionRef.current = session;

        let lastSpeaking = false;
        speakInterval = window.setInterval(() => {
          if (!micSessionRef.current) return;
          const track = micSessionRef.current.outputStream.getAudioTracks()[0];
          const level = micSessionRef.current.getLevel();
          if (showAudioMenuRef.current) {
            setMicLevel(level);
          }

          const now = Date.now();
          let gateOpen = true;

          if (pttEnabledRef.current) {
            if (pttPressedRef.current) {
              pttReleaseUntilRef.current = now + 180;
            }
            gateOpen = pttPressedRef.current || now < pttReleaseUntilRef.current;
          } else if (noiseGateRef.current > 0) {
            if (level >= noiseGateRef.current) {
              gateHoldUntilRef.current = now + 280;
            }
            gateOpen = level >= noiseGateRef.current || now < gateHoldUntilRef.current;
          }

          micSessionRef.current.setGateOpen(gateOpen);

          const isSpeaking =
            Boolean(track?.enabled) && gateOpen && level > Math.max(12, noiseGateRef.current);
          if (isSpeaking !== lastSpeaking) {
            lastSpeaking = isSpeaking;
            setSelfSpeaking(isSpeaking);
            socketRef.current?.emit('update-status', { speaking: isSpeaking });
          }
        }, 60);
      } catch {
        // Listen-only fallback
      }

      if (!active) return;

      const socket = io(SERVER_URL, { transports: ['websocket'] });
      socketRef.current = socket;

      socket.on('connect', () => {
        setConnected(true);
        socket.emit('join-room', {
          roomId: currentRoomIdRef.current,
          userName,
          roomName: initialRoomNameRef.current,
          password: passwordRef.current,
          muted: false,
          deafened: false,
        });
      });

      socket.on('disconnect', () => setConnected(false));

      socket.on(
        'room-auth-required',
        (data: { roomId: string; roomName?: string; wrongPassword?: boolean }) => {
          setAuthPrompt({
            roomId: data.roomId || currentRoomIdRef.current,
            roomName: data.roomName,
            wrongPassword: Boolean(data.wrongPassword),
          });
        }
      );

      socket.on(
        'room-joined',
        (data: {
          roomId: string;
          roomName?: string;
          hasPassword?: boolean;
          hostId?: string;
          selfId: string;
          participants: Participant[];
          messages?: ChatMessage[];
        }) => {
          setAuthPrompt(null);
          setAuthPasswordInput('');
          setSelfId(data.selfId);
          currentRoomIdRef.current = data.roomId;
          setCurrentRoomId(data.roomId);
          if (data.roomName) setRoomName(data.roomName);
          if (typeof data.hasPassword === 'boolean') setHasPassword(data.hasPassword);
          if (data.hostId) setHostId(data.hostId);
          setParticipants(data.participants);
          if (data.messages) setMessages(data.messages);
          if (sfxEnabledRef.current) sfx.join();
          data.participants.forEach((p) => createPeer(p.id, true));
        }
      );

      socket.on(
        'room-updated',
        (data: {
          oldRoomId?: string;
          roomId: string;
          roomName: string;
          hasPassword?: boolean;
          hostId?: string;
        }) => {
          const prevId = data.oldRoomId || currentRoomIdRef.current;
          currentRoomIdRef.current = data.roomId;
          setCurrentRoomId(data.roomId);
          setRoomName(data.roomName);
          if (typeof data.hasPassword === 'boolean') setHasPassword(data.hasPassword);
          if (data.hostId) setHostId(data.hostId);
          setEditSaving(false);
          setEditError(null);
          setShowEditRoomModal(false);
          onRoomMetaUpdatedRef.current?.(prevId, data.roomId, data.roomName);
        }
      );

      socket.on('room-error', (data: { error?: string; message?: string }) => {
        setEditSaving(false);
        setEditError(data?.error || data?.message || 'Não foi possível atualizar a sala.');
      });

      socket.on('user-joined', (participant: Participant) => {
        setParticipants((prev) =>
          prev.some((p) => p.id === participant.id) ? prev : [...prev, participant]
        );
        if (sfxEnabledRef.current) sfx.join();
      });

      socket.on('user-left', ({ id }: { id: string }) => {
        setParticipants((prev) => prev.filter((p) => p.id !== id));
        if (sfxEnabledRef.current) sfx.leave();
        const pc = peersRef.current.get(id);
        if (pc) {
          pc.close();
          peersRef.current.delete(id);
        }
        setRemoteAudioStreams((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setRemoteVideoStream((curr) => (curr?.peerId === id ? null : curr));
      });

      socket.on('user-status-updated', (updated: Participant) => {
        setParticipants((prev) =>
          prev.map((p) => (p.id === updated.id ? { ...p, ...updated } : p))
        );
        if (!updated.sharing) {
          setRemoteVideoStream((curr) => (curr?.peerId === updated.id ? null : curr));
        }
      });

      socket.on('chat-message', (msg: ChatMessage) => {
        setMessages((prev) => [...prev, msg]);
        if (!chatOpenRef.current && msg.senderId !== socket.id) {
          setUnreadCount((c) => c + 1);
          if (sfxEnabledRef.current) sfx.message();
        }
      });

      socket.on('webrtc-offer', async ({ from, offer }) => {
        const pc = createPeer(from, false);
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(offer));
          const answer = await pc.createAnswer();
          if (answer.sdp) answer.sdp = preferStereoOpusSdp(answer.sdp);
          await pc.setLocalDescription(answer);
          socket.emit('webrtc-answer', { to: from, answer });
        } catch {
          // Ignore glare
        }
      });

      socket.on('webrtc-answer', async ({ from, answer }) => {
        const pc = peersRef.current.get(from);
        if (!pc) return;
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(answer));
        } catch {
          // Ignore invalid state
        }
      });

      socket.on('webrtc-ice-candidate', async ({ from, candidate }) => {
        const pc = peersRef.current.get(from);
        if (!pc || !candidate) return;
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch {
          // Ignore early candidate
        }
      });

      pingInterval = window.setInterval(() => {
        const start = Date.now();
        socket.emit('ping-check', start, () => {
          setPingMs(Date.now() - start);
        });
      }, 4000);
    };

    init();

    return () => {
      active = false;
      if (speakInterval) clearInterval(speakInterval);
      if (pingInterval) clearInterval(pingInterval);
      socketRef.current?.emit('leave-room');
      socketRef.current?.disconnect();
      peersRef.current.forEach((pc) => pc.close());
      peersRef.current.clear();
      micSessionRef.current?.cleanup();
      shareStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [userName, selectedMicId, createPeer]);

  const handleSwitchInputProfile = async (nextProfile: InputProfile) => {
    if (nextProfile === inputProfile) return;
    onChangeInputProfile(nextProfile);

    try {
      const nextSession = await createMicSession(nextProfile, selectedMicId || undefined);
      const nextTrack = nextSession.outputStream.getAudioTracks()[0];
      if (nextTrack) {
        nextTrack.enabled = !muted && !deafened;
      }

      const oldTrack = micSessionRef.current?.outputStream.getAudioTracks()[0];

      for (const pc of peersRef.current.values()) {
        const sender = pc
          .getSenders()
          .find((s) => s.track && oldTrack && s.track.id === oldTrack.id);
        if (sender && nextTrack) {
          await sender.replaceTrack(nextTrack);
        }
      }

      micSessionRef.current?.cleanup();
      micSessionRef.current = nextSession;
    } catch {
      // Keep previous session if device fails
    }
  };

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const nextMuted = !prev;
      const track = micSessionRef.current?.outputStream.getAudioTracks()[0];
      if (track) track.enabled = !nextMuted && !deafened;
      socketRef.current?.emit('update-status', { muted: nextMuted });
      if (sfxEnabledRef.current) {
        if (nextMuted) sfx.mute();
        else sfx.unmute();
      }
      return nextMuted;
    });
  }, [deafened]);

  const toggleDeafen = useCallback(() => {
    setDeafened((prev) => {
      const nextDeafened = !prev;
      const track = micSessionRef.current?.outputStream.getAudioTracks()[0];
      if (track) track.enabled = !muted && !nextDeafened;
      socketRef.current?.emit('update-status', { deafened: nextDeafened });
      if (sfxEnabledRef.current) {
        if (nextDeafened) sfx.mute();
        else sfx.unmute();
      }
      return nextDeafened;
    });
  }, [muted]);

  useEffect(() => {
    toggleMuteRef.current = toggleMute;
  }, [toggleMute]);

  useEffect(() => {
    toggleDeafenRef.current = toggleDeafen;
  }, [toggleDeafen]);

  // Bind Tauri System Tray actions & Global Shortcuts (Ctrl+Shift+M / Ctrl+Shift+D)
  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | null = null;

    bindTauriCallControls({
      onToggleMute: () => toggleMuteRef.current(),
      onToggleDeafen: () => toggleDeafenRef.current(),
    }).then((fn) => {
      if (disposed) fn();
      else cleanup = fn;
    });

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);

  // Poll WebRTC getStats() only when stats popover is open or video is active
  useEffect(() => {
    const shouldPoll = showStats || sharingMode !== null || remoteVideoStream !== null;
    if (!shouldPoll) return;

    let cancelled = false;
    const sample = async () => {
      const next = await collectWebRTCStats(peersRef.current, statsPrevRef.current);
      if (!cancelled) setConnStats(next);
    };

    sample();
    const id = window.setInterval(sample, 2000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [showStats, sharingMode, remoteVideoStream]);

  // Keyboard shortcuts: M (mute), D (deafen), C (chat), + Push-to-Talk key
  useEffect(() => {
    const isTypingTarget = (target: HTMLElement | null) =>
      Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.isContentEditable)
      );

    const onKeyDown = (e: KeyboardEvent) => {
      if (capturingPttKey) {
        e.preventDefault();
        if (e.key !== 'Escape') {
          setPttKey(e.key.toLowerCase());
        }
        setCapturingPttKey(false);
        return;
      }

      if (isTypingTarget(e.target as HTMLElement | null)) return;

      const key = e.key.toLowerCase();
      if (pttEnabled && key === pttKey && !e.repeat) {
        e.preventDefault();
        pttPressedRef.current = true;
        setPttPressed(true);
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (key === 'm') {
        e.preventDefault();
        toggleMute();
      } else if (key === 'd') {
        e.preventDefault();
        toggleDeafen();
      } else if (key === 'c') {
        e.preventDefault();
        setChatOpen((v) => !v);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (!pttEnabled) return;
      if (e.key.toLowerCase() === pttKey) {
        pttPressedRef.current = false;
        setPttPressed(false);
      }
    };

    const onBlur = () => {
      if (pttPressedRef.current) {
        pttPressedRef.current = false;
        setPttPressed(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [toggleMute, toggleDeafen, pttEnabled, pttKey, capturingPttKey]);

  const stopSharing = useCallback(async () => {
    if (shareStreamRef.current) {
      const shareTrackIds = new Set(shareStreamRef.current.getTracks().map((t) => t.id));
      for (const pc of peersRef.current.values()) {
        pc.getSenders().forEach((sender) => {
          if (sender.track && shareTrackIds.has(sender.track.id)) {
            pc.removeTrack(sender);
          }
        });
      }
      shareStreamRef.current.getTracks().forEach((t) => t.stop());
      shareStreamRef.current = null;
    }

    if (localVideoUrl) {
      URL.revokeObjectURL(localVideoUrl);
      setLocalVideoUrl(null);
      setLocalVideoName('');
    }
    if (subtitleUrl) {
      URL.revokeObjectURL(subtitleUrl);
      setSubtitleUrl(null);
    }

    setSharingMode(null);
    socketRef.current?.emit('update-status', { sharing: null });
    await renegotiateAll();
  }, [localVideoUrl, subtitleUrl, renegotiateAll]);

  const broadcastShareStream = async (stream: MediaStream, mode: 'screen' | 'video') => {
    shareStreamRef.current = stream;
    for (const pc of peersRef.current.values()) {
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    }
    setSharingMode(mode);
    socketRef.current?.emit('update-status', { sharing: mode });
    await renegotiateAll();
  };

  const startScreenShare = async () => {
    setShowQualityMenu(false);
    if (sharingMode) await stopSharing();

    const height = streamSettings.resolution === '1080p' ? 1080 : 720;
    const width = streamSettings.resolution === '1080p' ? 1920 : 1280;

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: width },
          height: { ideal: height },
          frameRate: { ideal: streamSettings.fps, max: streamSettings.fps },
        },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        } as MediaTrackConstraints,
      });

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          stopSharing();
        };
      }

      await broadcastShareStream(stream, 'screen');
    } catch {
      // User cancelled picker
    }
  };

  useEffect(() => {
    if (sharingMode === 'screen' && localScreenVideoRef.current && shareStreamRef.current) {
      localScreenVideoRef.current.srcObject = shareStreamRef.current;
    }
  }, [sharingMode]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteVideoStream) {
      remoteVideoRef.current.srcObject = remoteVideoStream.stream;
    }
  }, [remoteVideoStream]);

  const handleLocalFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (sharingMode) await stopSharing();

    const url = URL.createObjectURL(file);
    setLocalVideoUrl(url);
    setLocalVideoName(file.name);
    setSharingMode('video');
  };

  const handleLocalVideoLoaded = async () => {
    const videoEl = localFileVideoRef.current as
      | (HTMLVideoElement & { captureStream?: () => MediaStream })
      | null;
    if (!videoEl || !videoEl.captureStream || shareStreamRef.current) return;

    try {
      const stream = videoEl.captureStream();
      await broadcastShareStream(stream, 'video');
    } catch {
      // Fallback to local playback
    }
  };

  const handleSubtitleSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    if (subtitleUrl) URL.revokeObjectURL(subtitleUrl);
    const isVtt = file.name.toLowerCase().endsWith('.vtt');
    setSubtitleUrl(srtToVttBlobUrl(text, isVtt));
  };

  const handleSendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    socketRef.current?.emit('chat-message', { text });
    setChatInput('');
  };

  const handleCopyCode = () => {
    navigator.clipboard?.writeText(currentRoomId);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleAuthSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!authPrompt) return;
    const pwd = authPasswordInput.trim();
    passwordRef.current = pwd;
    socketRef.current?.emit('join-room', {
      roomId: authPrompt.roomId,
      userName,
      roomName: initialRoomNameRef.current,
      password: pwd,
      muted,
      deafened,
    });
  };

  const [userSuffix] = useState<string>(() => getOrCreateUserSuffix());

  const openEditRoomModal = () => {
    setEditName(roomName);
    setEditCode(stripUserSuffix(currentRoomId, userSuffix));
    setEditPassword('');
    setEditRemovePassword(false);
    setEditError(null);
    setEditSaving(false);
    setShowEditRoomModal(true);
  };

  const handleSaveRoomEdit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = buildRoomCodeWithSuffix(editCode, userSuffix);
    if (!cleanCode) {
      setEditError('Informe um código válido para a sala.');
      return;
    }
    const cleanName = editName.trim() || `Sala #${cleanCode}`;
    const socket = socketRef.current;
    if (!socket || !socket.connected) {
      setEditError('Sem conexão com o servidor.');
      return;
    }

    setEditSaving(true);
    setEditError(null);

    const payload: {
      name: string;
      code: string;
      password?: string;
    } = {
      name: cleanName,
      code: cleanCode,
    };

    if (editRemovePassword) {
      payload.password = '';
    } else if (editPassword.trim()) {
      payload.password = editPassword.trim();
    }

    socket.emit('room:update', payload, (res?: { ok?: boolean; error?: string }) => {
      setEditSaving(false);
      if (res && res.ok === false) {
        setEditError(res.error || 'Não foi possível atualizar a sala.');
      } else if (res && res.ok === true) {
        setShowEditRoomModal(false);
      }
    });
  };

  const handleLeaveCall = () => {
    if (sfxEnabledRef.current) sfx.leave();
    onLeave();
  };

  const hasActiveStage = sharingMode !== null || remoteVideoStream !== null;
  const pingColor =
    pingMs === null
      ? 'bg-zinc-500'
      : pingMs < 60
      ? 'bg-emerald-500'
      : pingMs < 130
      ? 'bg-amber-400'
      : 'bg-rose-500';

  const totalCount = participants.length + 1;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-black text-zinc-100 select-none">
      {/* Hidden File Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mkv,.mp4,.webm"
        onChange={handleLocalFileSelected}
        className="hidden"
      />
      <input
        ref={subInputRef}
        type="file"
        accept=".srt,.vtt"
        onChange={handleSubtitleSelected}
        className="hidden"
      />

      {/* Remote Audio Players */}
      {Object.entries(remoteAudioStreams).map(([peerId, stream]) => {
        const peer = participants.find((p) => p.id === peerId);
        const volKey = peer ? volStorageKey(peer.name) : peerId;
        const vol = volumes[volKey] ?? volumes[peerId] ?? 100;
        return (
          <RemoteAudio
            key={peerId}
            stream={stream}
            volume={vol}
            deafened={deafened}
            outputDeviceId={selectedOutputId}
          />
        );
      })}

      {/* Slim OLED Top Header */}
      <header className="relative flex h-13 shrink-0 items-center justify-between border-b border-[var(--kave-border-subtle)] bg-[var(--kave-sidebar)] px-4">
        <div className="flex items-center gap-3">
          <KaveWordmark size="sm" />

          <div className="h-4 w-px bg-white/[0.08]" />

          {/* Room Name + Lock + Code Copy Pill */}
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="max-w-[160px] truncate text-xs font-semibold text-[var(--kave-text)]"
              title={roomName}
            >
              {roomName}
            </span>
            {hasPassword && (
              <span
                title="Sala protegida por senha"
                className="flex items-center text-[var(--kave-secondary)]"
              >
                <Lock className="h-3.5 w-3.5" />
              </span>
            )}
            <button
              onClick={handleCopyCode}
              className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-black px-2.5 py-1 text-xs font-mono text-zinc-200 hover:border-white/[0.18] transition-colors cursor-pointer shrink-0"
              title="Copiar código da sala"
            >
              <span>{currentRoomId}</span>
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-zinc-500" />
              )}
            </button>
            {hostId && hostId === selfId && (
              <button
                type="button"
                onClick={openEditRoomModal}
                className="flex items-center gap-1.5 rounded-lg border border-[var(--kave-border-subtle)] bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-[var(--kave-muted)] hover:border-[var(--kave-primary-border)] hover:text-[var(--kave-text)] transition-colors cursor-pointer shrink-0"
                title="Editar nome, código ou senha da sala"
              >
                <Settings2 className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Editar</span>
              </button>
            )}
          </div>

          {/* Clickable Voice Connected + WebRTC Stats Monitor */}
          <div className="relative hidden sm:block">
            <button
              onClick={() => setShowStats((v) => !v)}
              className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs transition-colors cursor-pointer ${
                showStats
                  ? 'border-indigo-500/40 bg-indigo-500/10'
                  : 'border-transparent hover:border-white/[0.08] hover:bg-white/[0.03]'
              }`}
              title="Abrir monitor de conexão e WebRTC"
            >
              <span className={`h-2 w-2 rounded-full ${connected ? pingColor : 'bg-amber-500'}`} />
              <span className={connected ? 'text-emerald-400 font-medium' : 'text-zinc-400'}>
                {connected ? 'Voz Conectada' : 'Conectando...'}
              </span>
              {pingMs !== null && (
                <span className="font-mono text-zinc-500">• {pingMs}ms</span>
              )}
              <Activity className="h-3 w-3 text-zinc-500 ml-0.5" />
            </button>

            {showStats && (
              <div className="absolute left-0 top-full z-40 mt-2 w-72 rounded-2xl border border-white/[0.1] bg-[#09090c] p-3.5 shadow-2xl">
                <div className="mb-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
                    <Activity className="h-3.5 w-3.5 text-emerald-400" />
                    Monitor de Conexão
                  </div>
                  <button
                    onClick={() => setShowStats(false)}
                    className="rounded p-0.5 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="space-y-2 text-[11px]">
                  <div className="flex items-center justify-between text-zinc-400">
                    <span>Ping Servidor</span>
                    <span className="font-mono text-zinc-200">
                      {pingMs !== null ? `${pingMs} ms` : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-zinc-400">
                    <span>WebRTC RTT</span>
                    <span className="font-mono text-zinc-200">
                      {connStats?.rttMs !== null && connStats?.rttMs !== undefined
                        ? `${connStats.rttMs} ms`
                        : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-zinc-400">
                    <span>Áudio (Bitrate / Perda)</span>
                    <span className="font-mono text-zinc-200">
                      {connStats
                        ? `${formatBitrate(connStats.audioBitrateKbps)} • ${connStats.audioPacketsLost} pkt`
                        : '—'}
                    </span>
                  </div>

                  {connStats?.videoInbound && (
                    <div className="mt-2 rounded-xl border border-white/[0.07] bg-black/70 p-2 space-y-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
                        Vídeo Recebido {connStats.videoInbound.codec ? `(${connStats.videoInbound.codec})` : ''}
                      </div>
                      <div className="flex items-center justify-between font-mono text-zinc-200">
                        <span>
                          {connStats.videoInbound.width}x{connStats.videoInbound.height} @ {connStats.videoInbound.fps}fps
                        </span>
                        <span>{formatBitrate(connStats.videoInbound.bitrateKbps)}</span>
                      </div>
                    </div>
                  )}

                  {connStats?.videoOutbound && (
                    <div className="mt-2 rounded-xl border border-white/[0.07] bg-black/70 p-2 space-y-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                        Vídeo Enviado {connStats.videoOutbound.codec ? `(${connStats.videoOutbound.codec})` : ''}
                      </div>
                      <div className="flex items-center justify-between font-mono text-zinc-200">
                        <span>
                          {connStats.videoOutbound.width}x{connStats.videoOutbound.height} @ {connStats.videoOutbound.fps}fps
                        </span>
                        <span>{formatBitrate(connStats.videoOutbound.bitrateKbps)}</span>
                      </div>
                    </div>
                  )}

                  {isTauriEnv() && (
                    <div className="mt-2 border-t border-white/[0.06] pt-2 text-[10px] text-zinc-500">
                      Atalhos globais: <span className="font-mono text-zinc-300">Ctrl+Shift+M</span> (Mute) •{' '}
                      <span className="font-mono text-zinc-300">Ctrl+Shift+D</span> (Deafen)
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-black px-2.5 py-1 text-xs text-zinc-400">
            <Users className="h-3.5 w-3.5" />
            <span>{totalCount}</span>
          </div>

          <button
            onClick={onToggleFpsMode}
            className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
              fpsMode
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                : 'border-white/[0.08] bg-black text-zinc-400 hover:text-zinc-200'
            }`}
            title="Modo FPS"
          >
            <Zap className="h-3.5 w-3.5" />
            FPS
          </button>
        </div>
      </header>

      {/* Middle Area: Main Stage + Optional Collapsible Chat Drawer */}
      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        {/* Main Viewport */}
        <div className="relative flex flex-1 flex-col min-w-0 bg-black">
          {/* Compact Floating Participant Pills (ONLY shown when watching a stream/video — Cinema Focus) */}
          {hasActiveStage && (
            <div className="absolute top-4 left-4 z-20 flex flex-col gap-2">
              <div className="flex items-center gap-2.5 rounded-full border border-white/[0.1] bg-black/85 py-1.5 pl-1.5 pr-3">
                <div
                  className={`flex h-7 w-7 items-center justify-center rounded-full border text-xs font-semibold uppercase ${getAvatarStyle(
                    userName
                  )} ${selfSpeaking && !muted ? 'ring-2 ring-emerald-400' : ''}`}
                >
                  {(userName || 'K')[0]}
                </div>
                <span className="max-w-[110px] truncate text-xs font-medium text-zinc-100">
                  {userName} <span className="text-zinc-500">(você)</span>
                </span>
                {muted && <MicOff className="h-3.5 w-3.5 text-rose-400" />}
                {deafened && <HeadphoneOff className="h-3.5 w-3.5 text-rose-400" />}
              </div>

              {participants.map((p) => {
                const vKey = volStorageKey(p.name);
                const vol = volumes[vKey] ?? volumes[p.id] ?? 100;
                const isVolOpen = openVolumeFor === p.id;
                return (
                  <div key={p.id} className="relative">
                    <button
                      onClick={() => setOpenVolumeFor(isVolOpen ? null : p.id)}
                      className="flex items-center gap-2.5 rounded-full border border-white/[0.1] bg-black/85 py-1.5 pl-1.5 pr-3 hover:border-white/[0.2] transition-colors cursor-pointer"
                      title="Ajustar volume (0%–200%)"
                    >
                      <div
                        className={`flex h-7 w-7 items-center justify-center rounded-full border text-xs font-semibold uppercase ${getAvatarStyle(
                          p.name
                        )} ${p.speaking && !p.muted ? 'ring-2 ring-emerald-400' : ''}`}
                      >
                        {(p.name || 'A')[0]}
                      </div>
                      <span className="max-w-[110px] truncate text-xs font-medium text-zinc-100">
                        {p.name}
                      </span>
                      {p.muted && <MicOff className="h-3.5 w-3.5 text-rose-400" />}
                      {p.deafened && <HeadphoneOff className="h-3.5 w-3.5 text-rose-400" />}
                      <Volume2 className="h-3 w-3 text-zinc-500" />
                    </button>

                    {isVolOpen && (
                      <div className="mt-1.5 flex items-center gap-2 rounded-xl border border-white/[0.1] bg-[#0a0a0d] px-3 py-2 shadow-2xl">
                        <Volume2 className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                        <input
                          type="range"
                          min={0}
                          max={200}
                          value={vol}
                          onChange={(e) =>
                            setVolumes((prev) => ({ ...prev, [vKey]: Number(e.target.value) }))
                          }
                          className="h-1.5 w-28 accent-indigo-500 cursor-pointer"
                        />
                        <span
                          className={`w-9 text-right text-[11px] font-mono ${
                            vol > 100 ? 'text-amber-400' : 'text-zinc-400'
                          }`}
                        >
                          {vol}%
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Stage Content */}
          <div className="flex flex-1 items-center justify-center p-4 pb-24 min-h-0">
            {sharingMode === 'screen' ? (
              <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-2xl border border-white/[0.08] bg-black">
                <video
                  ref={localScreenVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="h-full w-full object-contain"
                />
                <div className="absolute bottom-3 left-3 rounded-full bg-black/80 px-3 py-1 text-[11px] font-medium text-amber-300 border border-amber-500/30">
                  Transmitindo tela • {streamSettings.resolution} {streamSettings.fps}fps
                </div>
              </div>
            ) : sharingMode === 'video' && localVideoUrl ? (
              <div className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden rounded-2xl border border-white/[0.08] bg-black">
                <video
                  ref={localFileVideoRef}
                  src={localVideoUrl}
                  controls
                  autoPlay
                  playsInline
                  onLoadedMetadata={handleLocalVideoLoaded}
                  className="h-full w-full object-contain"
                >
                  {subtitleUrl && (
                    <track label="Legenda" kind="subtitles" src={subtitleUrl} default />
                  )}
                </video>
                <div className="absolute top-3 left-1/2 -translate-x-1/2 flex items-center gap-2 rounded-full bg-black/85 px-3.5 py-1 text-xs text-zinc-200 border border-white/[0.1]">
                  <Film className="h-3.5 w-3.5 text-amber-400" />
                  <span className="max-w-[240px] truncate">{localVideoName}</span>
                  <button
                    onClick={() => subInputRef.current?.click()}
                    className="ml-1 flex items-center gap-1 rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[11px] text-indigo-300 hover:bg-white/[0.14] cursor-pointer"
                    title="Carregar legenda .srt ou .vtt"
                  >
                    <Subtitles className="h-3 w-3" />
                    Legenda
                  </button>
                </div>
              </div>
            ) : remoteVideoStream ? (
              <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-2xl border border-white/[0.08] bg-black">
                <video
                  ref={remoteVideoRef}
                  autoPlay
                  playsInline
                  controls
                  className="h-full w-full object-contain"
                />
                {connStats?.videoInbound && connStats.videoInbound.height > 0 && (
                  <div className="pointer-events-none absolute top-3 right-3 rounded-full border border-white/[0.1] bg-black/80 px-3 py-1 font-mono text-[11px] text-zinc-300">
                    {connStats.videoInbound.height}p • {connStats.videoInbound.fps}fps •{' '}
                    {formatBitrate(connStats.videoInbound.bitrateKbps)}
                  </div>
                )}
              </div>
            ) : (
              /* Discord-Style AMOLED Participant Call Grid */
              <div className="flex w-full max-w-4xl flex-col items-center justify-center gap-6 px-4">
                <div
                  className={`grid w-full gap-4 ${
                    totalCount === 1
                      ? 'max-w-sm grid-cols-1'
                      : totalCount === 2
                      ? 'max-w-2xl grid-cols-1 sm:grid-cols-2'
                      : 'grid-cols-2 lg:grid-cols-3'
                  }`}
                >
                  {/* Self Card */}
                  <div
                    className={`relative flex flex-col items-center justify-center rounded-2xl border bg-[#09090c] p-7 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] ${
                      selfSpeaking && !muted
                        ? 'border-emerald-500/70'
                        : 'border-white/[0.08]'
                    }`}
                  >
                    <div
                      className={`mb-4 flex h-18 w-18 items-center justify-center rounded-full border text-xl font-bold uppercase ${getAvatarStyle(
                        userName
                      )} ${
                        selfSpeaking && !muted
                          ? 'ring-2 ring-emerald-400 ring-offset-4 ring-offset-[#09090c]'
                          : ''
                      }`}
                    >
                      {(userName || 'K')[0]}
                    </div>
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-white">
                      <span className="truncate max-w-[160px]">{userName}</span>
                      <span className="text-xs font-normal text-zinc-500">(você)</span>
                    </div>
                    <div className="mt-2 flex items-center gap-2 text-xs text-zinc-500">
                      {muted ? (
                        <span className="flex items-center gap-1 text-rose-400">
                          <MicOff className="h-3.5 w-3.5" /> Mutado
                        </span>
                      ) : deafened ? (
                        <span className="flex items-center gap-1 text-rose-400">
                          <HeadphoneOff className="h-3.5 w-3.5" /> Áudio desligado
                        </span>
                      ) : selfSpeaking ? (
                        <span className="text-emerald-400 font-medium">Falando</span>
                      ) : (
                        <span>Na call</span>
                      )}
                    </div>
                  </div>

                  {/* Remote Participant Cards */}
                  {participants.map((p) => {
                    const vKey = volStorageKey(p.name);
                    const vol = volumes[vKey] ?? volumes[p.id] ?? 100;
                    return (
                      <div
                        key={p.id}
                        className={`relative flex flex-col items-center justify-center rounded-2xl border bg-[#09090c] p-7 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] ${
                          p.speaking && !p.muted
                            ? 'border-emerald-500/70'
                            : 'border-white/[0.08]'
                        }`}
                      >
                        <div
                          className={`mb-4 flex h-18 w-18 items-center justify-center rounded-full border text-xl font-bold uppercase ${getAvatarStyle(
                            p.name
                          )} ${
                            p.speaking && !p.muted
                              ? 'ring-2 ring-emerald-400 ring-offset-4 ring-offset-[#09090c]'
                              : ''
                          }`}
                        >
                          {(p.name || 'A')[0]}
                        </div>
                        <div className="truncate max-w-[180px] text-sm font-semibold text-white">
                          {p.name}
                        </div>
                        <div className="mt-1.5 flex items-center gap-2 text-xs text-zinc-500">
                          {p.muted ? (
                            <span className="flex items-center gap-1 text-rose-400">
                              <MicOff className="h-3.5 w-3.5" /> Mutado
                            </span>
                          ) : p.deafened ? (
                            <span className="flex items-center gap-1 text-rose-400">
                              <HeadphoneOff className="h-3.5 w-3.5" /> Áudio desligado
                            </span>
                          ) : p.speaking ? (
                            <span className="text-emerald-400 font-medium">Falando</span>
                          ) : (
                            <span>Na call</span>
                          )}
                        </div>

                        {/* Individual Volume Slider (0% - 200% boost) */}
                        <div className="mt-4 flex w-full max-w-[190px] items-center gap-2 rounded-lg bg-black/70 px-2.5 py-1.5 border border-white/[0.06]">
                          <Volume2 className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
                          <input
                            type="range"
                            min={0}
                            max={200}
                            value={vol}
                            onChange={(e) =>
                              setVolumes((prev) => ({
                                ...prev,
                                [vKey]: Number(e.target.value),
                              }))
                            }
                            className="h-1 flex-1 accent-indigo-500 cursor-pointer"
                          />
                          <span
                            className={`w-8 text-right text-[10px] font-mono ${
                              vol > 100 ? 'text-amber-400' : 'text-zinc-500'
                            }`}
                          >
                            {vol}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {participants.length === 0 && (
                  <p className="text-xs text-zinc-500">
                    Envie o código <span className="font-mono text-zinc-300">{roomId}</span> para seus amigos entrarem na sala.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Centered Floating Bottom Dock */}
          <div className="absolute bottom-5 left-1/2 z-30 -translate-x-1/2">
            {showAudioMenu && (
              <div className="mb-2.5 w-80 rounded-2xl border border-white/[0.1] bg-[#0a0a0d] p-4 shadow-2xl space-y-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
                    <SlidersHorizontal className="h-3.5 w-3.5 text-indigo-400" />
                    Microfone & Captura
                  </div>
                  <button
                    onClick={() => setShowAudioMenu(false)}
                    className="rounded p-0.5 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Push-to-Talk */}
                <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-black/70 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <Radio className={`h-3.5 w-3.5 ${pttEnabled ? 'text-emerald-400' : 'text-zinc-500'}`} />
                    <div>
                      <div className="text-xs font-medium text-zinc-200">Push-to-Talk</div>
                      <div className="text-[10px] text-zinc-500">Segure a tecla para falar</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {pttEnabled && (
                      <button
                        onClick={() => setCapturingPttKey(true)}
                        className={`rounded-md border px-2 py-0.5 font-mono text-[11px] uppercase cursor-pointer ${
                          capturingPttKey
                            ? 'border-amber-500/60 bg-amber-500/20 text-amber-300'
                            : 'border-white/[0.1] bg-white/[0.05] text-zinc-200 hover:border-white/[0.2]'
                        }`}
                        title="Clique para trocar a tecla de Push-to-Talk"
                      >
                        {capturingPttKey ? '...' : pttKey === ' ' ? 'ESP' : pttKey}
                      </button>
                    )}
                    <button
                      onClick={() => setPttEnabled((v) => !v)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                        pttEnabled
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          : 'bg-white/[0.06] text-zinc-400 border border-white/[0.08]'
                      }`}
                    >
                      {pttEnabled ? 'Ativo' : 'Off'}
                    </button>
                  </div>
                </div>

                {/* Adjustable Noise Gate */}
                <div className={`space-y-1.5 ${pttEnabled ? 'opacity-45 pointer-events-none' : ''}`}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-300">Noise Gate (corte de ruído)</span>
                    <span className="font-mono text-[11px] text-zinc-400">
                      {noiseGate === 0 ? 'Desligado' : `${noiseGate}`}
                    </span>
                  </div>
                  <div className="relative h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className={`h-full ${
                        micLevel >= noiseGate ? 'bg-emerald-400' : 'bg-zinc-600'
                      }`}
                      style={{ width: `${Math.min(100, micLevel * 2.2)}%` }}
                    />
                    {noiseGate > 0 && (
                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-amber-400"
                        style={{ left: `${Math.min(100, noiseGate * 2.2)}%` }}
                      />
                    )}
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={40}
                    value={noiseGate}
                    onChange={(e) => setNoiseGate(Number(e.target.value))}
                    className="h-1.5 w-full accent-amber-400 cursor-pointer"
                  />
                  <p className="text-[10px] text-zinc-500">
                    Deixe em 0 para áudio 100% aberto ou suba acima do ruído do teclado/ventilador.
                  </p>
                </div>

                {isTauriEnv() && (
                  <div className="border-t border-white/[0.06] pt-2 text-[10px] text-zinc-500">
                    Atalhos globais (em jogos):{' '}
                    <span className="font-mono text-zinc-300">Ctrl+Shift+M</span> Mute •{' '}
                    <span className="font-mono text-zinc-300">Ctrl+Shift+D</span> Deafen
                  </div>
                )}
              </div>
            )}

            {showQualityMenu && (
              <div className="mb-2.5 flex items-center justify-center gap-3 rounded-2xl border border-white/[0.1] bg-[#0a0a0d] px-4 py-2.5 shadow-2xl">
                <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                  <span>Resolução:</span>
                  {(['720p', '1080p'] as const).map((res) => (
                    <button
                      key={res}
                      onClick={() => setStreamSettings((s) => ({ ...s, resolution: res }))}
                      className={`rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${
                        streamSettings.resolution === res
                          ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-500/40'
                          : 'bg-black text-zinc-400 border border-white/[0.08]'
                      }`}
                    >
                      {res}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                  <span>FPS:</span>
                  {([30, 60] as const).map((fps) => (
                    <button
                      key={fps}
                      onClick={() => setStreamSettings((s) => ({ ...s, fps }))}
                      className={`rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${
                        streamSettings.fps === fps
                          ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                          : 'bg-black text-zinc-400 border border-white/[0.08]'
                      }`}
                    >
                      {fps}fps
                    </button>
                  ))}
                </div>
                <button
                  onClick={startScreenShare}
                  className="rounded-lg bg-amber-500 px-3.5 py-1 text-xs font-semibold text-black hover:bg-amber-400 cursor-pointer"
                >
                  Transmitir
                </button>
              </div>
            )}

            {pttEnabled && (
              <div className="mb-2 flex justify-center">
                <div
                  className={`rounded-full border px-3 py-0.5 text-[11px] font-medium ${
                    pttPressed
                      ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                      : 'border-white/[0.08] bg-black/85 text-zinc-400'
                  }`}
                >
                  {pttPressed
                    ? 'Transmitindo voz (PTT)'
                    : `Segure [${pttKey === ' ' ? 'ESPAÇO' : pttKey.toUpperCase()}] para falar`}
                </div>
              </div>
            )}

            <div className="flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#09090c]/95 px-3 py-2 shadow-2xl">
              {/* Mic (M / Ctrl+Shift+M) */}
              <button
                onClick={toggleMute}
                title={
                  muted
                    ? `Ativar microfone (M${isTauriEnv() ? ' • Global: Ctrl+Shift+M' : ''})`
                    : `Mutar microfone (M${isTauriEnv() ? ' • Global: Ctrl+Shift+M' : ''})`
                }
                className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer ${
                  muted
                    ? 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
                    : 'bg-white/[0.07] text-zinc-100 hover:bg-white/[0.13]'
                }`}
              >
                {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>

              {/* Deafen (D / Ctrl+Shift+D) */}
              <button
                onClick={toggleDeafen}
                title={
                  deafened
                    ? `Reativar áudio (D${isTauriEnv() ? ' • Global: Ctrl+Shift+D' : ''})`
                    : `Ensurdecer (D${isTauriEnv() ? ' • Global: Ctrl+Shift+D' : ''})`
                }
                className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer ${
                  deafened
                    ? 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
                    : 'bg-white/[0.07] text-zinc-100 hover:bg-white/[0.13]'
                }`}
              >
                {deafened ? <HeadphoneOff className="h-4 w-4" /> : <Headphones className="h-4 w-4" />}
              </button>

              {/* Noise Gate & PTT Menu */}
              <button
                onClick={() => {
                  setShowAudioMenu((v) => !v);
                  setShowQualityMenu(false);
                }}
                title="Noise Gate & Push-to-Talk"
                className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer ${
                  showAudioMenu || pttEnabled || noiseGate > 0
                    ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-500/40'
                    : 'bg-white/[0.07] text-zinc-100 hover:bg-white/[0.13]'
                }`}
              >
                <SlidersHorizontal className="h-4 w-4" />
              </button>

              <div className="mx-1 h-5 w-px bg-white/[0.08]" />

              {/* Input Profile Quick Switch */}
              <div className="flex items-center rounded-full bg-black p-0.5 border border-white/[0.08]">
                <button
                  onClick={() => handleSwitchInputProfile('voice-isolation')}
                  title="Isolamento de Voz"
                  className={`flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    inputProfile === 'voice-isolation'
                      ? 'bg-indigo-500/25 text-indigo-200'
                      : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  <Sparkles className="h-3 w-3 text-amber-400" />
                  Isolamento
                </button>
                <button
                  onClick={() => handleSwitchInputProfile('normal')}
                  title="Normal"
                  className={`rounded-full px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    inputProfile === 'normal'
                      ? 'bg-white/[0.1] text-white'
                      : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  Normal
                </button>
              </div>

              <div className="mx-1 h-5 w-px bg-white/[0.08]" />

              {/* Screen Share */}
              {sharingMode === 'screen' ? (
                <button
                  onClick={stopSharing}
                  title="Parar transmissão"
                  className="flex h-10 items-center gap-1.5 rounded-full bg-amber-500/20 px-3.5 text-xs font-medium text-amber-300 border border-amber-500/40 hover:bg-amber-500/30 transition-colors cursor-pointer"
                >
                  <MonitorOff className="h-4 w-4" />
                  Parar
                </button>
              ) : (
                <button
                  onClick={() => setShowQualityMenu((v) => !v)}
                  title="Compartilhar Tela"
                  className="flex h-10 items-center gap-1.5 rounded-full bg-white/[0.07] px-3.5 text-xs font-medium text-zinc-100 hover:bg-white/[0.13] transition-colors cursor-pointer"
                >
                  <MonitorUp className="h-4 w-4 text-amber-400" />
                  Tela
                </button>
              )}

              {/* Local Video (.mkv / .mp4) */}
              {sharingMode === 'video' ? (
                <button
                  onClick={stopSharing}
                  title="Fechar vídeo"
                  className="flex h-10 items-center gap-1.5 rounded-full bg-indigo-500/20 px-3.5 text-xs font-medium text-indigo-200 border border-indigo-500/40 hover:bg-indigo-500/30 transition-colors cursor-pointer"
                >
                  <Film className="h-4 w-4" />
                  Fechar
                </button>
              ) : (
                <button
                  onClick={() => fileInputRef.current?.click()}
                  title="Abrir vídeo do computador (.mkv, .mp4)"
                  className="flex h-10 items-center gap-1.5 rounded-full bg-white/[0.07] px-3.5 text-xs font-medium text-zinc-100 hover:bg-white/[0.13] transition-colors cursor-pointer"
                >
                  <Film className="h-4 w-4 text-indigo-400" />
                  Vídeo
                </button>
              )}

              {/* Collapsible Chat Toggle (C) */}
              <button
                onClick={() => setChatOpen((v) => !v)}
                title="Chat da sala (C)"
                className={`relative flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer ${
                  chatOpen
                    ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-500/40'
                    : 'bg-white/[0.07] text-zinc-100 hover:bg-white/[0.13]'
                }`}
              >
                <MessageSquare className="h-4 w-4" />
                {unreadCount > 0 && !chatOpen && (
                  <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-black">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              <div className="mx-1 h-5 w-px bg-white/[0.08]" />

              {/* Disconnect */}
              <button
                onClick={handleLeaveCall}
                title="Sair da sala"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-rose-600 text-white hover:bg-rose-500 transition-colors cursor-pointer"
              >
                <PhoneOff className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Collapsible Basic Chat Drawer */}
        {chatOpen && (
          <aside className="flex w-80 shrink-0 flex-col border-l border-white/[0.07] bg-[#060608]">
            <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                <MessageSquare className="h-3.5 w-3.5 text-indigo-400" />
                Chat da Sala
              </div>
              <button
                onClick={() => setChatOpen(false)}
                className="rounded-lg p-1 text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200 cursor-pointer"
                title="Fechar chat (C)"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 select-text">
              {messages.length === 0 ? (
                <p className="py-8 text-center text-xs text-zinc-600">
                  Nenhuma mensagem ainda.
                </p>
              ) : (
                messages.map((msg) => {
                  const isSelf = msg.senderId === selfId;
                  return (
                    <div key={msg.id} className="flex flex-col gap-0.5">
                      <div className="flex items-baseline gap-2">
                        <span
                          className={`text-xs font-semibold ${
                            isSelf ? 'text-amber-400' : 'text-indigo-300'
                          }`}
                        >
                          {msg.senderName}
                        </span>
                        <span className="text-[10px] text-zinc-600">
                          {formatTime(msg.timestamp)}
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed text-zinc-200 break-words">
                        {renderMessageText(msg.text)}
                      </p>
                    </div>
                  );
                })
              )}
              <div ref={chatEndRef} />
            </div>

            <form
              onSubmit={handleSendMessage}
              className="border-t border-white/[0.07] p-3 flex items-center gap-2"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Enviar mensagem..."
                maxLength={500}
                className="flex-1 rounded-xl border border-white/[0.08] bg-black px-3 py-2 text-xs text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!chatInput.trim()}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-500 text-white hover:bg-indigo-400 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </aside>
        )}
      </div>

      {/* Password Prompt Overlay for Protected Rooms */}
      {authPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-[var(--kave-border)] bg-[var(--kave-surface)] p-6 shadow-2xl">
            <div className="mb-4 flex flex-col items-center text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--kave-primary-border)] bg-[var(--kave-primary-soft)] text-[var(--kave-primary)]">
                <Lock className="h-5 w-5" />
              </div>
              <h3 className="font-display text-base font-bold text-[var(--kave-text)]">
                Sala Protegida
              </h3>
              <p className="mt-1 text-xs text-[var(--kave-muted)]">
                {authPrompt.roomName ? (
                  <>
                    <span className="font-semibold text-[var(--kave-text)]">
                      {authPrompt.roomName}
                    </span>{' '}
                    <span className="font-mono">({authPrompt.roomId})</span>
                  </>
                ) : (
                  <span className="font-mono">{authPrompt.roomId}</span>
                )}
              </p>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-3.5">
              <div>
                <input
                  type="password"
                  autoFocus
                  value={authPasswordInput}
                  onChange={(e) => setAuthPasswordInput(e.target.value)}
                  placeholder="Digite a senha da sala"
                  maxLength={32}
                  className={`w-full rounded-xl border bg-[var(--kave-bg)] px-3.5 py-2.5 text-sm text-[var(--kave-text)] placeholder:text-[var(--kave-muted)] focus:outline-none ${
                    authPrompt.wrongPassword
                      ? 'border-rose-500 focus:border-rose-400'
                      : 'border-[var(--kave-border-subtle)] focus:border-[var(--kave-primary)]'
                  }`}
                />
                {authPrompt.wrongPassword && (
                  <p className="mt-1.5 text-xs font-medium text-rose-400">
                    Senha incorreta. Tente novamente.
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={onLeave}
                  className="flex-1 rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-4 py-2.5 text-xs font-medium text-[var(--kave-muted)] hover:text-[var(--kave-text)] hover:border-[var(--kave-border)] transition-colors cursor-pointer"
                >
                  Voltar
                </button>
                <button
                  type="submit"
                  disabled={!authPasswordInput.trim()}
                  className="flex-1 rounded-xl bg-[var(--kave-primary)] px-4 py-2.5 text-xs font-semibold text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] disabled:opacity-40 transition-colors cursor-pointer"
                >
                  Entrar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Host Room Edit Modal */}
      {showEditRoomModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setShowEditRoomModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[var(--kave-border)] bg-[var(--kave-surface)] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-[var(--kave-text)]">
                  Editar Sala
                </h3>
                <p className="mt-0.5 text-xs text-[var(--kave-muted)]">
                  Alterações são aplicadas em tempo real para todos na call.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowEditRoomModal(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--kave-muted)] hover:bg-[var(--kave-surface-hover)] hover:text-[var(--kave-text)] transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRoomEdit} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--kave-muted)]">
                  Nome da Sala
                </label>
                <input
                  type="text"
                  autoFocus
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="Nome da sala"
                  maxLength={32}
                  className="w-full rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-3.5 py-2.5 text-sm text-[var(--kave-text)] placeholder:text-[var(--kave-muted)] focus:border-[var(--kave-primary)] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 flex items-center justify-between text-xs font-medium text-[var(--kave-muted)]">
                  <span>Código da Sala</span>
                  <span className="font-mono text-[10px] text-[var(--kave-secondary)]">
                    Seu sufixo: -{userSuffix}
                  </span>
                </label>
                <div className="flex items-center overflow-hidden rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] focus-within:border-[var(--kave-secondary)]">
                  <input
                    type="text"
                    value={editCode}
                    onChange={(e) => setEditCode(sanitizeRoomPrefix(e.target.value))}
                    placeholder="EX: SQUAD"
                    maxLength={11}
                    required
                    className="min-w-0 flex-1 bg-transparent px-3.5 py-2.5 text-sm font-mono uppercase text-[var(--kave-text)] focus:outline-none"
                  />
                  <span className="shrink-0 border-l border-[var(--kave-border-subtle)] bg-[var(--kave-surface)] px-3 py-2.5 text-sm font-mono font-semibold text-[var(--kave-primary)] select-none">
                    -{userSuffix}
                  </span>
                </div>
              </div>

              <div>
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[var(--kave-muted)]">
                  <Lock className="h-3 w-3 text-[var(--kave-secondary)]" />
                  Nova Senha {hasPassword ? '(deixe em branco para manter)' : '(opcional)'}
                </label>
                <input
                  type="password"
                  value={editPassword}
                  disabled={editRemovePassword}
                  onChange={(e) => setEditPassword(e.target.value)}
                  placeholder={
                    editRemovePassword
                      ? 'A senha será removida'
                      : hasPassword
                      ? '••••••••'
                      : 'Adicionar senha à sala'
                  }
                  maxLength={32}
                  className="w-full rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-3.5 py-2.5 text-sm text-[var(--kave-text)] placeholder:text-[var(--kave-muted)] focus:border-[var(--kave-secondary)] focus:outline-none disabled:opacity-45"
                />
                {hasPassword && (
                  <label className="mt-2 flex items-center gap-2 text-xs text-[var(--kave-muted)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editRemovePassword}
                      onChange={(e) => {
                        setEditRemovePassword(e.target.checked);
                        if (e.target.checked) setEditPassword('');
                      }}
                      className="accent-[var(--kave-primary)] cursor-pointer"
                    />
                    Remover senha da sala
                  </label>
                )}
              </div>

              {editError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300">
                  {editError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowEditRoomModal(false)}
                  className="rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-4 py-2 text-xs font-medium text-[var(--kave-muted)] hover:text-[var(--kave-text)] hover:border-[var(--kave-border)] transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={editSaving || !editCode.trim()}
                  className="rounded-xl bg-[var(--kave-primary)] px-5 py-2 text-xs font-semibold text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] disabled:opacity-40 transition-colors cursor-pointer"
                >
                  {editSaving ? 'Salvando...' : 'Salvar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
