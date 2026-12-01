import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  Activity,
  Check,
  Copy,
  Eye,
  EyeOff,
  Film,
  Headphones,
  HeadphoneOff,
  Lock,
  Menu,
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
import { createMicSession, tuneOpusSdp, type MicSession } from '../lib/audio';
import {
  connectLiveKitShareSession,
  type LiveKitShareSession,
  type SfuConfig,
} from '../lib/livekitSfu';
import { parseSubtitleFile } from '../lib/srt';
import { getAvatarStyle, setSfxOutputDevice, sfx } from '../lib/sfx';
import { UserAvatar } from './UserAvatar';
import { ScreenShareModal, type ScreenShareConfig } from './ScreenShareModal';
import { bindTauriCallControls, isTauriEnv } from '../lib/tauri';
import {
  DEFAULT_ICE_SERVERS,
  fetchIceServers,
  getStoredSessionToken,
} from '../lib/auth';
import {
  collectWebRTCStats,
  type ConnectionStats,
  type StatsPrevSample,
} from '../lib/webrtcStats';

const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';

interface PeerNegotiationEntry {
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  pendingIceCandidates: RTCIceCandidateInit[];
  voiceTransceiver: RTCRtpTransceiver | null;
  mediaVideoTransceiver: RTCRtpTransceiver | null;
  mediaAudioTransceiver: RTCRtpTransceiver | null;
  subtitleChannel: RTCDataChannel | null;
  iceRestartTimer: number | null;
}

type SinkCapableMediaElement = HTMLMediaElement & {
  setSinkId?: (id: string) => Promise<void>;
};

async function applySinkIdSafe(el: HTMLMediaElement | null, deviceId: string) {
  const target = el as SinkCapableMediaElement | null;
  if (!target || typeof target.setSinkId !== 'function') return;
  try {
    await target.setSinkId(deviceId || '');
  } catch {
    if (deviceId) {
      await target.setSinkId('').catch(() => {});
    }
  }
}

export interface RoomServerContext {
  serverName: string;
  voiceChannelName: string;
  textChannelName: string;
  inviteLink: string;
  userId: string;
  messages: ChatMessage[];
  onSendMessage: (text: string) => void;
}

export interface VoiceControlsBridge {
  toggleMute: () => void;
  toggleDeafen: () => void;
  toggleScreenShare: () => void;
  leave: () => void;
}

interface RoomViewProps {
  roomId: string;
  initialRoomName?: string;
  initialPassword?: string;
  onRoomMetaUpdated?: (oldId: string, newId: string, newName: string) => void;
  userName: string;
  avatarUrl?: string;
  inputProfile: InputProfile;
  onChangeInputProfile: (profile: InputProfile) => void;
  selectedMicId: string;
  selectedOutputId: string;
  fpsMode: boolean;
  onToggleFpsMode: () => void;
  sfxEnabled: boolean;
  initialMuted?: boolean;
  initialDeafened?: boolean;
  onLeave: () => void;
  onOpenMobileNav?: () => void;
  serverContext?: RoomServerContext;
  onVoiceStateChange?: (state: {
    muted: boolean;
    deafened: boolean;
    sharing: null | 'screen' | 'video';
  }) => void;
  voiceControlsRef?: MutableRefObject<VoiceControlsBridge | null>;
}

interface RemoteAudioProps {
  stream: MediaStream;
  volume: number;
  deafened: boolean;
  outputDeviceId: string;
  onAutoplayBlocked?: () => void;
}

let sharedRemoteAudioCtx: AudioContext | null = null;

function getSharedRemoteAudioContext(): AudioContext {
  if (!sharedRemoteAudioCtx || sharedRemoteAudioCtx.state === 'closed') {
    sharedRemoteAudioCtx = new AudioContext({ latencyHint: 'interactive' });
  }
  return sharedRemoteAudioCtx;
}

export function resumeSharedRemoteAudioContext(): Promise<void> {
  const ctx = getSharedRemoteAudioContext();
  if (ctx.state === 'suspended') {
    return ctx.resume().catch(() => {});
  }
  return Promise.resolve();
}

function RemoteAudio({
  stream,
  volume,
  deafened,
  outputDeviceId,
  onAutoplayBlocked,
}: RemoteAudioProps) {
  const outputRef = useRef<HTMLAudioElement | null>(null);
  const sinkKeepAliveRef = useRef<HTMLAudioElement | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const useDirectFallbackRef = useRef(false);
  const onAutoplayBlockedRef = useRef(onAutoplayBlocked);
  onAutoplayBlockedRef.current = onAutoplayBlocked;

  // Route remote audio through a single shared Web Audio Context + per-peer GainNode (0%–200%)
  // while keeping setSinkId() working on the final <audio> element.
  useEffect(() => {
    let source: MediaStreamAudioSourceNode | null = null;
    let gain: GainNode | null = null;
    let dest: MediaStreamAudioDestinationNode | null = null;
    const outputEl = outputRef.current;
    const keepAliveEl = sinkKeepAliveRef.current;

    const tryPlay = (el: HTMLAudioElement | null) => {
      if (!el) return;
      el.play().catch((err: unknown) => {
        if (err && typeof err === 'object' && 'name' in err && err.name === 'NotAllowedError') {
          onAutoplayBlockedRef.current?.();
        }
      });
    };

    try {
      const ctx = getSharedRemoteAudioContext();
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {
          onAutoplayBlockedRef.current?.();
        });
      }
      source = ctx.createMediaStreamSource(stream);
      gain = ctx.createGain();
      gain.gain.value = deafened ? 0 : Math.min(2, Math.max(0, volume / 100));
      dest = ctx.createMediaStreamDestination();
      source.connect(gain);
      gain.connect(dest);

      gainNodeRef.current = gain;
      useDirectFallbackRef.current = false;

      // Chromium/WebView2 requires an <audio> attached to the raw WebRTC stream to pull frames
      if (keepAliveEl) {
        keepAliveEl.srcObject = stream;
        keepAliveEl.muted = true;
        keepAliveEl.play().catch(() => {});
      }
      if (outputEl) {
        outputEl.srcObject = dest.stream;
        outputEl.volume = 1;
        outputEl.muted = deafened;
        tryPlay(outputEl);
      }
    } catch {
      useDirectFallbackRef.current = true;
      if (outputEl) {
        outputEl.srcObject = stream;
        outputEl.muted = deafened;
        tryPlay(outputEl);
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
      if (dest) {
        dest.stream.getTracks().forEach((t) => t.stop());
      }
      if (outputEl) {
        outputEl.pause();
        outputEl.srcObject = null;
      }
      if (keepAliveEl) {
        keepAliveEl.pause();
        keepAliveEl.srcObject = null;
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
    // Always call setSinkId (including '' for system default) so returning to default works
    applySinkIdSafe(outputRef.current, outputDeviceId);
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
  avatarUrl,
  inputProfile,
  onChangeInputProfile,
  selectedMicId,
  selectedOutputId,
  fpsMode,
  onToggleFpsMode,
  sfxEnabled,
  initialMuted,
  initialDeafened,
  onLeave,
  onOpenMobileNav,
  serverContext,
  onVoiceStateChange,
  voiceControlsRef,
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
  const participantIdsRef = useRef<Set<string>>(new Set());
  const [muted, setMuted] = useState<boolean>(() => Boolean(initialMuted || initialDeafened));
  const [deafened, setDeafened] = useState<boolean>(() => Boolean(initialDeafened));
  const mutedRef = useRef<boolean>(Boolean(initialMuted || initialDeafened));
  const deafenedRef = useRef<boolean>(Boolean(initialDeafened));
  const userNameRef = useRef<string>(userName);
  const selectedMicIdRef = useRef<string | undefined>(selectedMicId);
  const inputProfileRef = useRef<InputProfile>(inputProfile);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    deafenedRef.current = deafened;
  }, [deafened]);

  useEffect(() => {
    userNameRef.current = userName;
  }, [userName]);

  useEffect(() => {
    selectedMicIdRef.current = selectedMicId;
  }, [selectedMicId]);

  useEffect(() => {
    inputProfileRef.current = inputProfile;
  }, [inputProfile]);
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

  // Remote media streams (separated: voice audio vs media/stream audio + multi-stream video)
  const [remoteVoiceStreams, setRemoteVoiceStreams] = useState<Record<string, MediaStream>>({});
  const [remoteMediaAudioStreams, setRemoteMediaAudioStreams] = useState<Record<string, MediaStream>>({});
  const [remoteVideoStreams, setRemoteVideoStreams] = useState<Record<string, MediaStream>>({});
  const [selectedVideoPeerId, setSelectedVideoPeerId] = useState<string | null>(null);
  const [watchingRemoteVideo, setWatchingRemoteVideo] = useState(true);
  const [mediaVolume, setMediaVolume] = useState<number>(() => {
    const raw = Number(localStorage.getItem('kave_media_volume') ?? '100');
    return Number.isFinite(raw) ? Math.min(200, Math.max(0, raw)) : 100;
  });

  // Remote subtitles received via RTCDataChannel
  const [remoteSubtitles, setRemoteSubtitles] = useState<Record<string, string>>({});
  const [showRemoteSubtitles, setShowRemoteSubtitles] = useState<boolean>(
    () => localStorage.getItem('kave_remote_subs_enabled') !== '0'
  );
  const [subtitleSize, setSubtitleSize] = useState<'sm' | 'md' | 'lg'>(() => {
    const raw = localStorage.getItem('kave_remote_subs_size');
    return raw === 'sm' || raw === 'lg' ? raw : 'md';
  });

  // Autoplay / Media / Room notices
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [roomErrorNotice, setRoomErrorNotice] = useState<string | null>(null);
  const [hasTurnRelay, setHasTurnRelay] = useState(false);

  // Derived active remote video stream
  const remoteVideoPeerIds = Object.keys(remoteVideoStreams);
  const activeVideoPeerId =
    selectedVideoPeerId && remoteVideoStreams[selectedVideoPeerId]
      ? selectedVideoPeerId
      : remoteVideoPeerIds[0] ?? null;
  const remoteVideoStream =
    activeVideoPeerId && remoteVideoStreams[activeVideoPeerId]
      ? { peerId: activeVideoPeerId, stream: remoteVideoStreams[activeVideoPeerId] }
      : null;

  // Local sharing state (Screen Share or Local Video .mkv/.mp4)
  const [sharingMode, setSharingMode] = useState<null | 'screen' | 'video'>(null);
  const [streamSettings, setStreamSettings] = useState<StreamSettings>({
    resolution: '1080p',
    fps: 30,
  });
  const streamSettingsRef = useRef<StreamSettings>(streamSettings);
  streamSettingsRef.current = streamSettings;
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [localVideoUrl, setLocalVideoUrl] = useState<string | null>(null);
  const [localVideoName, setLocalVideoName] = useState<string>('');
  const [subtitleUrl, setSubtitleUrl] = useState<string | null>(null);

  // Refs
  const socketRef = useRef<Socket | null>(null);
  const selfIdRef = useRef<string>('');
  const iceServersRef = useRef<RTCIceServer[]>(DEFAULT_ICE_SERVERS);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const peerEntriesRef = useRef<Map<string, PeerNegotiationEntry>>(new Map());
  const micSessionRef = useRef<MicSession | null>(null);
  const shareStreamRef = useRef<MediaStream | null>(null);
  const activeLocalSubtitleRef = useRef<string>('');
  const localVideoUrlRef = useRef<string | null>(null);
  const subtitleUrlRef = useRef<string | null>(null);
  const stopSharingRef = useRef<() => Promise<void>>(async () => {});
  const fpsModeRef = useRef<boolean>(fpsMode);
  const sfuConfigRef = useRef<SfuConfig>({
    enabled: false,
    threshold: Math.max(2, Math.min(10, Number(import.meta.env.VITE_SFU_THRESHOLD || 6) || 6)),
    url: null,
  });
  const livekitSessionRef = useRef<LiveKitShareSession | null>(null);
  const [sfuActive, setSfuActive] = useState(false);

  useEffect(() => {
    fpsModeRef.current = fpsMode;
  }, [fpsMode]);
  const onLeaveRef = useRef(onLeave);
  onLeaveRef.current = onLeave;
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
  const mutedBeforeDeafenRef = useRef(false);
  const currentRoomIdRef = useRef<string>(roomId);
  const initialRoomNameRef = useRef<string | undefined>(initialRoomName);
  const passwordRef = useRef<string | undefined>(initialPassword);
  const onRoomMetaUpdatedRef = useRef(onRoomMetaUpdated);
  const serverUserIdRef = useRef<string | undefined>(serverContext?.userId);
  const avatarUrlRef = useRef<string | undefined>(avatarUrl);
  avatarUrlRef.current = avatarUrl;

  useEffect(() => {
    serverUserIdRef.current = serverContext?.userId;
  }, [serverContext?.userId]);

  useEffect(() => {
    onRoomMetaUpdatedRef.current = onRoomMetaUpdated;
  }, [onRoomMetaUpdated]);

  useEffect(() => {
    localStorage.setItem('kave_volumes', JSON.stringify(volumes));
  }, [volumes]);

  useEffect(() => {
    localStorage.setItem('kave_media_volume', String(mediaVolume));
  }, [mediaVolume]);

  useEffect(() => {
    localStorage.setItem('kave_remote_subs_enabled', showRemoteSubtitles ? '1' : '0');
  }, [showRemoteSubtitles]);

  useEffect(() => {
    localStorage.setItem('kave_remote_subs_size', subtitleSize);
  }, [subtitleSize]);

  useEffect(() => {
    setSfxOutputDevice(selectedOutputId);
    applySinkIdSafe(localFileVideoRef.current, selectedOutputId);
  }, [selectedOutputId]);

  useEffect(() => {
    localVideoUrlRef.current = localVideoUrl;
  }, [localVideoUrl]);

  useEffect(() => {
    subtitleUrlRef.current = subtitleUrl;
  }, [subtitleUrl]);

  // Revoke any Object URLs on unmount to avoid memory leaks
  useEffect(() => {
    return () => {
      if (localVideoUrlRef.current) URL.revokeObjectURL(localVideoUrlRef.current);
      if (subtitleUrlRef.current) URL.revokeObjectURL(subtitleUrlRef.current);
    };
  }, []);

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

  const displayedMessages = serverContext ? serverContext.messages : messages;
  const prevServerMsgCountRef = useRef<number>(serverContext?.messages.length ?? 0);

  useEffect(() => {
    if (!serverContext) return;
    const len = serverContext.messages.length;
    const prev = prevServerMsgCountRef.current;
    prevServerMsgCountRef.current = len;
    if (len === 0) {
      setUnreadCount(0);
    } else if (len > prev && !chatOpenRef.current) {
      const last = serverContext.messages[len - 1];
      if (last && last.senderId !== serverContext.userId) {
        setUnreadCount((c) => c + (len - prev));
        if (sfxEnabledRef.current) sfx.message();
      }
    }
  }, [serverContext, serverContext?.messages]);

  useEffect(() => {
    if (chatOpen) {
      chatEndRef.current?.scrollIntoView({ behavior: fpsMode ? 'auto' : 'smooth' });
    }
  }, [displayedMessages.length, chatOpen, fpsMode]);

  const broadcastSubtitleCue = useCallback((text: string) => {
    activeLocalSubtitleRef.current = text;
    const payload = JSON.stringify({ type: 'subtitle', text });
    for (const entry of peerEntriesRef.current.values()) {
      const ch = entry.subtitleChannel;
      if (ch && ch.readyState === 'open') {
        try {
          ch.send(payload);
        } catch {
          // ignore send errors on closing channel
        }
      }
    }
  }, []);

  const destroyPeer = useCallback((peerId: string) => {
    const entry = peerEntriesRef.current.get(peerId);
    if (entry) {
      if (entry.iceRestartTimer !== null) {
        window.clearTimeout(entry.iceRestartTimer);
        entry.iceRestartTimer = null;
      }
      try {
        entry.subtitleChannel?.close();
      } catch {
        // ignore
      }
      try {
        entry.pc.close();
      } catch {
        // ignore
      }
      peerEntriesRef.current.delete(peerId);
    } else {
      const pc = peersRef.current.get(peerId);
      if (pc) {
        try {
          pc.close();
        } catch {
          // ignore
        }
      }
    }
    peersRef.current.delete(peerId);
    statsPrevRef.current.delete(peerId);

    setRemoteVoiceStreams((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
    setRemoteMediaAudioStreams((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
    setRemoteVideoStreams((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
    setRemoteSubtitles((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
    setSelectedVideoPeerId((curr) => (curr === peerId ? null : curr));
  }, []);

  const resetAllPeers = useCallback(() => {
    const ids = Array.from(new Set([...peerEntriesRef.current.keys(), ...peersRef.current.keys()]));
    for (const id of ids) {
      destroyPeer(id);
    }
    statsPrevRef.current.clear();
  }, [destroyPeer]);

  const tuneVideoSender = async (
    pc: RTCPeerConnection,
    fps: 30 | 60,
    resolution: '720p' | '1080p' = '1080p'
  ) => {
    const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
    if (!sender || !sender.track) return;
    try {
      if ('contentHint' in sender.track) {
        sender.track.contentHint = fps === 60 ? 'motion' : 'detail';
      }
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      const singlePeerCap = {
        '1080p-60': 6_000_000,
        '1080p-30': 4_000_000,
        '720p-60': 3_500_000,
        '720p-30': 2_000_000,
      } as const;
      // Dynamic upload budget across up to 10 participants so full-mesh stays playable
      const totalUploadBudget = {
        '1080p-60': 12_000_000,
        '1080p-30': 8_000_000,
        '720p-60': 7_000_000,
        '720p-30': 4_500_000,
      } as const;
      const key = `${resolution}-${fps}` as keyof typeof singlePeerCap;
      const peerCount = Math.max(1, peersRef.current.size);
      const targetBitrate = Math.max(
        600_000,
        Math.min(singlePeerCap[key], Math.floor(totalUploadBudget[key] / peerCount))
      );

      params.encodings[0].maxBitrate = targetBitrate;
      params.encodings[0].maxFramerate = fps;
      params.degradationPreference = fps === 60 ? 'maintain-framerate' : 'balanced';
      await sender.setParameters(params);
    } catch {
      // Ignore if restricted before negotiation completes
    }
  };

  const tuneVoiceSender = async (sender: RTCRtpSender) => {
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      const enc = params.encodings[0] as RTCRtpEncodingParameters & {
        networkPriority?: 'very-low' | 'low' | 'medium' | 'high';
      };
      enc.maxBitrate = 44_000;
      enc.priority = 'high';
      enc.networkPriority = 'high';
      await sender.setParameters(params);
    } catch {
      // Ignore if browser restricts encoding parameters
    }
  };

  const ensureLiveKitSession = useCallback(async () => {
    if (!sfuConfigRef.current.enabled) return null;
    if (livekitSessionRef.current) return livekitSessionRef.current;
    try {
      const session = await connectLiveKitShareSession({
        roomId: currentRoomIdRef.current,
        userName: userNameRef.current,
        onRemoteVideoStream: (peerId, stream) => {
          setRemoteVideoStreams((prev) => ({ ...prev, [peerId]: stream }));
          setSelectedVideoPeerId((curr) => curr || peerId);
          setWatchingRemoteVideo(true);
        },
        onRemoteVideoEnded: (peerId) => {
          setRemoteVideoStreams((prev) => {
            if (!(peerId in prev)) return prev;
            const next = { ...prev };
            delete next[peerId];
            return next;
          });
        },
      });
      if (session) {
        livekitSessionRef.current = session;
        setSfuActive(true);
      }
      return session;
    } catch {
      return null;
    }
  }, []);

  const shouldUseSfuForShare = () =>
    sfuConfigRef.current.enabled &&
    peersRef.current.size + 1 >= sfuConfigRef.current.threshold;

  const flushPendingIceCandidates = async (entry: PeerNegotiationEntry) => {
    if (!entry.pc.remoteDescription || entry.pendingIceCandidates.length === 0) return;
    const queued = entry.pendingIceCandidates.splice(0, entry.pendingIceCandidates.length);
    for (const candidate of queued) {
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore stale ICE candidates
      }
    }
  };

  const attachSubtitleChannel = useCallback(
    (peerId: string, channel: RTCDataChannel, entry: PeerNegotiationEntry) => {
      entry.subtitleChannel = channel;
      channel.onopen = () => {
        if (activeLocalSubtitleRef.current) {
          try {
            channel.send(
              JSON.stringify({ type: 'subtitle', text: activeLocalSubtitleRef.current })
            );
          } catch {
            // ignore
          }
        }
      };
      channel.onmessage = (evt) => {
        if (typeof evt.data !== 'string') return;
        try {
          const parsed = JSON.parse(evt.data);
          if (parsed && parsed.type === 'subtitle' && typeof parsed.text === 'string') {
            const cleanText = parsed.text.slice(0, 600);
            setRemoteSubtitles((prev) => {
              if (!cleanText) {
                if (!(peerId in prev)) return prev;
                const next = { ...prev };
                delete next[peerId];
                return next;
              }
              if (prev[peerId] === cleanText) return prev;
              return { ...prev, [peerId]: cleanText };
            });
          }
        } catch {
          // ignore malformed DataChannel payloads
        }
      };
      channel.onclose = () => {
        if (entry.subtitleChannel === channel) {
          entry.subtitleChannel = null;
        }
        setRemoteSubtitles((prev) => {
          if (!(peerId in prev)) return prev;
          const next = { ...prev };
          delete next[peerId];
          return next;
        });
      };
    },
    []
  );

  const bindLocalTracksToTransceivers = useCallback(async (entry: PeerNegotiationEntry) => {
    const transceivers = entry.pc.getTransceivers();
    const audioTransceivers = transceivers.filter((t) => t.receiver.track?.kind === 'audio');
    const videoTransceivers = transceivers.filter((t) => t.receiver.track?.kind === 'video');

    if (!entry.voiceTransceiver && audioTransceivers[0]) {
      entry.voiceTransceiver = audioTransceivers[0];
    }
    if (!entry.mediaVideoTransceiver && videoTransceivers[0]) {
      entry.mediaVideoTransceiver = videoTransceivers[0];
    }
    if (!entry.mediaAudioTransceiver && audioTransceivers[1]) {
      entry.mediaAudioTransceiver = audioTransceivers[1];
    }

    const micTrack = micSessionRef.current?.outputStream.getAudioTracks()[0] ?? null;
    if (entry.voiceTransceiver) {
      if (entry.voiceTransceiver.sender.track !== micTrack) {
        await entry.voiceTransceiver.sender.replaceTrack(micTrack).catch(() => {});
      }
      entry.voiceTransceiver.direction = micTrack ? 'sendrecv' : 'recvonly';
      if (micTrack) {
        tuneVoiceSender(entry.voiceTransceiver.sender);
      }
    }

    const shareVideoTrack = shareStreamRef.current?.getVideoTracks()[0] ?? null;
    if (entry.mediaVideoTransceiver) {
      if (entry.mediaVideoTransceiver.sender.track !== shareVideoTrack) {
        await entry.mediaVideoTransceiver.sender.replaceTrack(shareVideoTrack).catch(() => {});
      }
      entry.mediaVideoTransceiver.direction = shareVideoTrack ? 'sendrecv' : 'recvonly';
    }

    const shareAudioTrack = shareStreamRef.current?.getAudioTracks()[0] ?? null;
    if (entry.mediaAudioTransceiver) {
      if (entry.mediaAudioTransceiver.sender.track !== shareAudioTrack) {
        await entry.mediaAudioTransceiver.sender.replaceTrack(shareAudioTrack).catch(() => {});
      }
      entry.mediaAudioTransceiver.direction = shareAudioTrack ? 'sendrecv' : 'recvonly';
    }
  }, []);

  const ensurePeer = useCallback(
    (peerId: string): PeerNegotiationEntry => {
      const existing = peerEntriesRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
      const polite = selfIdRef.current < peerId;

      const entry: PeerNegotiationEntry = {
        pc,
        polite,
        makingOffer: false,
        ignoreOffer: false,
        isSettingRemoteAnswerPending: false,
        pendingIceCandidates: [],
        voiceTransceiver: null,
        mediaVideoTransceiver: null,
        mediaAudioTransceiver: null,
        subtitleChannel: null,
        iceRestartTimer: null,
      };

      peersRef.current.set(peerId, pc);
      peerEntriesRef.current.set(peerId, entry);

      // Attach all event handlers BEFORE adding transceivers / DataChannel
      pc.ondatachannel = (event) => {
        if (event.channel.label === 'subtitles') {
          attachSubtitleChannel(peerId, event.channel, entry);
        }
      };

      pc.onnegotiationneeded = async () => {
        // Polite peer waits for initial offer from impolite peer so transceivers never duplicate
        if (entry.polite && !pc.remoteDescription) return;
        try {
          entry.makingOffer = true;
          const offer = await pc.createOffer();
          const hasStereoMedia = Boolean(shareStreamRef.current?.getAudioTracks().length);
          if (offer.sdp) offer.sdp = tuneOpusSdp(offer.sdp, { stereoMedia: hasStereoMedia });
          if (pc.signalingState !== 'stable') return;
          await pc.setLocalDescription(offer);
          if (pc.localDescription) {
            socketRef.current?.emit('webrtc-offer', {
              to: peerId,
              offer: {
                type: pc.localDescription.type,
                sdp: pc.localDescription.sdp,
              },
            });
          }
          if (shareStreamRef.current) {
            tuneVideoSender(
              pc,
              streamSettingsRef.current.fps,
              streamSettingsRef.current.resolution
            ).catch(() => {});
          }
        } catch {
          // Perfect Negotiation handles concurrent races cleanly
        } finally {
          entry.makingOffer = false;
        }
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          socketRef.current?.emit('webrtc-ice-candidate', {
            to: peerId,
            candidate:
              typeof event.candidate.toJSON === 'function'
                ? event.candidate.toJSON()
                : event.candidate,
          });
        }
      };

      pc.ontrack = (event) => {
        const track = event.track;

        if (track.kind === 'video') {
          // Video-only MediaStream prevents duplicate audio playback in <video>
          const videoOnlyStream = new MediaStream([track]);
          const publishVideo = () => {
            setRemoteVideoStreams((prev) => ({ ...prev, [peerId]: videoOnlyStream }));
            setSelectedVideoPeerId((curr) => curr ?? peerId);
            setWatchingRemoteVideo(true);
          };
          const removeVideo = () => {
            setRemoteVideoStreams((prev) => {
              if (prev[peerId] !== videoOnlyStream) return prev;
              const next = { ...prev };
              delete next[peerId];
              return next;
            });
            setSelectedVideoPeerId((curr) => (curr === peerId ? null : curr));
          };

          if (!track.muted) {
            publishVideo();
          }
          track.onunmute = publishVideo;
          track.onmute = removeVideo;
          track.onended = removeVideo;
        } else if (track.kind === 'audio') {
          // Exact 3-transceiver layout: mid "0" (1st audio) = voice, mid "2" (2nd audio) = media audio
          const audioTransceivers = pc
            .getTransceivers()
            .filter((t) => t.receiver.track?.kind === 'audio');
          const isMediaAudio =
            (entry.mediaAudioTransceiver !== null &&
              event.transceiver === entry.mediaAudioTransceiver) ||
            (entry.voiceTransceiver !== null
              ? event.transceiver !== entry.voiceTransceiver
              : audioTransceivers.indexOf(event.transceiver) >= 1);

          const audioStream = new MediaStream([track]);

          if (isMediaAudio) {
            const publishMediaAudio = () => {
              setRemoteMediaAudioStreams((prev) => ({ ...prev, [peerId]: audioStream }));
            };
            const removeMediaAudio = () => {
              setRemoteMediaAudioStreams((prev) => {
                if (prev[peerId] !== audioStream) return prev;
                const next = { ...prev };
                delete next[peerId];
                return next;
              });
            };
            if (!track.muted) {
              publishMediaAudio();
            }
            track.onunmute = publishMediaAudio;
            track.onmute = removeMediaAudio;
            track.onended = removeMediaAudio;
          } else {
            const publishVoice = () => {
              setRemoteVoiceStreams((prev) => ({ ...prev, [peerId]: audioStream }));
            };
            const removeVoice = () => {
              setRemoteVoiceStreams((prev) => {
                if (prev[peerId] !== audioStream) return prev;
                const next = { ...prev };
                delete next[peerId];
                return next;
              });
            };
            publishVoice();
            track.onunmute = publishVoice;
            track.onended = removeVoice;
          }
        }
      };

      const handleIceFailure = () => {
        if (entry.iceRestartTimer !== null) return;
        try {
          if (typeof pc.restartIce === 'function') {
            pc.restartIce();
          }
        } catch {
          // ignore
        }
        entry.iceRestartTimer = window.setTimeout(() => {
          entry.iceRestartTimer = null;
          if (
            pc.iceConnectionState === 'failed' ||
            pc.connectionState === 'failed' ||
            pc.connectionState === 'closed'
          ) {
            destroyPeer(peerId);
          }
        }, 8000);
      };

      const clearIceFailureTimer = () => {
        if (entry.iceRestartTimer !== null) {
          window.clearTimeout(entry.iceRestartTimer);
          entry.iceRestartTimer = null;
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          clearIceFailureTimer();
        } else if (pc.iceConnectionState === 'failed') {
          handleIceFailure();
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          clearIceFailureTimer();
        } else if (pc.connectionState === 'failed') {
          handleIceFailure();
        } else if (pc.connectionState === 'closed') {
          destroyPeer(peerId);
        }
      };

      // ONLY the impolite peer creates the 3 explicit transceivers + DataChannel initially.
      // The polite peer receives those exact 3 transceivers on setRemoteDescription(offer)
      // and attaches its own tracks before createAnswer(), avoiding duplicate unassociated m-lines.
      if (!polite) {
        const micStream = micSessionRef.current?.outputStream ?? null;
        const micTrack = micStream?.getAudioTracks()[0] ?? null;

        const shareStream = shareStreamRef.current;
        const shareVideoTrack = shareStream?.getVideoTracks()[0] ?? null;
        const shareAudioTrack = shareStream?.getAudioTracks()[0] ?? null;

        entry.voiceTransceiver = pc.addTransceiver(micTrack ?? 'audio', {
          direction: micTrack ? 'sendrecv' : 'recvonly',
          streams: micStream ? [micStream] : [],
        });
        if (micTrack) {
          tuneVoiceSender(entry.voiceTransceiver.sender);
        }
        entry.mediaVideoTransceiver = pc.addTransceiver(shareVideoTrack ?? 'video', {
          direction: shareVideoTrack ? 'sendrecv' : 'recvonly',
          streams: shareStream ? [shareStream] : [],
        });
        entry.mediaAudioTransceiver = pc.addTransceiver(shareAudioTrack ?? 'audio', {
          direction: shareAudioTrack ? 'sendrecv' : 'recvonly',
          streams: shareStream ? [shareStream] : [],
        });

        try {
          const dc = pc.createDataChannel('subtitles', { ordered: true });
          attachSubtitleChannel(peerId, dc, entry);
        } catch {
          // ignore
        }
      }

      return entry;
    },
    [attachSubtitleChannel, destroyPeer]
  );

  const syncShareTracksToAllPeers = useCallback(async (stream: MediaStream | null) => {
    const videoTrack = stream?.getVideoTracks()[0] ?? null;
    const audioTrack = stream?.getAudioTracks()[0] ?? null;
    const { fps, resolution } = streamSettingsRef.current;

    for (const entry of peerEntriesRef.current.values()) {
      try {
        if (entry.mediaVideoTransceiver) {
          await entry.mediaVideoTransceiver.sender.replaceTrack(videoTrack);
          entry.mediaVideoTransceiver.direction = videoTrack ? 'sendrecv' : 'recvonly';
        }
        if (entry.mediaAudioTransceiver) {
          await entry.mediaAudioTransceiver.sender.replaceTrack(audioTrack);
          entry.mediaAudioTransceiver.direction = audioTrack ? 'sendrecv' : 'recvonly';
        }
        if (videoTrack) {
          await tuneVideoSender(entry.pc, fps, resolution);
        }
      } catch {
        // Ignore individual peer update errors
      }
    }
  }, []);

  // Connect Mic + Socket
  useEffect(() => {
    let active = true;
    let speakInterval: number | null = null;
    let pingInterval: number | null = null;

    const init = async () => {
      // Fetch ICE/TURN config and acquire microphone in parallel
      const [iceConfig] = await Promise.all([
        fetchIceServers(),
        (async () => {
          try {
            const session = await createMicSession(
              inputProfileRef.current,
              selectedMicIdRef.current || undefined
            );
            if (!active) {
              session.cleanup();
              return;
            }
            micSessionRef.current = session;
            const initTrack = session.outputStream.getAudioTracks()[0];
            if (initTrack) {
              initTrack.enabled = !mutedRef.current && !deafenedRef.current;
            }

            let lastSpeaking = false;
            let lastVadTick = 0;
            speakInterval = window.setInterval(() => {
              if (!micSessionRef.current) return;
              const track = micSessionRef.current.outputStream.getAudioTracks()[0];
              const isMutedOrOff = mutedRef.current || deafenedRef.current || !track?.enabled;

              if (isMutedOrOff && !showAudioMenuRef.current) {
                if (lastSpeaking) {
                  lastSpeaking = false;
                  setSelfSpeaking(false);
                  socketRef.current?.emit('update-status', { speaking: false });
                }
                return;
              }

              const now = Date.now();
              const minIntervalMs =
                document.hidden && !pttEnabledRef.current && noiseGateRef.current === 0
                  ? 250
                  : fpsModeRef.current
                    ? 100
                    : 60;
              if (now - lastVadTick < minIntervalMs) return;
              lastVadTick = now;

              const level = micSessionRef.current.getLevel();
              if (showAudioMenuRef.current && !document.hidden) {
                setMicLevel(level);
              }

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
                !isMutedOrOff && gateOpen && level > Math.max(12, noiseGateRef.current);
              if (isSpeaking !== lastSpeaking) {
                lastSpeaking = isSpeaking;
                setSelfSpeaking(isSpeaking);
                socketRef.current?.emit('update-status', { speaking: isSpeaking });
              }
            }, 60);
          } catch {
            // Listen-only fallback (handled by recvonly voice transceiver)
          }
        })(),
      ]);

      if (!active) return;
      iceServersRef.current = iceConfig.iceServers;
      setHasTurnRelay(iceConfig.hasTurn);

      const token = getStoredSessionToken();
      const socket = io(SERVER_URL, {
        transports: ['websocket', 'polling'],
        withCredentials: true,
        auth: token ? { token } : undefined,
      });
      socketRef.current = socket;

      socket.on('connect', () => {
        setConnected(true);
        setRoomErrorNotice(null);
        socket.emit('join-room', {
          roomId: currentRoomIdRef.current,
          userName: userNameRef.current,
          userId: serverUserIdRef.current,
          avatarUrl: avatarUrlRef.current,
          roomName: initialRoomNameRef.current,
          password: passwordRef.current,
          muted: mutedRef.current,
          deafened: deafenedRef.current,
        });
      });

      socket.on('disconnect', () => {
        setConnected(false);
        resetAllPeers();
      });

      socket.on('room-closed', () => {
        resetAllPeers();
        onLeaveRef.current();
      });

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
          sfu?: SfuConfig;
        }) => {
          setAuthPrompt(null);
          setAuthPasswordInput('');
          setRoomErrorNotice(null);
          selfIdRef.current = data.selfId;
          setSelfId(data.selfId);
          currentRoomIdRef.current = data.roomId;
          setCurrentRoomId(data.roomId);
          if (data.roomName) setRoomName(data.roomName);
          if (typeof data.hasPassword === 'boolean') setHasPassword(data.hasPassword);
          if (data.hostId) setHostId(data.hostId);
          if (data.sfu) sfuConfigRef.current = data.sfu;
          setParticipants(data.participants);
          participantIdsRef.current = new Set(data.participants.map((p) => p.id));

          // Reset any stale peer connections before creating fresh mesh (e.g. after reconnect)
          resetAllPeers();
          if (data.messages) setMessages(data.messages);
          if (sfxEnabledRef.current) sfx.join();

          // Create peers with explicit transceivers (Perfect Negotiation avoids glare)
          data.participants.forEach((p) => {
            ensurePeer(p.id);
            if (p.sharing) {
              socket.emit('webrtc-request-renegotiate', { to: p.id });
            }
          });
          if (
            sfuConfigRef.current.enabled &&
            data.participants.length + 1 >= sfuConfigRef.current.threshold
          ) {
            ensureLiveKitSession();
          }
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

      socket.on('room-error', (data: { code?: string; error?: string; message?: string }) => {
        const msg = data?.error || data?.message || 'Não foi possível atualizar a sala.';
        setEditSaving(false);
        setEditError(msg);
        if (data?.code === 'ROOM_FULL') {
          setRoomErrorNotice(msg);
        }
      });

      socket.on('user-joined', (participant: Participant) => {
        participantIdsRef.current.add(participant.id);
        setParticipants((prev) => {
          const next = prev.some((p) => p.id === participant.id) ? prev : [...prev, participant];
          if (
            sfuConfigRef.current.enabled &&
            next.length + 1 >= sfuConfigRef.current.threshold
          ) {
            ensureLiveKitSession();
          }
          return next;
        });
        if (sfxEnabledRef.current) sfx.join();
        if (selfIdRef.current) {
          ensurePeer(participant.id);
        }
        if (shareStreamRef.current) {
          for (const pc of peersRef.current.values()) {
            tuneVideoSender(pc, streamSettingsRef.current.fps, streamSettingsRef.current.resolution);
          }
        }
      });

      socket.on('user-left', ({ id }: { id: string }) => {
        participantIdsRef.current.delete(id);
        setParticipants((prev) => prev.filter((p) => p.id !== id));
        if (sfxEnabledRef.current) sfx.leave();
        destroyPeer(id);
        if (shareStreamRef.current) {
          for (const pc of peersRef.current.values()) {
            tuneVideoSender(pc, streamSettingsRef.current.fps, streamSettingsRef.current.resolution);
          }
        }
      });

      socket.on('user-status-updated', (updated: Participant) => {
        setParticipants((prev) =>
          prev.map((p) => (p.id === updated.id ? { ...p, ...updated } : p))
        );
        if (!updated.sharing) {
          setRemoteVideoStreams((prev) => {
            if (!(updated.id in prev)) return prev;
            const next = { ...prev };
            delete next[updated.id];
            return next;
          });
          setRemoteMediaAudioStreams((prev) => {
            if (!(updated.id in prev)) return prev;
            const next = { ...prev };
            delete next[updated.id];
            return next;
          });
          setRemoteSubtitles((prev) => {
            if (!(updated.id in prev)) return prev;
            const next = { ...prev };
            delete next[updated.id];
            return next;
          });
          setSelectedVideoPeerId((curr) => (curr === updated.id ? null : curr));
        } else {
          // If the remote peer started sharing and we don't receive video within 700ms, request sync
          window.setTimeout(() => {
            setRemoteVideoStreams((curr) => {
              if (!curr[updated.id]) {
                socket.emit('webrtc-request-renegotiate', { to: updated.id });
              }
              return curr;
            });
          }, 700);
        }
      });

      socket.on('chat-message', (msg: ChatMessage) => {
        setMessages((prev) => [...prev, msg]);
        if (!chatOpenRef.current && msg.senderId !== socket.id) {
          setUnreadCount((c) => c + 1);
          if (sfxEnabledRef.current) sfx.message();
        }
      });

      // W3C Perfect Negotiation: handle incoming offers with explicit rollback + transceiver binding + ICE queue flush
      socket.on('webrtc-offer', async ({ from, offer }) => {
        if (!from || !participantIdsRef.current.has(from) || !offer) return;
        const entry = ensurePeer(from);
        const { pc } = entry;
        try {
          const readyForOffer =
            !entry.makingOffer &&
            (pc.signalingState === 'stable' || entry.isSettingRemoteAnswerPending);
          const offerCollision = !readyForOffer;

          entry.ignoreOffer = !entry.polite && offerCollision;
          if (entry.ignoreOffer) {
            return;
          }

          if (offerCollision && pc.signalingState !== 'stable') {
            await pc.setLocalDescription({ type: 'rollback' });
          }

          await pc.setRemoteDescription(new RTCSessionDescription(offer));
          // Bind local mic & share tracks onto the exact 3 transceivers from the offer before createAnswer()
          await bindLocalTracksToTransceivers(entry);
          await flushPendingIceCandidates(entry);

          const hasStereoMedia = Boolean(
            shareStreamRef.current?.getAudioTracks().length ||
              (typeof offer?.sdp === 'string' && offer.sdp.includes('stereo=1'))
          );
          const answer = await pc.createAnswer();
          if (answer.sdp) answer.sdp = tuneOpusSdp(answer.sdp, { stereoMedia: hasStereoMedia });
          await pc.setLocalDescription(answer);
          if (pc.localDescription) {
            socket.emit('webrtc-answer', {
              to: from,
              answer: {
                type: pc.localDescription.type,
                sdp: pc.localDescription.sdp,
              },
            });
          }
        } catch {
          // Ignore transient signaling races
        }
      });

      socket.on('webrtc-answer', async ({ from, answer }) => {
        if (!from || !participantIdsRef.current.has(from) || !answer) return;
        const entry = peerEntriesRef.current.get(from);
        if (!entry) return;
        const { pc } = entry;
        if (pc.signalingState !== 'have-local-offer') return;

        entry.isSettingRemoteAnswerPending = true;
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(answer));
          await flushPendingIceCandidates(entry);
        } catch {
          // Ignore invalid state
        } finally {
          entry.isSettingRemoteAnswerPending = false;
        }
      });

      socket.on('webrtc-ice-candidate', async ({ from, candidate }) => {
        if (!from || !participantIdsRef.current.has(from) || !candidate) return;
        const entry = peerEntriesRef.current.get(from);
        if (!entry) return;
        const { pc } = entry;
        try {
          if (!pc.remoteDescription) {
            if (entry.pendingIceCandidates.length < 100) {
              entry.pendingIceCandidates.push(candidate);
            }
            return;
          }
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch {
          if (!entry.ignoreOffer) {
            // Ignore late/stale candidate errors
          }
        }
      });

      socket.on('webrtc-request-renegotiate', async ({ from }) => {
        if (!from || !participantIdsRef.current.has(from) || !shareStreamRef.current) return;
        const entry = ensurePeer(from);
        try {
          await bindLocalTracksToTransceivers(entry);
          if (shareStreamRef.current.getVideoTracks()[0]) {
            await tuneVideoSender(
              entry.pc,
              streamSettingsRef.current.fps,
              streamSettingsRef.current.resolution
            );
          }
          if (entry.pc.signalingState === 'stable' && (!entry.polite || entry.pc.remoteDescription)) {
            entry.makingOffer = true;
            try {
              const offer = await entry.pc.createOffer();
              const hasStereoMedia = Boolean(shareStreamRef.current?.getAudioTracks().length);
              if (offer.sdp) offer.sdp = tuneOpusSdp(offer.sdp, { stereoMedia: hasStereoMedia });
              await entry.pc.setLocalDescription(offer);
              if (entry.pc.localDescription) {
                socket.emit('webrtc-offer', {
                  to: from,
                  offer: {
                    type: entry.pc.localDescription.type,
                    sdp: entry.pc.localDescription.sdp,
                  },
                });
              }
            } finally {
              entry.makingOffer = false;
            }
          }
        } catch {
          // Ignore glare
        }
      });

      pingInterval = window.setInterval(() => {
        if (!socket.connected || document.hidden) return;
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
      livekitSessionRef.current?.disconnect();
      livekitSessionRef.current = null;
      setSfuActive(false);
      socketRef.current?.emit('leave-room');
      socketRef.current?.disconnect();
      resetAllPeers();
      participantIdsRef.current.clear();
      micSessionRef.current?.cleanup();
      micSessionRef.current = null;
      shareStreamRef.current?.getTracks().forEach((t) => t.stop());
      shareStreamRef.current = null;
    };
  }, [ensurePeer, bindLocalTracksToTransceivers, destroyPeer, resetAllPeers, ensureLiveKitSession]);

  // Hot-swap microphone without tearing down the call or unmuting a muted user
  const prevMicIdRef = useRef<string | undefined>(selectedMicId);
  useEffect(() => {
    if (prevMicIdRef.current === selectedMicId) return;
    prevMicIdRef.current = selectedMicId;

    let cancelled = false;
    (async () => {
      try {
        const newSession = await createMicSession(
          inputProfileRef.current,
          selectedMicId || undefined
        );
        if (cancelled) {
          newSession.cleanup();
          return;
        }
        const newTrack = newSession.outputStream.getAudioTracks()[0];
        if (newTrack) {
          newTrack.enabled = !mutedRef.current && !deafenedRef.current;
        }
        const oldSession = micSessionRef.current;
        micSessionRef.current = newSession;

        if (newTrack) {
          for (const entry of peerEntriesRef.current.values()) {
            if (entry.voiceTransceiver) {
              await entry.voiceTransceiver.sender.replaceTrack(newTrack).catch(() => {});
              entry.voiceTransceiver.direction = 'sendrecv';
            }
          }
        }
        oldSession?.cleanup();
      } catch {
        // Keep current mic session on switch failure
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedMicId]);

  const handleSwitchInputProfile = async (nextProfile: InputProfile) => {
    if (nextProfile === inputProfile) return;
    onChangeInputProfile(nextProfile);

    try {
      const nextSession = await createMicSession(nextProfile, selectedMicId || undefined);
      const nextTrack = nextSession.outputStream.getAudioTracks()[0];
      if (nextTrack) {
        nextTrack.enabled = !mutedRef.current && !deafenedRef.current;
      }

      for (const entry of peerEntriesRef.current.values()) {
        if (nextTrack && entry.voiceTransceiver) {
          await entry.voiceTransceiver.sender.replaceTrack(nextTrack).catch(() => {});
          entry.voiceTransceiver.direction = 'sendrecv';
        }
      }

      micSessionRef.current?.cleanup();
      micSessionRef.current = nextSession;
    } catch {
      // Keep previous session if device fails
    }
  };

  const toggleMute = useCallback(() => {
    const nextMuted = !muted;
    const nextDeafened = nextMuted ? deafened : false;
    if (deafened && !nextMuted) {
      setDeafened(false);
    }
    setMuted(nextMuted);

    const track = micSessionRef.current?.outputStream.getAudioTracks()[0];
    if (track) track.enabled = !nextMuted && !nextDeafened;

    socketRef.current?.emit('update-status', {
      muted: nextMuted,
      ...(deafened && !nextMuted ? { deafened: false } : {}),
    });

    if (sfxEnabledRef.current) {
      if (nextMuted) sfx.mute();
      else sfx.unmute();
    }
  }, [muted, deafened]);

  const toggleDeafen = useCallback(() => {
    const nextDeafened = !deafened;
    let nextMuted = muted;

    if (nextDeafened) {
      mutedBeforeDeafenRef.current = muted;
      nextMuted = true;
    } else {
      nextMuted = mutedBeforeDeafenRef.current;
    }

    setDeafened(nextDeafened);
    setMuted(nextMuted);

    const track = micSessionRef.current?.outputStream.getAudioTracks()[0];
    if (track) track.enabled = !nextMuted && !nextDeafened;

    socketRef.current?.emit('update-status', {
      deafened: nextDeafened,
      muted: nextMuted,
    });

    if (sfxEnabledRef.current) {
      if (nextDeafened) sfx.mute();
      else sfx.unmute();
    }
  }, [muted, deafened]);

  useEffect(() => {
    toggleMuteRef.current = toggleMute;
  }, [toggleMute]);

  useEffect(() => {
    toggleDeafenRef.current = toggleDeafen;
  }, [toggleDeafen]);

  // Bind Tauri System Tray actions & Global Shortcuts (Ctrl+Shift+M / Ctrl+Shift+D)
  useEffect(() => {
    const controller = new AbortController();
    let cleanup: (() => void) | null = null;

    bindTauriCallControls(
      {
        onToggleMute: () => toggleMuteRef.current(),
        onToggleDeafen: () => toggleDeafenRef.current(),
      },
      controller.signal
    ).then((fn) => {
      if (controller.signal.aborted) fn();
      else cleanup = fn;
    });

    return () => {
      controller.abort();
      cleanup?.();
    };
  }, []);

  // Poll WebRTC getStats() only when stats popover is open or active video is visible (paused when hidden)
  useEffect(() => {
    const isVideoVisible =
      sharingMode !== null || (remoteVideoStream !== null && watchingRemoteVideo);
    const shouldPoll = showStats || isVideoVisible;
    if (!shouldPoll) return;

    let cancelled = false;
    const sample = async () => {
      if (document.hidden && !showStats) return;
      const next = await collectWebRTCStats(peersRef.current, statsPrevRef.current);
      if (!cancelled) setConnStats(next);
    };

    sample();
    const id = window.setInterval(sample, fpsMode ? 3000 : 2000);
    const onVisibility = () => {
      if (!document.hidden) sample();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [showStats, sharingMode, remoteVideoStream, watchingRemoteVideo, fpsMode]);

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
    broadcastSubtitleCue('');

    if (livekitSessionRef.current) {
      await livekitSessionRef.current.unpublishStream().catch(() => {});
    }

    if (shareStreamRef.current) {
      shareStreamRef.current.onaddtrack = null;
      shareStreamRef.current.getTracks().forEach((t) => t.stop());
      shareStreamRef.current = null;
    }

    await syncShareTracksToAllPeers(null);

    if (localVideoUrlRef.current) {
      URL.revokeObjectURL(localVideoUrlRef.current);
      localVideoUrlRef.current = null;
      setLocalVideoUrl(null);
      setLocalVideoName('');
    }
    if (subtitleUrlRef.current) {
      URL.revokeObjectURL(subtitleUrlRef.current);
      subtitleUrlRef.current = null;
      setSubtitleUrl(null);
    }

    setMediaNotice(null);
    setSharingMode(null);
    socketRef.current?.emit('update-status', { sharing: null });
  }, [broadcastSubtitleCue, syncShareTracksToAllPeers]);

  useEffect(() => {
    stopSharingRef.current = stopSharing;
  }, [stopSharing]);

  const broadcastShareStream = useCallback(
    async (stream: MediaStream, mode: 'screen' | 'video') => {
      shareStreamRef.current = stream;

      if (shouldUseSfuForShare()) {
        const sfu = await ensureLiveKitSession();
        if (sfu) {
          const { fps, resolution } = streamSettingsRef.current;
          const maxBitrate =
            resolution === '1080p'
              ? fps === 60
                ? 6_000_000
                : 4_000_000
              : fps === 60
                ? 3_500_000
                : 2_000_000;
          try {
            await sfu.publishStream(stream, maxBitrate, fps);
            setSharingMode(mode);
            socketRef.current?.emit('update-status', { sharing: mode });
            return;
          } catch {
            // Fall back to P2P if SFU publish fails
          }
        }
      }

      stream.onaddtrack = () => {
        if (shareStreamRef.current === stream) {
          syncShareTracksToAllPeers(stream).catch(() => {});
        }
      };
      setSharingMode(mode);
      socketRef.current?.emit('update-status', { sharing: mode });
      await syncShareTracksToAllPeers(stream);
    },
    [syncShareTracksToAllPeers, ensureLiveKitSession]
  );

  const startScreenShare = async (config?: ScreenShareConfig) => {
    setShowQualityMenu(false);
    setMediaNotice(null);

    const activeResolution = config?.resolution ?? streamSettings.resolution;
    const activeFps = config?.fps ?? streamSettings.fps;
    const activeSurface = config?.surface ?? 'monitor';
    const shareAudio = config?.shareAudio ?? true;

    const height = activeResolution === '1080p' ? 1080 : 720;
    const width = activeResolution === '1080p' ? 1920 : 1280;

    try {
      // systemAudio and selfBrowserSurface MUST be at the root of DisplayMediaStreamOptions
      const displayOptions = {
        video: {
          width: { ideal: width },
          height: { ideal: height },
          frameRate: { ideal: activeFps, max: activeFps },
          displaySurface: activeSurface,
        },
        audio: shareAudio
          ? {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            }
          : false,
        ...(shareAudio ? { systemAudio: 'include' } : {}),
        selfBrowserSurface: 'exclude',
      } as DisplayMediaStreamOptions;

      const stream = await navigator.mediaDevices.getDisplayMedia(displayOptions);

      // Only stop previous share AFTER picker succeeds so cancelling keeps current share alive
      if (sharingMode) {
        await stopSharingRef.current();
      }

      setStreamSettings({ resolution: activeResolution, fps: activeFps });
      streamSettingsRef.current = { resolution: activeResolution, fps: activeFps };

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        await videoTrack
          .applyConstraints({
            width: { ideal: width },
            height: { ideal: height },
            frameRate: { ideal: activeFps, max: activeFps },
          })
          .catch(() => {});
        videoTrack.onended = () => {
          stopSharingRef.current().catch(() => {});
        };
      }

      await broadcastShareStream(stream, 'screen');
    } catch {
      // User cancelled picker or permission denied
    }
  };

  useEffect(() => {
    if (sharingMode === 'screen' && localScreenVideoRef.current && shareStreamRef.current) {
      localScreenVideoRef.current.srcObject = shareStreamRef.current;
    }
  }, [sharingMode]);

  useEffect(() => {
    const el = remoteVideoRef.current;
    if (el && remoteVideoStream && watchingRemoteVideo) {
      if (el.srcObject !== remoteVideoStream.stream) {
        el.srcObject = remoteVideoStream.stream;
      }
      el.play().catch(() => {});
    }
  }, [remoteVideoStream, watchingRemoteVideo]);

  // Listen to host's <video> TextTrack cues and broadcast active subtitles via RTCDataChannel
  useEffect(() => {
    if (sharingMode !== 'video' || !subtitleUrl) {
      broadcastSubtitleCue('');
      return;
    }
    const videoEl = localFileVideoRef.current;
    if (!videoEl) return;

    let activeTrack: TextTrack | null = null;
    const handleCueChange = () => {
      if (!activeTrack) return;
      const cues = activeTrack.activeCues;
      if (!cues || cues.length === 0) {
        broadcastSubtitleCue('');
        return;
      }
      const lines: string[] = [];
      for (let i = 0; i < cues.length; i++) {
        const cue = cues[i] as VTTCue;
        if (cue && typeof cue.text === 'string' && cue.text.trim()) {
          lines.push(cue.text.trim());
        }
      }
      broadcastSubtitleCue(lines.join('\n'));
    };

    const bindTracks = () => {
      const tracks = videoEl.textTracks;
      if (!tracks || tracks.length === 0) return;
      const target = tracks[tracks.length - 1];
      if (activeTrack && activeTrack !== target) {
        activeTrack.oncuechange = null;
      }
      activeTrack = target;
      activeTrack.mode = 'showing';
      activeTrack.oncuechange = handleCueChange;
      handleCueChange();
    };

    const onAddTrack = () => bindTracks();
    videoEl.textTracks.addEventListener?.('addtrack', onAddTrack);
    const bindTimer = window.setTimeout(bindTracks, 120);
    bindTracks();

    return () => {
      window.clearTimeout(bindTimer);
      videoEl.textTracks.removeEventListener?.('addtrack', onAddTrack);
      if (activeTrack) {
        activeTrack.oncuechange = null;
      }
      broadcastSubtitleCue('');
    };
  }, [sharingMode, subtitleUrl, broadcastSubtitleCue]);

  const handleLocalFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (sharingMode) await stopSharing();
    setMediaNotice(null);

    const url = URL.createObjectURL(file);
    setLocalVideoUrl(url);
    setLocalVideoName(file.name);
    setSharingMode('video');
  };

  const handleLocalVideoReady = async () => {
    const videoEl = localFileVideoRef.current as
      | (HTMLVideoElement & {
          captureStream?: () => MediaStream;
          mozCaptureStream?: () => MediaStream;
        })
      | null;
    if (!videoEl) return;

    applySinkIdSafe(videoEl, selectedOutputId);

    if (shareStreamRef.current) return;

    const captureFn = videoEl.captureStream || videoEl.mozCaptureStream;
    if (!captureFn) {
      setMediaNotice(
        'Este navegador não suporta transmissão direta de arquivo local (captureStream indisponível).'
      );
      return;
    }

    try {
      const stream = captureFn.call(videoEl);
      if (stream.getTracks().length === 0) {
        // Wait for tracks to arrive on play/addtrack
        stream.onaddtrack = () => {
          if (!shareStreamRef.current && stream.getTracks().length > 0) {
            broadcastShareStream(stream, 'video').catch(() => {});
          }
        };
        return;
      }
      await broadcastShareStream(stream, 'video');
    } catch {
      setMediaNotice('Não foi possível capturar o stream deste vídeo.');
    }
  };

  const handleSubtitleSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const { vttUrl } = await parseSubtitleFile(file);
      if (subtitleUrlRef.current) {
        URL.revokeObjectURL(subtitleUrlRef.current);
      }
      setMediaNotice(null);
      setSubtitleUrl(vttUrl);
    } catch (err) {
      setMediaNotice(
        err instanceof Error ? err.message : 'Não foi possível carregar o arquivo de legenda.'
      );
    }
  };

  const handleSendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    if (serverContext) {
      serverContext.onSendMessage(text);
    } else {
      socketRef.current?.emit('chat-message', { text });
    }
    setChatInput('');
  };

  const handleCopyCode = () => {
    const textToCopy = serverContext ? serverContext.inviteLink : currentRoomId;
    navigator.clipboard?.writeText(textToCopy);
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
      userId: serverUserIdRef.current,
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

  const handleLeaveCall = useCallback(() => {
    if (sfxEnabledRef.current) sfx.leave();
    onLeave();
  }, [onLeave]);

  useEffect(() => {
    onVoiceStateChange?.({ muted, deafened, sharing: sharingMode });
  }, [muted, deafened, sharingMode, onVoiceStateChange]);

  useEffect(() => {
    if (!voiceControlsRef) return;
    voiceControlsRef.current = {
      toggleMute: () => toggleMuteRef.current(),
      toggleDeafen: () => toggleDeafenRef.current(),
      toggleScreenShare: () => {
        if (sharingMode === 'screen') {
          stopSharing();
        } else {
          setShowQualityMenu(true);
        }
      },
      leave: handleLeaveCall,
    };
    return () => {
      voiceControlsRef.current = null;
    };
  });

  const showRemoteStage = Boolean(remoteVideoStream && watchingRemoteVideo);
  const hasActiveStage = sharingMode !== null || showRemoteStage;
  const pingColor =
    pingMs === null
      ? 'bg-zinc-500'
      : pingMs < 60
      ? 'bg-emerald-500'
      : pingMs < 130
      ? 'bg-amber-400'
      : 'bg-[#FF3B30]';

  const totalCount = participants.length + 1;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--kave-bg)] text-[var(--kave-text)] select-none">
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

      {/* Remote Voice Audio Players (isolated from media/stream audio) */}
      {Object.entries(remoteVoiceStreams).map(([peerId, stream]) => {
        const peer = participants.find((p) => p.id === peerId);
        const volKey = peer ? volStorageKey(peer.name) : peerId;
        const vol = volumes[volKey] ?? volumes[peerId] ?? 100;
        return (
          <RemoteAudio
            key={`voice:${peerId}`}
            stream={stream}
            volume={vol}
            deafened={deafened}
            outputDeviceId={selectedOutputId}
            onAutoplayBlocked={() => setAutoplayBlocked(true)}
          />
        );
      })}

      {/* Remote Media/Stream Audio Players (independent volume + silenced when not watching) */}
      {Object.entries(remoteMediaAudioStreams).map(([peerId, stream]) => {
        const isAudible =
          !deafened && watchingRemoteVideo && activeVideoPeerId === peerId;
        return (
          <RemoteAudio
            key={`media:${peerId}`}
            stream={stream}
            volume={mediaVolume}
            deafened={!isAudible}
            outputDeviceId={selectedOutputId}
            onAutoplayBlocked={() => setAutoplayBlocked(true)}
          />
        );
      })}

      {/* Autoplay unlock / Room Error / Media Notice banners */}
      {autoplayBlocked && (
        <div className="flex items-center justify-between gap-3 bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 text-xs text-amber-200">
          <span>O navegador pausou o áudio automaticamente. Clique para liberar o som da chamada.</span>
          <button
            type="button"
            onClick={() => {
              resumeSharedRemoteAudioContext().then(() => setAutoplayBlocked(false));
            }}
            className="shrink-0 rounded-lg bg-amber-500 px-3 py-1 text-xs font-semibold text-black hover:bg-amber-400 cursor-pointer"
          >
            Ativar Áudio
          </button>
        </div>
      )}
      {(roomErrorNotice || mediaNotice) && (
        <div className="flex items-center justify-between gap-3 bg-rose-500/15 border-b border-rose-500/30 px-4 py-2 text-xs text-rose-200">
          <span>{roomErrorNotice || mediaNotice}</span>
          <button
            type="button"
            onClick={() => {
              setRoomErrorNotice(null);
              setMediaNotice(null);
            }}
            className="shrink-0 rounded p-0.5 text-rose-300 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Slim OLED Top Header */}
      <header className="relative flex h-13 shrink-0 items-center justify-between border-b border-[var(--kave-border-subtle)] bg-[var(--kave-sidebar)] px-3 sm:px-4">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          {onOpenMobileNav && (
            <button
              type="button"
              onClick={onOpenMobileNav}
              title="Abrir navegação"
              className="flex md:hidden h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--kave-muted)] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>
          )}
          {!serverContext && (
            <>
              <KaveWordmark size="sm" />
              <div className="h-4 w-px bg-white/[0.08]" />
            </>
          )}

          {/* Room Name + Lock + Code/Invite Copy Pill */}
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="max-w-[200px] truncate text-xs font-semibold text-[var(--kave-text)]"
              title={serverContext ? `${serverContext.serverName} • ${serverContext.voiceChannelName}` : roomName}
            >
              {serverContext ? serverContext.voiceChannelName : roomName}
            </span>
            {hasPassword && (
              <span
                title="Protegido por senha"
                className="flex items-center text-[var(--kave-secondary)]"
              >
                <Lock className="h-3.5 w-3.5" />
              </span>
            )}
            <button
              onClick={handleCopyCode}
              className="flex items-center gap-2 rounded-lg border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-2.5 py-1 text-xs font-mono text-[var(--kave-text)] hover:border-[var(--kave-border)] transition-colors cursor-pointer shrink-0"
              title={serverContext ? 'Copiar link de convite do servidor' : 'Copiar código da sala'}
            >
              <span>{serverContext ? 'Convite' : currentRoomId}</span>
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-zinc-500" />
              )}
            </button>
            {!serverContext && hostId && hostId === selfId && (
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
                  ? 'border-[var(--kave-border)] bg-[var(--kave-surface)]'
                  : 'border-transparent hover:border-[var(--kave-border-subtle)] hover:bg-[var(--kave-surface)]'
              }`}
              title="Abrir monitor de conexão e WebRTC"
            >
              <span className={`h-2 w-2 rounded-full ${connected ? pingColor : 'bg-amber-500'}`} />
              {!connected && <span className="text-zinc-400">Conectando...</span>}
              {connected && pingMs !== null && (
                <span className="font-mono text-[var(--kave-muted)]">{pingMs}ms</span>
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
                  <div className="flex items-center justify-between text-zinc-400">
                    <span>Relay TURN</span>
                    <span className={`font-mono ${hasTurnRelay ? 'text-emerald-400' : 'text-zinc-400'}`}>
                      {hasTurnRelay ? 'Ativo' : 'STUN P2P'}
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
            {sfuActive && (
              <span
                title="LiveKit SFU ativo para calls grandes (6–10 pessoas)"
                className="ml-1 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-300"
              >
                SFU
              </span>
            )}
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
                <UserAvatar
                  name={userName}
                  avatarUrl={avatarUrl}
                  sizeClass="h-7 w-7 text-xs"
                  className={selfSpeaking && !muted ? 'ring-2 ring-emerald-400' : ''}
                />
                <span className="max-w-[110px] truncate text-xs font-medium text-zinc-100">
                  {userName} <span className="text-zinc-500">(você)</span>
                </span>
                {muted && <MicOff className="h-3.5 w-3.5 text-[#FF3B30]" />}
                {deafened && <HeadphoneOff className="h-3.5 w-3.5 text-[#FF3B30]" />}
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
                      <UserAvatar
                        name={p.name}
                        avatarUrl={p.avatarUrl}
                        sizeClass="h-7 w-7 text-xs"
                        className={p.speaking && !p.muted ? 'ring-2 ring-emerald-400' : ''}
                      />
                      <span className="max-w-[110px] truncate text-xs font-medium text-zinc-100">
                        {p.name}
                      </span>
                      {p.muted && <MicOff className="h-3.5 w-3.5 text-[#FF3B30]" />}
                      {p.deafened && <HeadphoneOff className="h-3.5 w-3.5 text-[#FF3B30]" />}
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
                  muted={deafened}
                  onLoadedMetadata={handleLocalVideoReady}
                  onCanPlay={handleLocalVideoReady}
                  onPlaying={handleLocalVideoReady}
                  onError={() =>
                    setMediaNotice(
                      'Não foi possível reproduzir este arquivo de vídeo (codec incompatível, ex.: AC-3/DTS/HEVC 10-bit).'
                    )
                  }
                  className="h-full w-full object-contain"
                >
                  {subtitleUrl && (
                    <track
                      key={subtitleUrl}
                      label="Legenda"
                      kind="subtitles"
                      src={subtitleUrl}
                      default
                    />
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
                    {subtitleUrl ? 'Trocar Legenda' : 'Legenda'}
                  </button>
                </div>
              </div>
            ) : showRemoteStage && remoteVideoStream ? (
              <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-2xl border border-white/[0.08] bg-black">
                <video
                  ref={(el) => {
                    remoteVideoRef.current = el;
                    if (el && el.srcObject !== remoteVideoStream.stream) {
                      el.srcObject = remoteVideoStream.stream;
                      el.play().catch(() => {});
                    }
                  }}
                  autoPlay
                  playsInline
                  muted
                  className="h-full w-full object-contain"
                />

                {/* Top-left controls: Stop watching + multi-stream switcher */}
                <div className="absolute top-3 left-3 z-20 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setWatchingRemoteVideo(false)}
                    className="flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-black/80 px-3 py-1.5 text-xs font-medium text-white hover:bg-[#ef4444] hover:border-transparent transition-colors cursor-pointer"
                    title="Ocultar e silenciar transmissão"
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                    Parar de ver
                  </button>
                  {remoteVideoPeerIds.length > 1 &&
                    remoteVideoPeerIds.map((pid) => {
                      const peerName =
                        participants.find((p) => p.id === pid)?.name || 'Transmissão';
                      const active = pid === activeVideoPeerId;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => setSelectedVideoPeerId(pid)}
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                            active
                              ? 'border-indigo-400/60 bg-indigo-500/30 text-white'
                              : 'border-white/[0.1] bg-black/80 text-zinc-300 hover:text-white'
                          }`}
                        >
                          {peerName}
                        </button>
                      );
                    })}
                </div>

                {/* Top-right stats */}
                {connStats?.videoInbound && connStats.videoInbound.height > 0 && (
                  <div className="pointer-events-none absolute top-3 right-3 rounded-full border border-white/[0.1] bg-black/80 px-3 py-1 font-mono text-[11px] text-zinc-300">
                    {connStats.videoInbound.height}p • {connStats.videoInbound.fps}fps •{' '}
                    {formatBitrate(connStats.videoInbound.bitrateKbps)}
                  </div>
                )}

                {/* Remote Subtitle Overlay (synced via RTCDataChannel) */}
                {showRemoteSubtitles &&
                  activeVideoPeerId &&
                  remoteSubtitles[activeVideoPeerId] && (
                    <div className="pointer-events-none absolute bottom-16 left-1/2 z-20 max-w-[85%] -translate-x-1/2 rounded-lg bg-black/75 px-4 py-1.5 text-center font-medium text-white shadow-lg whitespace-pre-line">
                      <span
                        className={
                          subtitleSize === 'sm'
                            ? 'text-sm leading-snug'
                            : subtitleSize === 'lg'
                            ? 'text-2xl leading-snug'
                            : 'text-lg leading-snug'
                        }
                      >
                        {remoteSubtitles[activeVideoPeerId]}
                      </span>
                    </div>
                  )}

                {/* Bottom-right independent Media Volume + Subtitle controls */}
                <div className="absolute bottom-3 right-3 z-20 flex items-center gap-2 rounded-full border border-white/[0.12] bg-black/85 px-3 py-1.5 text-xs text-zinc-200">
                  <Volume2 className="h-3.5 w-3.5 text-indigo-300 shrink-0" />
                  <span className="hidden sm:inline text-[11px] text-zinc-400">Mídia</span>
                  <input
                    type="range"
                    min={0}
                    max={200}
                    value={mediaVolume}
                    onChange={(e) => setMediaVolume(Number(e.target.value))}
                    title="Volume independente da transmissão (0%–200%)"
                    className="h-1.5 w-20 accent-indigo-500 cursor-pointer"
                  />
                  <span className="w-9 text-right font-mono text-[10px] text-zinc-400">
                    {mediaVolume}%
                  </span>
                  <div className="h-3.5 w-px bg-white/[0.12]" />
                  <button
                    type="button"
                    onClick={() => setShowRemoteSubtitles((v) => !v)}
                    className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                      showRemoteSubtitles
                        ? 'bg-indigo-500/25 text-indigo-200'
                        : 'text-zinc-500 hover:text-zinc-300'
                    }`}
                    title="Mostrar/ocultar legendas"
                  >
                    <Subtitles className="h-3.5 w-3.5" />
                    CC
                  </button>
                  {showRemoteSubtitles && (
                    <button
                      type="button"
                      onClick={() =>
                        setSubtitleSize((s) => (s === 'sm' ? 'md' : s === 'md' ? 'lg' : 'sm'))
                      }
                      className="rounded-full bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 hover:bg-white/[0.16] cursor-pointer"
                      title="Alterar tamanho da legenda"
                    >
                      {subtitleSize === 'sm' ? 'P' : subtitleSize === 'lg' ? 'G' : 'M'}
                    </button>
                  )}
                </div>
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
                    className={`relative flex flex-col items-center justify-center rounded-2xl border bg-[var(--kave-surface)] p-7 ${
                      selfSpeaking && !muted
                        ? 'border-[#23a55a]'
                        : 'border-[var(--kave-border-subtle)]'
                    }`}
                  >
                    <UserAvatar
                      name={userName}
                      avatarUrl={avatarUrl}
                      sizeClass="h-18 w-18 text-xl"
                      className={`mb-4 ${
                        selfSpeaking && !muted
                          ? 'ring-2 ring-emerald-400 ring-offset-4 ring-offset-[var(--kave-surface)]'
                          : ''
                      }`}
                    />
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-white">
                      <span className="truncate max-w-[160px]">{userName}</span>
                      {muted && <MicOff className="h-3.5 w-3.5 shrink-0 text-[#FF3B30]" />}
                      {deafened && <HeadphoneOff className="h-3.5 w-3.5 shrink-0 text-[#FF3B30]" />}
                    </div>
                  </div>

                  {/* Remote Participant Cards */}
                  {participants.map((p) => {
                    const vKey = volStorageKey(p.name);
                    const vol = volumes[vKey] ?? volumes[p.id] ?? 100;
                    return (
                      <div
                        key={p.id}
                        className={`relative flex flex-col items-center justify-center rounded-2xl border bg-[var(--kave-surface)] p-7 ${
                          p.speaking && !p.muted
                            ? 'border-[#23a55a]'
                            : 'border-[var(--kave-border-subtle)]'
                        }`}
                      >
                        <UserAvatar
                          name={p.name}
                          avatarUrl={p.avatarUrl}
                          sizeClass="h-18 w-18 text-xl"
                          className={`mb-4 ${
                            p.speaking && !p.muted
                              ? 'ring-2 ring-emerald-400 ring-offset-4 ring-offset-[var(--kave-surface)]'
                              : ''
                          }`}
                        />
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-white">
                          <span className="truncate max-w-[160px]">{p.name}</span>
                          {p.muted && <MicOff className="h-3.5 w-3.5 shrink-0 text-[#FF3B30]" />}
                          {p.deafened && (
                            <HeadphoneOff className="h-3.5 w-3.5 shrink-0 text-[#FF3B30]" />
                          )}
                        </div>

                        {(p.sharing || Boolean(remoteVideoStreams[p.id])) && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedVideoPeerId(p.id);
                              setWatchingRemoteVideo(true);
                              if (!remoteVideoStreams[p.id]) {
                                socketRef.current?.emit('webrtc-request-renegotiate', {
                                  to: p.id,
                                });
                              }
                            }}
                            className="mt-2.5 flex items-center gap-1.5 rounded-full bg-[#10b981]/15 px-3 py-1 text-[11px] font-semibold text-[#10b981] hover:bg-[#10b981] hover:text-black transition-colors cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Ver transmissão
                          </button>
                        )}

                        {/* Individual Volume Slider (0% - 200% boost) */}
                        <div className="mt-4 flex w-full max-w-[190px] items-center gap-2 rounded-lg bg-[var(--kave-bg)] px-2.5 py-1.5 border border-[var(--kave-border-subtle)]">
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

                {participants.length === 0 && !serverContext && (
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

            <ScreenShareModal
              isOpen={showQualityMenu}
              initialSettings={streamSettings}
              onClose={() => setShowQualityMenu(false)}
              onStartShare={(cfg) => startScreenShare(cfg)}
            />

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

            <div className="flex items-center gap-1.5 max-w-[calc(100vw-1rem)] overflow-x-auto no-scrollbar rounded-full border border-[var(--kave-border)] bg-[var(--kave-surface)] px-2.5 sm:px-3 py-2 shadow-xl">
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
                    ? 'bg-[#FF3B30] text-white hover:bg-[#E02E24]'
                    : 'bg-[var(--kave-surface-hover)] text-[var(--kave-text)] hover:bg-[#343844]'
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
                    ? 'bg-[#FF3B30] text-white hover:bg-[#E02E24]'
                    : 'bg-[var(--kave-surface-hover)] text-[var(--kave-text)] hover:bg-[#343844]'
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
                    ? 'bg-[#2b3058] text-[#c7d2fe] border border-[#43497a]'
                    : 'bg-[var(--kave-surface-hover)] text-[var(--kave-text)] hover:bg-[#343844]'
                }`}
              >
                <SlidersHorizontal className="h-4 w-4" />
              </button>

              <div className="mx-1 h-5 w-px bg-[var(--kave-border-subtle)]" />

              {/* Input Profile Quick Switch */}
              <div className="flex items-center rounded-full bg-[var(--kave-bg)] p-0.5 border border-[var(--kave-border-subtle)]">
                <button
                  onClick={() => handleSwitchInputProfile('voice-isolation')}
                  title="Isolamento de Voz"
                  className={`flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    inputProfile === 'voice-isolation'
                      ? 'bg-[#2b3058] text-[#c7d2fe]'
                      : 'text-[var(--kave-muted)] hover:text-[var(--kave-text)]'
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
                      ? 'bg-[var(--kave-surface-hover)] text-white'
                      : 'text-[var(--kave-muted)] hover:text-[var(--kave-text)]'
                  }`}
                >
                  Normal
                </button>
              </div>

              <div className="mx-1 h-5 w-px bg-[var(--kave-border-subtle)]" />

              {/* Screen Share */}
              {sharingMode === 'screen' ? (
                <button
                  onClick={stopSharing}
                  title="Parar transmissão"
                  className="flex h-10 items-center gap-1.5 rounded-full bg-[#3d2e18] px-3.5 text-xs font-medium text-[#fde68a] border border-[#6e5225] hover:bg-[#4d3a1f] transition-colors cursor-pointer"
                >
                  <MonitorOff className="h-4 w-4" />
                  Parar
                </button>
              ) : (
                <button
                  onClick={() => setShowQualityMenu((v) => !v)}
                  title="Compartilhar Tela"
                  className="flex h-10 items-center gap-1.5 rounded-full bg-[var(--kave-surface-hover)] px-3.5 text-xs font-medium text-[var(--kave-text)] hover:bg-[#343844] transition-colors cursor-pointer"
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
                  className="flex h-10 items-center gap-1.5 rounded-full bg-[#2b3058] px-3.5 text-xs font-medium text-[#c7d2fe] border border-[#43497a] hover:bg-[#343a6b] transition-colors cursor-pointer"
                >
                  <Film className="h-4 w-4" />
                  Fechar
                </button>
              ) : (
                <button
                  onClick={() => fileInputRef.current?.click()}
                  title="Abrir vídeo do computador (.mkv, .mp4)"
                  className="flex h-10 items-center gap-1.5 rounded-full bg-[var(--kave-surface-hover)] px-3.5 text-xs font-medium text-[var(--kave-text)] hover:bg-[#343844] transition-colors cursor-pointer"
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
                    ? 'bg-[#2b3058] text-[#c7d2fe] border border-[#43497a]'
                    : 'bg-[var(--kave-surface-hover)] text-[var(--kave-text)] hover:bg-[#343844]'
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
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[#FF3B30] text-white hover:bg-[#E02E24] transition-colors cursor-pointer"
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
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                  <MessageSquare className="h-3.5 w-3.5 text-indigo-400" />
                  {serverContext ? `#${serverContext.textChannelName}` : 'Chat da Sala'}
                </div>
                {serverContext && (
                  <p className="mt-0.5 text-[10px] text-zinc-500">
                    Apagado quando todos saírem da voz
                  </p>
                )}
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
              {displayedMessages.length === 0 ? (
                <p className="py-8 text-center text-xs text-zinc-600">
                  Nenhuma mensagem ainda.
                </p>
              ) : (
                displayedMessages.map((msg) => {
                  const isSelf =
                    msg.senderId === selfId ||
                    Boolean(serverContext && msg.senderId === serverContext.userId);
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
                className="flex-1 rounded-[3px] border border-white/[0.08] bg-black px-3 py-2 text-xs text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#090a0c]/95 p-4">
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#090a0c]/90 p-4"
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
