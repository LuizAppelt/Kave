import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { Lock } from 'lucide-react';
import { HomeView } from './components/HomeView';
import { RoomView, type VoiceControlsBridge } from './components/RoomView';
import { ServerRail } from './components/ServerRail';
import { ServerActionModal } from './components/ServerActionModal';
import { UserSettingsModal } from './components/UserSettingsModal';
import { KaveSplashScreen } from './components/KaveSplashScreen';
import { OnboardingTour } from './components/OnboardingTour';
import { LoginScreen } from './components/LoginScreen';
import type { TypingUser } from './components/TypingIndicator';
import {
  completeOnboardingOnServer,
  fetchAuthMe,
  getStoredSessionToken,
  logoutFromServer,
  type AuthUser,
} from './lib/auth';
import {
  ServerChannelSidebar,
  ServerMembersSidebar,
  ServerSettingsModal,
  ServerTextChannel,
} from './components/ServerView';
import { CallSidebarDrawer } from './components/CallSidebarDrawer';
import { applyThemeToDocument } from './lib/theme';
import {
  buildInviteLink,
  clearLegacyUnscopedSocialStorage,
  emitWithAck,
  extractInviteCode,
  getOrCreateUserId,
  loadConversations,
  loadEmail,
  loadFriendRequests,
  loadFriends,
  loadServers,
  makeDmConversationId,
  makeGroupConversationId,
  MAX_MESSAGES_PER_CONVERSATION,
  saveConversations,
  saveEmail,
  saveFriendRequests,
  saveFriends,
  saveServers,
  SERVER_URL,
} from './lib/social';
import {
  DEFAULT_CUSTOM_THEME,
  type ChatMessage,
  type Conversation,
  type CustomThemeColors,
  type DirectMessage,
  type FixedServer,
  type FriendRequest,
  type InputProfile,
  type Participant,
  type PublicUser,
  type RecentRoom,
  type ThemeId,
  type UserProfile,
} from './types';

const VALID_THEMES: ThemeId[] = ['cyber-nocturne', 'obsidian', 'ember', 'echo', 'custom'];

const DEFAULT_RECENT_ROOMS: RecentRoom[] = [
  { id: 'SQUAD1', label: 'Squad', lastJoined: Date.now() - 3600_000 },
  { id: 'FILME1', label: 'Noite de Filme', lastJoined: Date.now() - 7200_000 },
];

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function sanitizeRoomCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 16);
}

function sortRecentRooms(rooms: RecentRoom[]): RecentRoom[] {
  return [...rooms].sort((a, b) => {
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    return b.lastJoined - a.lastJoined;
  });
}

export default function App() {
  const [fallbackUserId] = useState<string>(() => getOrCreateUserId());
  const [authLoading, setAuthLoading] = useState(true);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);
  const [googleDesktopClientId, setGoogleDesktopClientId] = useState<string | null>(null);

  const userId = authUser?.id || fallbackUserId;
  const [userName, setUserName] = useState<string>(
    () => localStorage.getItem('kave_name') || 'Convidado'
  );
  const [userEmail, setUserEmail] = useState<string>(() => loadEmail());
  const [inputProfile, setInputProfile] = useState<InputProfile>(
    () => (localStorage.getItem('kave_profile') as InputProfile) || 'voice-isolation'
  );
  const [selectedMicId, setSelectedMicId] = useState<string>(
    () => localStorage.getItem('kave_mic') || ''
  );
  const [selectedOutputId, setSelectedOutputId] = useState<string>(
    () => localStorage.getItem('kave_output') || ''
  );
  const [fpsMode, setFpsMode] = useState<boolean>(
    () => localStorage.getItem('kave_fps') === '1'
  );
  const [sfxEnabled, setSfxEnabled] = useState<boolean>(
    () => localStorage.getItem('kave_sfx') !== '0'
  );
  const [theme, setTheme] = useState<ThemeId>(() => {
    const saved = localStorage.getItem('kave_theme') as ThemeId | null;
    return saved && VALID_THEMES.includes(saved) ? saved : 'cyber-nocturne';
  });
  const [customTheme, setCustomTheme] = useState<CustomThemeColors>(() => {
    try {
      const saved = localStorage.getItem('kave_custom_theme');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.primary && parsed?.secondary && parsed?.tertiary) {
          return parsed;
        }
      }
    } catch {
      // ignore invalid JSON
    }
    return DEFAULT_CUSTOM_THEME;
  });
  const [recentRooms, setRecentRooms] = useState<RecentRoom[]>(() => {
    try {
      const saved = localStorage.getItem('kave_rooms');
      return sortRecentRooms(saved ? JSON.parse(saved) : DEFAULT_RECENT_ROOMS);
    } catch {
      return sortRecentRooms(DEFAULT_RECENT_ROOMS);
    }
  });

  // Social state (strictly scoped per authenticated userId)
  const [friends, setFriends] = useState<PublicUser[]>([]);
  const [friendRequests, setFriendRequests] = useState<FriendRequest[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [activeRoomConfig, setActiveRoomConfig] = useState<{
    id: string;
    name?: string;
    password?: string;
  } | null>(null);
  const [roomSessionKey, setRoomSessionKey] = useState(0);

  // Fixed Servers state (strictly scoped to authenticated user + invite-only)
  const [servers, setServers] = useState<FixedServer[]>([]);
  const [serverTypingUsers, setServerTypingUsers] = useState<Record<string, TypingUser[]>>({});
  const [dmTypingUsers, setDmTypingUsers] = useState<Record<string, TypingUser[]>>({});
  const [activeServerId, setActiveServerId] = useState<string | null>(null);
  const [voiceServerId, setVoiceServerId] = useState<string | null>(null);
  const [serverActiveChannel, setServerActiveChannel] = useState<'text' | 'voice'>('text');
  const [showServerMembers, setShowServerMembers] = useState<boolean>(
    () => (typeof window !== 'undefined' ? window.innerWidth >= 768 : true)
  );
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [showServerActionModal, setShowServerActionModal] = useState(false);
  const [showServerSettingsModal, setShowServerSettingsModal] = useState(false);
  const [showUserSettingsModal, setShowUserSettingsModal] = useState(false);
  const [showSplash, setShowSplash] = useState(true);
  const tutorialStorageKey = `kave_tutorial_v1_${userId}`;
  const [showTutorial, setShowTutorial] = useState<boolean>(false);
  const [serverMessages, setServerMessages] = useState<Record<string, ChatMessage[]>>({});
  const [serverVoiceParticipants, setServerVoiceParticipants] = useState<
    Record<string, Participant[]>
  >({});
  const [serverMembers, setServerMembers] = useState<Record<string, PublicUser[]>>({});
  const [serverClearedNotice, setServerClearedNotice] = useState<Record<string, string | null>>({});
  const [serverVoiceSessionKey, setServerVoiceSessionKey] = useState(0);
  const [voiceLiveState, setVoiceLiveState] = useState<{
    muted: boolean;
    deafened: boolean;
    sharing: null | 'screen' | 'video';
  }>({ muted: false, deafened: false, sharing: null });
  const voiceControlsRef = useRef<VoiceControlsBridge | null>(null);
  const [pendingServerAuth, setPendingServerAuth] = useState<{
    inviteCode: string;
    serverName: string;
    wrongPassword?: boolean;
  } | null>(null);
  const [serverAuthPassword, setServerAuthPassword] = useState('');

  const userProfile = useMemo<UserProfile>(
    () => ({
      id: userId,
      name: authUser ? userName.trim() || authUser.name : userName.trim() || 'Convidado',
      email: userEmail.trim().toLowerCase(),
      avatarUrl: authUser?.avatar_url || undefined,
    }),
    [userId, userName, userEmail, authUser]
  );

  // Restore Google session on app startup
  useEffect(() => {
    let active = true;
    clearLegacyUnscopedSocialStorage();
    fetchAuthMe().then(({ user, googleClientId: cid, googleDesktopClientId: dcid }) => {
      if (!active) return;
      setGoogleClientId(cid);
      setGoogleDesktopClientId(dcid);
      if (user) {
        setAuthUser(user);
        setUserName(user.name);
        setUserEmail(user.email);
        setServers(loadServers(user.id));
        setFriends(loadFriends(user.id));
        setFriendRequests(loadFriendRequests(user.id));
        setConversations(loadConversations(user.id));
        const localDone = localStorage.getItem(`kave_tutorial_v1_${user.id}`) === '1';
        setShowTutorial(!user.onboarding_completed && !localDone);
      }
      setAuthLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleAuthenticated = useCallback((user: AuthUser) => {
    setAuthUser(user);
    setUserName(user.name);
    setUserEmail(user.email);
    setServers(loadServers(user.id));
    setFriends(loadFriends(user.id));
    setFriendRequests(loadFriendRequests(user.id));
    setConversations(loadConversations(user.id));
    const localDone = localStorage.getItem(`kave_tutorial_v1_${user.id}`) === '1';
    setShowTutorial(!user.onboarding_completed && !localDone);
  }, []);

  const handleLogout = useCallback(async () => {
    socialSocketRef.current?.disconnect();
    socialSocketRef.current = null;
    try {
      (window as unknown as { google?: { accounts?: { id?: { disableAutoSelect?: () => void } } } })
        .google?.accounts?.id?.disableAutoSelect?.();
    } catch {
      // ignore GSI opt-out errors
    }
    await logoutFromServer();
    clearLegacyUnscopedSocialStorage();
    setAuthUser(null);
    setUserName('');
    setUserEmail('');
    setFriends([]);
    setFriendRequests([]);
    setConversations([]);
    setServers([]);
    setServerMessages({});
    setServerMembers({});
    setServerVoiceParticipants({});
    setServerTypingUsers({});
    setDmTypingUsers({});
    setServerClearedNotice({});
    setPendingServerAuth(null);
    setActiveServerId(null);
    setActiveConversationId(null);
    setActiveRoomConfig(null);
    setVoiceServerId(null);
    setShowTutorial(false);
  }, []);

  const socialSocketRef = useRef<Socket | null>(null);
  const activeConversationIdRef = useRef<string | null>(activeConversationId);
  const userProfileRef = useRef<UserProfile>(userProfile);
  const friendsRef = useRef<PublicUser[]>(friends);
  const serversRef = useRef<FixedServer[]>(servers);
  const pendingUrlInviteRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('invite')
      : null
  );

  useEffect(() => {
    activeConversationIdRef.current = activeConversationId;
  }, [activeConversationId]);

  useEffect(() => {
    userProfileRef.current = userProfile;
  }, [userProfile]);

  useEffect(() => {
    friendsRef.current = friends;
  }, [friends]);

  useEffect(() => {
    serversRef.current = servers;
    if (authUser?.id) {
      saveServers(servers, authUser.id);
    }
  }, [servers, authUser?.id]);

  useEffect(() => {
    localStorage.setItem('kave_name', userName);
  }, [userName]);

  useEffect(() => {
    saveEmail(userEmail);
  }, [userEmail]);

  useEffect(() => {
    localStorage.setItem('kave_profile', inputProfile);
  }, [inputProfile]);

  useEffect(() => {
    localStorage.setItem('kave_mic', selectedMicId);
  }, [selectedMicId]);

  useEffect(() => {
    localStorage.setItem('kave_output', selectedOutputId);
  }, [selectedOutputId]);

  useEffect(() => {
    localStorage.setItem('kave_fps', fpsMode ? '1' : '0');
    document.documentElement.classList.toggle('fps-mode', fpsMode);
  }, [fpsMode]);

  useEffect(() => {
    localStorage.setItem('kave_sfx', sfxEnabled ? '1' : '0');
  }, [sfxEnabled]);

  useEffect(() => {
    localStorage.setItem('kave_theme', theme);
    localStorage.setItem('kave_custom_theme', JSON.stringify(customTheme));
    applyThemeToDocument(theme, customTheme);
  }, [theme, customTheme]);

  useEffect(() => {
    localStorage.setItem('kave_rooms', JSON.stringify(recentRooms));
  }, [recentRooms]);

  useEffect(() => {
    if (authUser?.id) saveFriends(friends, authUser.id);
  }, [friends, authUser?.id]);

  useEffect(() => {
    if (authUser?.id) saveFriendRequests(friendRequests, authUser.id);
  }, [friendRequests, authUser?.id]);

  useEffect(() => {
    if (authUser?.id) saveConversations(conversations, authUser.id);
  }, [conversations, authUser?.id]);

  const upsertFriendAndDm = useCallback(
    (friend: PublicUser) => {
      if (!friend || !friend.id || friend.id === userId) return;
      setFriends((prev) => {
        const idx = prev.findIndex((f) => f.id === friend.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx], ...friend };
          return next;
        }
        return [friend, ...prev];
      });
      const dmId = makeDmConversationId(userId, friend.id);
      setConversations((prev) => {
        if (prev.some((c) => c.id === dmId)) return prev;
        const newConv: Conversation = {
          id: dmId,
          type: 'dm',
          name: friend.name,
          members: [friend],
          messages: [],
          unread: 0,
          lastMessageAt: Date.now(),
        };
        return [newConv, ...prev];
      });
    },
    [userId]
  );

  const upsertServer = useCallback((srv: FixedServer) => {
    setServers((prev) => {
      const idx = prev.findIndex((s) => s.id === srv.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], ...srv };
        return next;
      }
      return [srv, ...prev];
    });
  }, []);

  const joinServerByInviteRef = useRef<
    (
      inviteInput: string,
      password?: string
    ) => Promise<{
      ok: boolean;
      error?: string;
      authRequired?: boolean;
      wrongPassword?: boolean;
      serverPreview?: { id: string; name: string; inviteCode: string };
    }>
  >(async () => ({ ok: false }));

  // Persistent Socket.IO social & server connection (only after authentication)
  useEffect(() => {
    if (authLoading || !authUser?.id) return;

    const token = getStoredSessionToken();
    const socket = io(SERVER_URL, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      withCredentials: true,
      auth: token ? { token } : undefined,
    });
    socialSocketRef.current = socket;

    const registerSelf = () => {
      const profile = userProfileRef.current;
      socket.emit('social:register', {
        id: profile.id,
        name: profile.name,
        email: profile.email,
        avatarUrl: profile.avatarUrl,
      });

      if (profile.id) {
        socket.emit(
          'server:sync-list',
          { userId: profile.id },
          (res?: { ok?: boolean; servers?: FixedServer[] }) => {
            if (res?.ok && Array.isArray(res.servers)) {
              setServers(res.servers);
            }
          }
        );
      }

      if (pendingUrlInviteRef.current) {
        const rawInvite = pendingUrlInviteRef.current;
        pendingUrlInviteRef.current = null;
        if (typeof window !== 'undefined' && window.history?.replaceState) {
          const cleanUrl = window.location.pathname + window.location.hash;
          window.history.replaceState({}, document.title, cleanUrl);
        }
        joinServerByInviteRef.current(rawInvite);
      }
    };

    socket.on('connect', registerSelf);

    socket.on(
      'server:chat-message',
      (payload: { serverId: string; message: ChatMessage }) => {
        if (!payload?.serverId || !payload?.message?.id) return;
        setServerMessages((prev) => {
          const list = prev[payload.serverId] || [];
          if (list.some((m) => m.id === payload.message.id)) return prev;
          return {
            ...prev,
            [payload.serverId]: [...list, payload.message].slice(-200),
          };
        });
        setServerClearedNotice((prev) =>
          prev[payload.serverId] ? { ...prev, [payload.serverId]: null } : prev
        );
        setServerTypingUsers((prev) => {
          const list = prev[payload.serverId];
          if (!list || !list.some((u) => u.userId === payload.message.senderId)) return prev;
          return {
            ...prev,
            [payload.serverId]: list.filter((u) => u.userId !== payload.message.senderId),
          };
        });
      }
    );

    socket.on(
      'server:typing',
      (payload: {
        serverId: string;
        userId: string;
        userName: string;
        avatarUrl?: string;
        isTyping: boolean;
      }) => {
        if (!payload?.serverId || !payload?.userId) return;
        if (payload.userId === userProfileRef.current.id) return;
        setServerTypingUsers((prev) => {
          const list = prev[payload.serverId] || [];
          const filtered = list.filter((u) => u.userId !== payload.userId);
          if (!payload.isTyping) {
            return filtered.length === list.length ? prev : { ...prev, [payload.serverId]: filtered };
          }
          return {
            ...prev,
            [payload.serverId]: [
              ...filtered,
              {
                userId: payload.userId,
                userName: payload.userName,
                avatarUrl: payload.avatarUrl,
              },
            ],
          };
        });
      }
    );

    socket.on(
      'dm:typing',
      (payload: {
        conversationId: string;
        userId: string;
        userName: string;
        avatarUrl?: string;
        isTyping: boolean;
      }) => {
        if (!payload?.conversationId || !payload?.userId) return;
        if (payload.userId === userProfileRef.current.id) return;
        setDmTypingUsers((prev) => {
          const list = prev[payload.conversationId] || [];
          const filtered = list.filter((u) => u.userId !== payload.userId);
          if (!payload.isTyping) {
            return filtered.length === list.length
              ? prev
              : { ...prev, [payload.conversationId]: filtered };
          }
          return {
            ...prev,
            [payload.conversationId]: [
              ...filtered,
              {
                userId: payload.userId,
                userName: payload.userName,
                avatarUrl: payload.avatarUrl,
              },
            ],
          };
        });
      }
    );

    socket.on('server:messages-cleared', (payload: { serverId: string }) => {
      if (!payload?.serverId) return;
      setServerMessages((prev) => ({
        ...prev,
        [payload.serverId]: [],
      }));
      setServerClearedNotice((prev) => ({
        ...prev,
        [payload.serverId]:
          'Todos os usuários desconectaram da voz — as mensagens foram apagadas.',
      }));
    });

    socket.on(
      'server:voice-state',
      (payload: { serverId: string; participants: Participant[] }) => {
        if (!payload?.serverId) return;
        const list = Array.isArray(payload.participants) ? payload.participants : [];
        setServerVoiceParticipants((prev) => ({
          ...prev,
          [payload.serverId]: list,
        }));
        setServers((prev) =>
          prev.map((s) =>
            s.id === payload.serverId ? { ...s, voiceCount: list.length } : s
          )
        );
      }
    );

    socket.on(
      'server:voice-count',
      (payload: { serverId: string; voiceCount: number }) => {
        if (!payload?.serverId) return;
        setServers((prev) =>
          prev.map((s) =>
            s.id === payload.serverId ? { ...s, voiceCount: payload.voiceCount } : s
          )
        );
      }
    );

    socket.on('server:updated', (payload: { server: FixedServer }) => {
      if (!payload?.server?.id) return;
      upsertServer(payload.server);
    });

    socket.on(
      'server:members-updated',
      (payload: { serverId: string; members: PublicUser[] }) => {
        if (!payload?.serverId) return;
        setServerMembers((prev) => ({
          ...prev,
          [payload.serverId]: Array.isArray(payload.members) ? payload.members : [],
        }));
      }
    );

    socket.on('server:deleted', (payload: { serverId: string }) => {
      if (!payload?.serverId) return;
      setServers((prev) => prev.filter((s) => s.id !== payload.serverId));
      setActiveServerId((curr) => (curr === payload.serverId ? null : curr));
      setVoiceServerId((curr) => (curr === payload.serverId ? null : curr));
    });

    const handleModerationRemoval = (
      payload: { serverId: string; serverName?: string; reason?: string },
      banned: boolean
    ) => {
      if (!payload?.serverId) return;
      setServers((prev) => prev.filter((s) => s.id !== payload.serverId));
      setActiveServerId((curr) => (curr === payload.serverId ? null : curr));
      setVoiceServerId((curr) => (curr === payload.serverId ? null : curr));
      const label = payload.serverName || 'o servidor';
      const reasonSuffix = payload.reason ? ` Motivo: ${payload.reason}` : '';
      window.alert(
        banned
          ? `Você foi banido de ${label}.${reasonSuffix}`
          : `Você foi expulso de ${label}.${reasonSuffix}`
      );
    };

    socket.on('server:kicked', (payload: { serverId: string; serverName?: string; reason?: string }) => {
      handleModerationRemoval(payload, false);
    });

    socket.on('server:banned', (payload: { serverId: string; serverName?: string; reason?: string }) => {
      handleModerationRemoval(payload, true);
    });

    socket.on(
      'social:presence',
      (payload: { userId?: string; id?: string; online: boolean; lastSeen?: number }) => {
        const targetId = payload.userId || payload.id;
        if (!targetId) return;
        setFriends((prev) =>
          prev.map((f) =>
            f.id === targetId
              ? { ...f, online: payload.online, lastSeen: payload.lastSeen ?? f.lastSeen }
              : f
          )
        );
        setConversations((prev) =>
          prev.map((c) => ({
            ...c,
            members: c.members.map((m) =>
              m.id === targetId
                ? { ...m, online: payload.online, lastSeen: payload.lastSeen ?? m.lastSeen }
                : m
            ),
          }))
        );
      }
    );

    socket.on('friend:request-received', (req: FriendRequest) => {
      if (!req?.id || !req?.from?.id) return;
      setFriendRequests((prev) => {
        if (prev.some((r) => r.id === req.id || r.from.id === req.from.id)) return prev;
        return [req, ...prev];
      });
    });

    socket.on('friend:accepted', (payload: { friend?: PublicUser } | PublicUser) => {
      const friend =
        payload && 'friend' in payload && payload.friend
          ? payload.friend
          : (payload as PublicUser);
      if (!friend?.id) return;
      upsertFriendAndDm(friend);
      setFriendRequests((prev) => prev.filter((r) => r.from.id !== friend.id));
    });

    socket.on(
      'group:created',
      (payload: {
        id: string;
        name: string;
        members?: PublicUser[];
        createdAt?: number;
        timestamp?: number;
      }) => {
        if (!payload?.id) return;
        setConversations((prev) => {
          if (prev.some((c) => c.id === payload.id)) return prev;
          const newGroup: Conversation = {
            id: payload.id,
            type: 'group',
            name: payload.name || 'Grupo',
            members: Array.isArray(payload.members) ? payload.members : [],
            messages: [],
            unread: 0,
            lastMessageAt: payload.createdAt || payload.timestamp || Date.now(),
          };
          return [newGroup, ...prev];
        });
      }
    );

    socket.on(
      'dm:message',
      (
        rawPayload:
          | DirectMessage
          | {
              message?: DirectMessage;
              conversationType?: 'dm' | 'group';
              conversationName?: string;
              sender?: PublicUser;
              members?: PublicUser[];
            }
      ) => {
        const msg: DirectMessage | undefined =
          rawPayload && 'message' in rawPayload && rawPayload.message
            ? rawPayload.message
            : (rawPayload as DirectMessage);
        if (!msg?.id || !msg?.conversationId) return;

        const isViewing = activeConversationIdRef.current === msg.conversationId;
        const isOwn = msg.senderId === userProfileRef.current.id;
        const senderMeta =
          rawPayload && 'sender' in rawPayload ? rawPayload.sender : undefined;
        const payloadMembers =
          rawPayload && 'members' in rawPayload && Array.isArray(rawPayload.members)
            ? rawPayload.members
            : undefined;
        const payloadConvType =
          rawPayload && 'conversationType' in rawPayload
            ? rawPayload.conversationType
            : undefined;
        const payloadConvName =
          rawPayload && 'conversationName' in rawPayload
            ? rawPayload.conversationName
            : undefined;

        setDmTypingUsers((prev) => {
          const list = prev[msg.conversationId];
          if (!list || !list.some((u) => u.userId === msg.senderId)) return prev;
          return {
            ...prev,
            [msg.conversationId]: list.filter((u) => u.userId !== msg.senderId),
          };
        });

        setConversations((prev) => {
          const idx = prev.findIndex((c) => c.id === msg.conversationId);
          if (idx >= 0) {
            const existing = prev[idx];
            if (existing.messages.some((m) => m.id === msg.id)) return prev;
            const nextMessages = [...existing.messages, msg].slice(-MAX_MESSAGES_PER_CONVERSATION);
            const updated: Conversation = {
              ...existing,
              messages: nextMessages,
              lastMessageAt: msg.timestamp,
              unread: isViewing || isOwn ? existing.unread : existing.unread + 1,
            };
            const rest = prev.filter((_, i) => i !== idx);
            return [updated, ...rest];
          }

          // Conversation not yet in local list — create it
          const knownFriend = friendsRef.current.find((f) => f.id === msg.senderId);
          const fallbackMember: PublicUser = knownFriend ||
            senderMeta || {
              id: msg.senderId,
              name: msg.senderName || 'Usuário',
              online: true,
            };
          const isGroup =
            payloadConvType === 'group' || msg.conversationId.startsWith('grp:');
          const created: Conversation = {
            id: msg.conversationId,
            type: isGroup ? 'group' : 'dm',
            name: isGroup
              ? payloadConvName || 'Grupo'
              : fallbackMember.name,
            members:
              payloadMembers && payloadMembers.length > 0
                ? payloadMembers
                : [fallbackMember],
            messages: [msg],
            unread: isViewing || isOwn ? 0 : 1,
            lastMessageAt: msg.timestamp,
          };
          return [created, ...prev];
        });
      }
    );

    return () => {
      socket.disconnect();
      socialSocketRef.current = null;
    };
  }, [authLoading, authUser?.id, upsertFriendAndDm, upsertServer]);

  // Re-register & sync user's invited servers whenever userProfile changes
  useEffect(() => {
    const socket = socialSocketRef.current;
    if (socket && socket.connected) {
      socket.emit('social:register', {
        id: userProfile.id,
        name: userProfile.name,
        email: userProfile.email,
        avatarUrl: userProfile.avatarUrl,
      });
      if (authUser?.id) {
        socket.emit(
          'server:sync-list',
          { userId: authUser.id },
          (res?: { ok?: boolean; servers?: FixedServer[] }) => {
            if (res?.ok && Array.isArray(res.servers)) {
              setServers(res.servers);
            }
          }
        );
      }
    }
  }, [userProfile, authUser?.id]);

  const handleJoinRoom = (roomId: string, label?: string, password?: string) => {
    const cleanId = sanitizeRoomCode(roomId);
    if (!cleanId) return;

    // Leave any active server voice channel before opening a standalone room
    if (voiceServerId) {
      setVoiceServerId(null);
      setServerActiveChannel('text');
    }

    const cleanLabel = label?.trim();
    const existingRoom = recentRooms.find((r) => r.id === cleanId);
    const resolvedLabel = cleanLabel || existingRoom?.label || `Sala #${cleanId}`;

    setRecentRooms((prev) => {
      const existing = prev.find((r) => r.id === cleanId);
      const updated: RecentRoom = {
        id: cleanId,
        label: resolvedLabel,
        lastJoined: Date.now(),
        pinned: existing?.pinned,
      };
      const merged = sortRecentRooms([updated, ...prev.filter((r) => r.id !== cleanId)]);
      return merged.slice(0, 12);
    });

    setRoomSessionKey((k) => k + 1);
    setActiveRoomConfig({
      id: cleanId,
      name: resolvedLabel,
      password: password?.trim() || undefined,
    });
  };

  const handleRemoveRecentRoom = (id: string) => {
    setRecentRooms((prev) => prev.filter((r) => r.id !== id));
  };

  const handleTogglePinRoom = (id: string) => {
    setRecentRooms((prev) =>
      sortRecentRooms(
        prev.map((r) => (r.id === id ? { ...r, pinned: !r.pinned } : r))
      )
    );
  };

  const handleEditRecentRoom = (oldId: string, newId: string, newLabel: string) => {
    const cleanNewId = sanitizeRoomCode(newId);
    if (!cleanNewId) return;
    const cleanLabel = newLabel.trim() || `Sala #${cleanNewId}`;

    setRecentRooms((prev) => {
      const oldRoom = prev.find((r) => r.id === oldId);
      const existingNew = cleanNewId !== oldId ? prev.find((r) => r.id === cleanNewId) : undefined;
      const updated: RecentRoom = {
        id: cleanNewId,
        label: cleanLabel,
        lastJoined: Math.max(oldRoom?.lastJoined ?? Date.now(), existingNew?.lastJoined ?? 0),
        pinned: Boolean(oldRoom?.pinned || existingNew?.pinned),
      };
      const rest = prev.filter((r) => r.id !== oldId && r.id !== cleanNewId);
      return sortRecentRooms([updated, ...rest]).slice(0, 12);
    });
  };

  const handleRoomMetaUpdated = useCallback((oldId: string, newId: string, newName: string) => {
    const cleanNewId = sanitizeRoomCode(newId);
    if (!cleanNewId) return;
    const cleanName = newName.trim() || `Sala #${cleanNewId}`;

    setActiveRoomConfig((prev) =>
      prev && prev.id === oldId ? { ...prev, id: cleanNewId, name: cleanName } : prev
    );

    setRecentRooms((prev) => {
      const oldRoom = prev.find((r) => r.id === oldId);
      const existingNew = cleanNewId !== oldId ? prev.find((r) => r.id === cleanNewId) : undefined;
      const updated: RecentRoom = {
        id: cleanNewId,
        label: cleanName,
        lastJoined: Date.now(),
        pinned: Boolean(oldRoom?.pinned || existingNew?.pinned),
      };
      const rest = prev.filter((r) => r.id !== oldId && r.id !== cleanNewId);
      return sortRecentRooms([updated, ...rest]).slice(0, 12);
    });
  }, []);

  const handleSearchUsers = useCallback((query: string): Promise<PublicUser[]> => {
    return new Promise((resolve) => {
      const socket = socialSocketRef.current;
      if (!socket || !socket.connected) {
        resolve([]);
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve([]);
        }
      }, 4000);

      socket.emit(
        'social:search',
        { query },
        (res: PublicUser[] | { users?: PublicUser[]; results?: PublicUser[] }) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (Array.isArray(res)) {
            resolve(res);
          } else if (res && Array.isArray(res.results)) {
            resolve(res.results);
          } else if (res && Array.isArray(res.users)) {
            resolve(res.users);
          } else {
            resolve([]);
          }
        }
      );
    });
  }, []);

  const handleSendFriendRequest = useCallback(async (toUserId: string): Promise<boolean> => {
    const ack = await emitWithAck<{ ok?: boolean }>(
      socialSocketRef.current,
      'friend:request',
      { toUserId },
      8000
    );
    if (!ack.ok) return false;
    return ack.data?.ok === true;
  }, []);

  const handleRespondFriendRequest = useCallback(
    (request: FriendRequest, accept: boolean) => {
      const socket = socialSocketRef.current;
      if (socket && socket.connected) {
        socket.emit('friend:respond', {
          requestId: request.id,
          accepted: accept,
          toUserId: request.from.id,
        });
      }
      setFriendRequests((prev) => prev.filter((r) => r.id !== request.id));
      if (accept) {
        upsertFriendAndDm(request.from);
      }
    },
    [upsertFriendAndDm]
  );

  const handleCreateGroup = useCallback(
    (name: string, memberIds: string[]) => {
      const groupId = makeGroupConversationId();
      const selectedFriends = friends.filter((f) => memberIds.includes(f.id));
      const selfPublic: PublicUser = {
        id: userProfile.id,
        name: userProfile.name,
        online: true,
      };
      const allMembers = [selfPublic, ...selectedFriends];
      const allMemberIds = Array.from(new Set([userProfile.id, ...memberIds]));

      const socket = socialSocketRef.current;
      if (socket && socket.connected) {
        socket.emit('group:create', {
          id: groupId,
          name,
          memberIds: allMemberIds,
        });
      }

      const newGroup: Conversation = {
        id: groupId,
        type: 'group',
        name,
        members: allMembers,
        messages: [],
        unread: 0,
        lastMessageAt: Date.now(),
      };
      setConversations((prev) => [newGroup, ...prev]);
      setActiveConversationId(groupId);
    },
    [friends, userProfile]
  );

  const handleSelectConversation = useCallback((convId: string | null) => {
    setActiveConversationId(convId);
    if (!convId) return;
    setConversations((prev) =>
      prev.map((c) => (c.id === convId ? { ...c, unread: 0 } : c))
    );
  }, []);

  const handleOpenDmWithFriend = useCallback(
    (friend: PublicUser) => {
      const dmId = makeDmConversationId(userId, friend.id);
      setConversations((prev) => {
        const existing = prev.find((c) => c.id === dmId);
        if (existing) {
          return prev.map((c) => (c.id === dmId ? { ...c, unread: 0 } : c));
        }
        const created: Conversation = {
          id: dmId,
          type: 'dm',
          name: friend.name,
          members: [friend],
          messages: [],
          unread: 0,
          lastMessageAt: Date.now(),
        };
        return [created, ...prev];
      });
      setActiveConversationId(dmId);
    },
    [userId]
  );

  const handleSendDirectMessage = useCallback(
    (conversationId: string, text: string, imageUrl?: string) => {
      const clean = text.trim();
      if (!clean && !imageUrl) return;

      const msg: DirectMessage = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        conversationId,
        senderId: userProfile.id,
        senderName: userProfile.name,
        text: clean,
        ...(imageUrl ? { imageUrl } : {}),
        timestamp: Date.now(),
      };

      const targetConv = conversations.find((c) => c.id === conversationId);
      const toUserIds = targetConv
        ? targetConv.members.map((m) => m.id).filter((id) => id !== userProfile.id)
        : [];

      setConversations((prev) =>
        prev.map((c) =>
          c.id === conversationId
            ? {
                ...c,
                messages: [...c.messages, msg].slice(-MAX_MESSAGES_PER_CONVERSATION),
                lastMessageAt: msg.timestamp,
              }
            : c
        )
      );

      const socket = socialSocketRef.current;
      if (socket && socket.connected) {
        socket.emit('dm:send', {
          conversationId,
          type: targetConv?.type || 'dm',
          recipientIds: toUserIds,
          text: clean,
          imageUrl,
          conversationName: targetConv?.name || '',
          members: targetConv?.members || [],
        });
      }
    },
    [conversations, userProfile]
  );

  const handleCallInRoom = (conversation: Conversation) => {
    const code = generateRoomCode();
    handleSendDirectMessage(
      conversation.id,
      `Chamei você para uma sala de voz! [SALA:${code}]`
    );
    handleJoinRoom(code, conversation.name);
  };

  // =========================================================================
  // Fixed Servers Handlers
  // =========================================================================

  const handleCreateServer = useCallback(
    async (
      name: string,
      password?: string
    ): Promise<{ ok: boolean; error?: string; server?: FixedServer }> => {
      const ack = await emitWithAck<{
        ok?: boolean;
        error?: string;
        server?: FixedServer;
        messages?: ChatMessage[];
        voiceParticipants?: Participant[];
        members?: PublicUser[];
      }>(
        socialSocketRef.current,
        'server:create',
        {
          name,
          password,
          ownerName: userProfileRef.current.name,
        },
        8000
      );

      if (!ack.ok) {
        return { ok: false, error: ack.error };
      }

      const res = ack.data;
      if (!res?.ok || !res.server) {
        return { ok: false, error: res?.error || 'Erro ao criar servidor.' };
      }
      const srv = res.server;
      upsertServer(srv);
      setServerMessages((prev) => ({
        ...prev,
        [srv.id]: Array.isArray(res.messages) ? res.messages : [],
      }));
      setServerVoiceParticipants((prev) => ({
        ...prev,
        [srv.id]: Array.isArray(res.voiceParticipants) ? res.voiceParticipants : [],
      }));
      setServerMembers((prev) => ({
        ...prev,
        [srv.id]: Array.isArray(res.members) ? res.members : [],
      }));
      setServerClearedNotice((prev) => ({ ...prev, [srv.id]: null }));
      setActiveRoomConfig(null);
      setActiveServerId(srv.id);
      setServerActiveChannel('text');
      return { ok: true, server: srv };
    },
    [upsertServer]
  );

  const handleJoinServerByInvite = useCallback(
    async (
      inviteInput: string,
      password?: string
    ): Promise<{
      ok: boolean;
      error?: string;
      authRequired?: boolean;
      wrongPassword?: boolean;
      serverPreview?: { id: string; name: string; inviteCode: string };
    }> => {
      const inviteCode = extractInviteCode(inviteInput);
      if (!inviteCode) {
        return { ok: false, error: 'Código de convite inválido.' };
      }

      const ack = await emitWithAck<{
        ok?: boolean;
        error?: string;
        authRequired?: boolean;
        wrongPassword?: boolean;
        serverPreview?: { id: string; name: string; inviteCode: string };
        server?: FixedServer;
        messages?: ChatMessage[];
        voiceParticipants?: Participant[];
        members?: PublicUser[];
      }>(
        socialSocketRef.current,
        'server:join-by-invite',
        {
          inviteCode,
          password,
          userName: userProfileRef.current.name,
        },
        8000
      );

      if (!ack.ok) {
        return { ok: false, error: ack.error };
      }

      const res = ack.data;
      if (!res?.ok) {
        if (res?.authRequired && res.serverPreview) {
          setPendingServerAuth({
            inviteCode: res.serverPreview.inviteCode,
            serverName: res.serverPreview.name,
            wrongPassword: Boolean(res.wrongPassword),
          });
          return {
            ok: false,
            authRequired: true,
            wrongPassword: res.wrongPassword,
            serverPreview: res.serverPreview,
          };
        }
        return { ok: false, error: res?.error || 'Convite inválido.' };
      }

      if (res.server) {
        const srv = res.server;
        setPendingServerAuth(null);
        setServerAuthPassword('');
        upsertServer(srv);
        setServerMessages((prev) => ({
          ...prev,
          [srv.id]: Array.isArray(res.messages) ? res.messages : [],
        }));
        setServerVoiceParticipants((prev) => ({
          ...prev,
          [srv.id]: Array.isArray(res.voiceParticipants) ? res.voiceParticipants : [],
        }));
        setServerMembers((prev) => ({
          ...prev,
          [srv.id]: Array.isArray(res.members) ? res.members : [],
        }));
        setServerClearedNotice((prev) => ({ ...prev, [srv.id]: null }));
        setActiveRoomConfig(null);
        setActiveServerId(srv.id);
        setServerActiveChannel('text');
      }
      return { ok: true };
    },
    [upsertServer]
  );

  useEffect(() => {
    joinServerByInviteRef.current = handleJoinServerByInvite;
  }, [handleJoinServerByInvite]);

  const handleOpenServer = useCallback(
    async (srv: FixedServer) => {
      setActiveRoomConfig(null);
      setActiveServerId(srv.id);
      setServerActiveChannel('text');

      const ack = await emitWithAck<{
        ok?: boolean;
        authRequired?: boolean;
        inviteRequired?: boolean;
        error?: string;
        serverPreview?: { id: string; name: string; inviteCode: string };
        server?: FixedServer;
        messages?: ChatMessage[];
        voiceParticipants?: Participant[];
        members?: PublicUser[];
      }>(
        socialSocketRef.current,
        'server:subscribe',
        {
          serverId: srv.id,
          userName: userProfileRef.current.name,
        },
        8000
      );

      if (!ack.ok) return;
      const res = ack.data;

      if (res?.authRequired && res.serverPreview) {
        setPendingServerAuth({
          inviteCode: res.serverPreview.inviteCode,
          serverName: res.serverPreview.name,
        });
        return;
      }

      if (res?.inviteRequired) {
        // User is no longer a member (or server requires fresh invite) — don't leave on blank screen
        setServers((prev) => prev.filter((s) => s.id !== srv.id));
        setActiveServerId((curr) => (curr === srv.id ? null : curr));
        setVoiceServerId((curr) => (curr === srv.id ? null : curr));
        if (srv.inviteCode) {
          setPendingServerAuth({
            inviteCode: srv.inviteCode,
            serverName: srv.name,
          });
        }
        return;
      }

      if (res?.ok && res.server) {
        upsertServer(res.server);
        setServerMessages((prev) => ({
          ...prev,
          [res.server!.id]: Array.isArray(res.messages) ? res.messages : [],
        }));
        setServerVoiceParticipants((prev) => ({
          ...prev,
          [res.server!.id]: Array.isArray(res.voiceParticipants)
            ? res.voiceParticipants
            : [],
        }));
        setServerMembers((prev) => ({
          ...prev,
          [res.server!.id]: Array.isArray(res.members) ? res.members : [],
        }));
      }
    },
    [upsertServer]
  );

  const handleSendServerMessage = useCallback(
    (serverId: string, text: string, imageUrl?: string) => {
      const socket = socialSocketRef.current;
      if (!socket || !socket.connected) return;
      socket.emit('server:chat-send', {
        serverId,
        text,
        imageUrl,
        senderId: userProfileRef.current.id,
        senderName: userProfileRef.current.name,
        senderAvatarUrl: userProfileRef.current.avatarUrl,
      });
    },
    []
  );

  const handleServerTypingChange = useCallback(
    (serverId: string, isTyping: boolean) => {
      const socket = socialSocketRef.current;
      if (!socket || !socket.connected) return;
      socket.emit('server:typing', {
        serverId,
        userId: userProfileRef.current.id,
        userName: userProfileRef.current.name,
        avatarUrl: userProfileRef.current.avatarUrl,
        isTyping,
      });
    },
    []
  );

  const handleDmTypingChange = useCallback(
    (conversationId: string, isTyping: boolean) => {
      const socket = socialSocketRef.current;
      if (!socket || !socket.connected) return;
      const targetConv = conversations.find((c) => c.id === conversationId);
      const toUserIds = targetConv
        ? targetConv.members.map((m) => m.id).filter((id) => id !== userProfileRef.current.id)
        : [];
      if (toUserIds.length === 0) return;
      socket.emit('dm:typing', {
        conversationId,
        toUserIds,
        senderId: userProfileRef.current.id,
        senderName: userProfileRef.current.name,
        avatarUrl: userProfileRef.current.avatarUrl,
        isTyping,
      });
    },
    [conversations]
  );

  const handleUpdateServer = useCallback(
    async (
      serverId: string,
      patch: { name?: string; password?: string; regenerateInvite?: boolean }
    ): Promise<{ ok: boolean; error?: string }> => {
      const ack = await emitWithAck<{ ok?: boolean; error?: string; server?: FixedServer }>(
        socialSocketRef.current,
        'server:update',
        { serverId, ...patch },
        8000
      );
      if (!ack.ok) return { ok: false, error: ack.error };
      if (!ack.data?.ok || !ack.data.server) {
        return { ok: false, error: ack.data?.error || 'Erro ao atualizar.' };
      }
      upsertServer(ack.data.server);
      return { ok: true };
    },
    [upsertServer]
  );

  const handleDeleteServer = useCallback(
    async (serverId: string): Promise<{ ok: boolean; error?: string }> => {
      const ack = await emitWithAck<{ ok?: boolean; error?: string }>(
        socialSocketRef.current,
        'server:delete',
        { serverId },
        8000
      );
      if (!ack.ok) return { ok: false, error: ack.error };
      if (!ack.data?.ok) {
        return { ok: false, error: ack.data?.error || 'Erro ao excluir.' };
      }
      setServers((prev) => prev.filter((s) => s.id !== serverId));
      setActiveServerId((curr) => (curr === serverId ? null : curr));
      setVoiceServerId((curr) => (curr === serverId ? null : curr));
      setShowServerSettingsModal(false);
      return { ok: true };
    },
    []
  );

  const handleLeaveServer = useCallback(
    async (serverId: string): Promise<{ ok: boolean; error?: string }> => {
      const ack = await emitWithAck<{ ok?: boolean; error?: string }>(
        socialSocketRef.current,
        'server:leave',
        { serverId },
        8000
      );
      if (!ack.ok) return { ok: false, error: ack.error };
      if (!ack.data?.ok) {
        return { ok: false, error: ack.data?.error || 'Erro ao sair do servidor.' };
      }
      setServers((prev) => prev.filter((s) => s.id !== serverId));
      setActiveServerId((curr) => (curr === serverId ? null : curr));
      setVoiceServerId((curr) => (curr === serverId ? null : curr));
      setShowServerSettingsModal(false);
      return { ok: true };
    },
    []
  );

  const handleRemoveServerFromList = useCallback((serverId: string) => {
    setServers((prev) => prev.filter((s) => s.id !== serverId));
    setActiveServerId((curr) => (curr === serverId ? null : curr));
  }, []);

  const handleKickServerMember = useCallback(
    async (serverId: string, targetUserId: string): Promise<{ ok: boolean; error?: string }> => {
      const ack = await emitWithAck<{ ok?: boolean; error?: string }>(
        socialSocketRef.current,
        'server:kick',
        { serverId, targetUserId }
      );
      if (!ack.ok) return { ok: false, error: ack.error };
      return { ok: Boolean(ack.data?.ok), error: ack.data?.error };
    },
    []
  );

  const handleBanServerMember = useCallback(
    async (serverId: string, targetUserId: string): Promise<{ ok: boolean; error?: string }> => {
      const ack = await emitWithAck<{ ok?: boolean; error?: string }>(
        socialSocketRef.current,
        'server:ban',
        { serverId, targetUserId }
      );
      if (!ack.ok) return { ok: false, error: ack.error };
      return { ok: Boolean(ack.data?.ok), error: ack.data?.error };
    },
    []
  );

  const handleSubmitServerAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingServerAuth) return;
    await handleJoinServerByInvite(pendingServerAuth.inviteCode, serverAuthPassword);
  };

  const activeServer = activeServerId
    ? servers.find((s) => s.id === activeServerId) || null
    : null;
  const voiceServer = voiceServerId
    ? servers.find((s) => s.id === voiceServerId) || null
    : null;
  const totalDirectUnread =
    conversations.reduce((acc, c) => acc + (c.unread || 0), 0) + friendRequests.length;

  const passwordModal = pendingServerAuth && (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#090a0c]/95 p-4">
      <div className="w-full max-w-sm rounded-2xl border border-[var(--kave-border)] bg-[var(--kave-surface)] p-6 shadow-2xl">
        <div className="mb-4 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--kave-primary-border)] bg-[var(--kave-primary-soft)] text-[var(--kave-primary)]">
            <Lock className="h-5 w-5" />
          </div>
          <h3 className="font-display text-base font-bold text-[var(--kave-text)]">
            Servidor Protegido
          </h3>
          <p className="mt-1 text-xs text-[var(--kave-muted)]">
            <span className="font-semibold text-[var(--kave-text)]">
              {pendingServerAuth.serverName}
            </span>{' '}
            <span className="font-mono">({pendingServerAuth.inviteCode})</span>
          </p>
        </div>

        <form onSubmit={handleSubmitServerAuth} className="space-y-3.5">
          <div>
            <input
              type="password"
              autoFocus
              value={serverAuthPassword}
              onChange={(e) => setServerAuthPassword(e.target.value)}
              placeholder="Digite a senha do servidor"
              maxLength={32}
              className={`w-full rounded-xl border bg-[var(--kave-bg)] px-3.5 py-2.5 text-sm text-[var(--kave-text)] placeholder:text-[var(--kave-muted)] focus:outline-none ${
                pendingServerAuth.wrongPassword
                  ? 'border-rose-500 focus:border-rose-400'
                  : 'border-[var(--kave-border-subtle)] focus:border-[var(--kave-primary)]'
              }`}
            />
            {pendingServerAuth.wrongPassword && (
              <p className="mt-1.5 text-xs font-medium text-rose-400">
                Senha incorreta. Tente novamente.
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setPendingServerAuth(null);
                setServerAuthPassword('');
              }}
              className="flex-1 rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-4 py-2.5 text-xs font-medium text-[var(--kave-muted)] hover:text-[var(--kave-text)] cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!serverAuthPassword.trim()}
              className="flex-1 rounded-xl bg-[var(--kave-primary)] px-4 py-2.5 text-xs font-semibold text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] disabled:opacity-40 cursor-pointer"
            >
              Entrar
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  const activeVoiceControls = useMemo(
    () => ({
      channelName: voiceServer
        ? `${voiceServer.name} / ${voiceServer.voiceChannelName}`
        : 'Voz Geral',
      muted: voiceLiveState.muted,
      deafened: voiceLiveState.deafened,
      sharingScreen: voiceLiveState.sharing === 'screen',
      onToggleMute: () => {
        if (voiceControlsRef.current) {
          voiceControlsRef.current.toggleMute();
        } else {
          setVoiceLiveState((prev) => {
            const nextMuted = !prev.muted;
            return {
              ...prev,
              muted: nextMuted,
              deafened: nextMuted ? prev.deafened : false,
            };
          });
        }
      },
      onToggleDeafen: () => {
        if (voiceControlsRef.current) {
          voiceControlsRef.current.toggleDeafen();
        } else {
          setVoiceLiveState((prev) => {
            const nextDeafened = !prev.deafened;
            return {
              ...prev,
              deafened: nextDeafened,
              muted: nextDeafened ? true : false,
            };
          });
        }
      },
      onToggleScreenShare: () => voiceControlsRef.current?.toggleScreenShare(),
      onLeaveVoice: () => {
        if (voiceControlsRef.current) {
          voiceControlsRef.current.leave();
        } else {
          setVoiceServerId(null);
          setServerActiveChannel('text');
        }
      },
    }),
    [voiceLiveState, voiceServer]
  );

  const isViewingVoiceHere = Boolean(
    activeServer && voiceServer && activeServer.id === voiceServer.id && serverActiveChannel === 'voice'
  );

  if (authLoading) {
    return (
      <div className="h-full w-full bg-[var(--kave-userbar)]">
        {showSplash && (
          <KaveSplashScreen
            fpsMode={fpsMode}
            onFinish={() => setShowSplash(false)}
          />
        )}
      </div>
    );
  }

  if (!authUser) {
    return (
      <>
        <LoginScreen
          googleClientId={googleClientId}
          googleDesktopClientId={googleDesktopClientId}
          onAuthenticated={handleAuthenticated}
        />
        {showSplash && (
          <KaveSplashScreen
            fpsMode={fpsMode}
            onFinish={() => setShowSplash(false)}
          />
        )}
      </>
    );
  }

  if (activeRoomConfig) {
    return (
      <>
        <div className="flex h-full w-full overflow-hidden bg-[var(--kave-bg)]">
          <ServerRail
            servers={servers}
            activeServerId={null}
            unreadDirectCount={totalDirectUnread}
            fpsMode={fpsMode}
            onSelectHome={() => setActiveRoomConfig(null)}
            onSelectServer={(srv) => handleOpenServer(srv)}
            onOpenServerModal={() => setShowServerActionModal(true)}
          />
          <CallSidebarDrawer
            userProfile={userProfile}
            onChangeUserEmail={setUserEmail}
            onJoinRoom={handleJoinRoom}
            servers={servers}
            onOpenServer={handleOpenServer}
            friends={friends}
            friendRequests={friendRequests}
            conversations={conversations}
            activeConversationId={activeConversationId}
            onSelectConversation={handleSelectConversation}
            onOpenDmWithFriend={handleOpenDmWithFriend}
            onSearchUsers={handleSearchUsers}
            onSendFriendRequest={handleSendFriendRequest}
            onRespondFriendRequest={handleRespondFriendRequest}
            onCreateGroup={handleCreateGroup}
            onSendDirectMessage={handleSendDirectMessage}
            onCallInRoom={handleCallInRoom}
          />
          <div className="flex-1 min-w-0 h-full">
            <RoomView
              key={roomSessionKey}
              roomId={activeRoomConfig.id}
              initialRoomName={activeRoomConfig.name}
              initialPassword={activeRoomConfig.password}
              onRoomMetaUpdated={handleRoomMetaUpdated}
              userName={userName || 'Convidado'}
              avatarUrl={userProfile.avatarUrl}
              inputProfile={inputProfile}
              onChangeInputProfile={setInputProfile}
              selectedMicId={selectedMicId}
              selectedOutputId={selectedOutputId}
              fpsMode={fpsMode}
              onToggleFpsMode={() => setFpsMode((v) => !v)}
              sfxEnabled={sfxEnabled}
              onLeave={() => setActiveRoomConfig(null)}
            />
          </div>
        </div>
        <ServerActionModal
          isOpen={showServerActionModal}
          onClose={() => setShowServerActionModal(false)}
          onCreateServer={handleCreateServer}
          onJoinServerByInvite={handleJoinServerByInvite}
        />
        {passwordModal}
      </>
    );
  }

  return (
    <>
      <div className="flex h-full w-full overflow-hidden bg-[var(--kave-bg)]">
        {/* Mobile Drawer Backdrop */}
        {mobileNavOpen && (
          <div
            className="fixed inset-0 z-30 bg-black/60 md:hidden"
            onClick={() => setMobileNavOpen(false)}
          />
        )}

        {/* Column 1: Persistent Server Rail (Drawer on mobile, static on desktop) */}
        <div
          className={`${
            mobileNavOpen ? 'fixed inset-y-0 left-0 z-40 flex' : 'hidden'
          } md:static md:flex shrink-0`}
        >
          <ServerRail
            servers={servers}
            activeServerId={activeServer?.id ?? null}
            unreadDirectCount={totalDirectUnread}
            fpsMode={fpsMode}
            onSelectHome={() => {
              setActiveServerId(null);
              setMobileNavOpen(false);
            }}
            onSelectServer={(srv) => {
              handleOpenServer(srv);
              setMobileNavOpen(false);
            }}
            onOpenServerModal={() => {
              setMobileNavOpen(false);
              setShowServerActionModal(true);
            }}
          />
        </div>

        {/* Column 2: Server Channels Sidebar (when a server is selected) */}
        {activeServer && (
          <ServerChannelSidebar
            server={activeServer}
            userProfile={userProfile}
            userName={userName}
            onChangeUserName={setUserName}
            activeChannel={serverActiveChannel}
            inVoiceHere={voiceServerId === activeServer.id}
            voiceActive={Boolean(voiceServer)}
            voiceControls={activeVoiceControls}
            voiceParticipants={serverVoiceParticipants[activeServer.id] || []}
            mobileNavOpen={mobileNavOpen}
            onSelectTextChannel={() => {
              setServerActiveChannel('text');
              setMobileNavOpen(false);
            }}
            onSelectVoiceChannel={() => {
              if (voiceServerId !== activeServer.id) {
                setServerVoiceSessionKey((k) => k + 1);
                setVoiceServerId(activeServer.id);
                setServerActiveChannel('text');
              } else {
                setServerActiveChannel((curr) => (curr === 'voice' ? 'text' : 'voice'));
              }
              setMobileNavOpen(false);
            }}
            onOpenSettings={() => {
              setMobileNavOpen(false);
              setShowServerSettingsModal(true);
            }}
            onOpenAudioSettings={() => {
              setMobileNavOpen(false);
              setShowUserSettingsModal(true);
            }}
          />
        )}

        {/* Column 3: Main Workspace (Home OR Server Text/Voice) */}
        <div className="flex flex-1 min-w-0 h-full overflow-hidden">
          {!activeServer ? (
            <HomeView
              userProfile={userProfile}
              userName={userName}
              onChangeUserName={setUserName}
              onChangeUserEmail={setUserEmail}
              onJoinRoom={handleJoinRoom}
              onOpenSettingsModal={() => {
                setMobileNavOpen(false);
                setShowUserSettingsModal(true);
              }}
              voiceActive={Boolean(voiceServer)}
              voiceControls={activeVoiceControls}
              friends={friends}
              friendRequests={friendRequests}
              conversations={conversations}
              activeConversationId={activeConversationId}
              onSelectConversation={(id) => {
                handleSelectConversation(id);
                setMobileNavOpen(false);
              }}
              onOpenDmWithFriend={(friend) => {
                handleOpenDmWithFriend(friend);
                setMobileNavOpen(false);
              }}
              onSearchUsers={handleSearchUsers}
              onSendFriendRequest={handleSendFriendRequest}
              onRespondFriendRequest={handleRespondFriendRequest}
              onCreateGroup={handleCreateGroup}
              onSendDirectMessage={handleSendDirectMessage}
              onCallInRoom={handleCallInRoom}
              dmTypingUsers={dmTypingUsers}
              onDmTypingChange={handleDmTypingChange}
              mobileNavOpen={mobileNavOpen}
              onOpenMobileNav={() => setMobileNavOpen(true)}
              onCloseMobileNav={() => setMobileNavOpen(false)}
            />
          ) : (
            !isViewingVoiceHere && (
              <ServerTextChannel
                server={activeServer}
                userId={userProfile.id}
                messages={serverMessages[activeServer.id] || []}
                clearedNotice={serverClearedNotice[activeServer.id] || null}
                fpsMode={fpsMode}
                showMembers={showServerMembers}
                onToggleMembers={() => setShowServerMembers((v) => !v)}
                onOpenMobileNav={() => setMobileNavOpen(true)}
                onDismissClearedNotice={() =>
                  setServerClearedNotice((prev) => ({ ...prev, [activeServer.id]: null }))
                }
                onSendMessage={(text, imageUrl) => handleSendServerMessage(activeServer.id, text, imageUrl)}
                typingUsers={serverTypingUsers[activeServer.id] || []}
                onTypingChange={(isTyping) => handleServerTypingChange(activeServer.id, isTyping)}
              />
            )
          )}

          {/* Persistent Voice Stage (never unmounts when switching to #chat-geral or Home/DMs) */}
          {voiceServer && (
            <div className={isViewingVoiceHere ? 'flex-1 min-w-0 h-full' : 'hidden'}>
              <RoomView
                key={`${voiceServer.id}:${serverVoiceSessionKey}`}
                roomId={voiceServer.voiceRoomId}
                initialRoomName={`${voiceServer.name} • ${voiceServer.voiceChannelName}`}
                userName={userName || 'Convidado'}
                avatarUrl={userProfile.avatarUrl}
                inputProfile={inputProfile}
                onChangeInputProfile={setInputProfile}
                selectedMicId={selectedMicId}
                selectedOutputId={selectedOutputId}
                fpsMode={fpsMode}
                onToggleFpsMode={() => setFpsMode((v) => !v)}
                sfxEnabled={sfxEnabled}
                initialMuted={voiceLiveState.muted}
                initialDeafened={voiceLiveState.deafened}
                onOpenMobileNav={() => setMobileNavOpen(true)}
                onLeave={() => {
                  setVoiceServerId(null);
                  setServerActiveChannel('text');
                  setVoiceLiveState((prev) => ({ ...prev, sharing: null }));
                }}
                onVoiceStateChange={setVoiceLiveState}
                voiceControlsRef={voiceControlsRef}
                serverContext={{
                  serverName: voiceServer.name,
                  voiceChannelName: voiceServer.voiceChannelName,
                  textChannelName: voiceServer.textChannelName,
                  inviteLink: buildInviteLink(voiceServer.inviteCode),
                  userId: userProfile.id,
                  messages: serverMessages[voiceServer.id] || [],
                  onSendMessage: (text) => handleSendServerMessage(voiceServer.id, text),
                }}
              />
            </div>
          )}
        </div>

        {/* Column 4: Right-Side Member List (toggled via Users button in header) */}
        {activeServer && (
          <ServerMembersSidebar
            server={activeServer}
            members={serverMembers[activeServer.id] || []}
            voiceParticipants={serverVoiceParticipants[activeServer.id] || []}
            currentUserId={userProfile.id}
            friends={friends}
            isOpen={showServerMembers}
            onCloseMobile={() => setShowServerMembers(false)}
            onOpenDmWithFriend={(friend) => {
              handleOpenDmWithFriend(friend);
              setActiveServerId(null);
            }}
            onSendFriendRequest={handleSendFriendRequest}
            onKickMember={(targetUserId) => handleKickServerMember(activeServer.id, targetUserId)}
            onBanMember={(targetUserId) => handleBanServerMember(activeServer.id, targetUserId)}
          />
        )}
      </div>

      <ServerActionModal
        isOpen={showServerActionModal}
        onClose={() => setShowServerActionModal(false)}
        onCreateServer={handleCreateServer}
        onJoinServerByInvite={handleJoinServerByInvite}
      />

      <UserSettingsModal
        isOpen={showUserSettingsModal}
        onClose={() => setShowUserSettingsModal(false)}
        inputProfile={inputProfile}
        onChangeInputProfile={setInputProfile}
        selectedMicId={selectedMicId}
        onChangeMicId={setSelectedMicId}
        selectedOutputId={selectedOutputId}
        onChangeOutputId={setSelectedOutputId}
        fpsMode={fpsMode}
        onToggleFpsMode={() => setFpsMode((v) => !v)}
        sfxEnabled={sfxEnabled}
        onToggleSfx={() => setSfxEnabled((v) => !v)}
        theme={theme}
        onChangeTheme={setTheme}
        customTheme={customTheme}
        onChangeCustomTheme={setCustomTheme}
        onReplayTutorial={() => {
          setActiveServerId(null);
          setActiveConversationId(null);
          setShowTutorial(true);
        }}
        onLogout={handleLogout}
      />

      {activeServer && (
        <ServerSettingsModal
          server={activeServer}
          currentUserId={userProfile.id}
          isOpen={showServerSettingsModal}
          onClose={() => setShowServerSettingsModal(false)}
          onUpdateServer={(patch) => handleUpdateServer(activeServer.id, patch)}
          onDeleteServer={() => handleDeleteServer(activeServer.id)}
          onLeaveServer={() => handleLeaveServer(activeServer.id)}
        />
      )}

      {passwordModal}

      {showSplash && (
        <KaveSplashScreen
          fpsMode={fpsMode}
          onFinish={() => setShowSplash(false)}
        />
      )}

      <OnboardingTour
        isOpen={!showSplash && showTutorial && !activeServer && !activeConversationId && !activeRoomConfig}
        fpsMode={fpsMode}
        onComplete={() => {
          localStorage.setItem(tutorialStorageKey, '1');
          setShowTutorial(false);
          completeOnboardingOnServer();
          setAuthUser((prev) => (prev ? { ...prev, onboarding_completed: true } : prev));
        }}
      />
    </>
  );
}
