import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { HomeView } from './components/HomeView';
import { RoomView } from './components/RoomView';
import { CallSidebarDrawer } from './components/CallSidebarDrawer';
import { applyThemeToDocument } from './lib/theme';
import {
  getOrCreateUserId,
  loadConversations,
  loadEmail,
  loadFriendRequests,
  loadFriends,
  makeDmConversationId,
  makeGroupConversationId,
  MAX_MESSAGES_PER_CONVERSATION,
  saveConversations,
  saveEmail,
  saveFriendRequests,
  saveFriends,
  SERVER_URL,
} from './lib/social';
import {
  DEFAULT_CUSTOM_THEME,
  type Conversation,
  type CustomThemeColors,
  type DirectMessage,
  type FriendRequest,
  type InputProfile,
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
  const [userId] = useState<string>(() => getOrCreateUserId());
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

  // Social state
  const [friends, setFriends] = useState<PublicUser[]>(() => loadFriends());
  const [friendRequests, setFriendRequests] = useState<FriendRequest[]>(() =>
    loadFriendRequests()
  );
  const [conversations, setConversations] = useState<Conversation[]>(() =>
    loadConversations()
  );
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [activeRoomConfig, setActiveRoomConfig] = useState<{
    id: string;
    name?: string;
    password?: string;
  } | null>(null);
  const [roomSessionKey, setRoomSessionKey] = useState(0);

  const userProfile = useMemo<UserProfile>(
    () => ({
      id: userId,
      name: userName.trim() || 'Convidado',
      email: userEmail.trim().toLowerCase(),
    }),
    [userId, userName, userEmail]
  );

  const socialSocketRef = useRef<Socket | null>(null);
  const activeConversationIdRef = useRef<string | null>(activeConversationId);
  const userProfileRef = useRef<UserProfile>(userProfile);
  const friendsRef = useRef<PublicUser[]>(friends);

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
    saveFriends(friends);
  }, [friends]);

  useEffect(() => {
    saveFriendRequests(friendRequests);
  }, [friendRequests]);

  useEffect(() => {
    saveConversations(conversations);
  }, [conversations]);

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

  // Persistent Socket.IO social connection
  useEffect(() => {
    const socket = io(SERVER_URL, {
      transports: ['websocket', 'polling'],
      reconnection: true,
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
    };

    socket.on('connect', registerSelf);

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
      (payload: { id: string; name: string; members?: PublicUser[]; createdAt?: number }) => {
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
            lastMessageAt: payload.createdAt || Date.now(),
          };
          return [newGroup, ...prev];
        });
      }
    );

    socket.on('dm:message', (msg: DirectMessage) => {
      if (!msg?.id || !msg?.conversationId) return;
      const isViewing = activeConversationIdRef.current === msg.conversationId;
      const isOwn = msg.senderId === userProfileRef.current.id;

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
        const fallbackMember: PublicUser = knownFriend || {
          id: msg.senderId,
          name: msg.senderName || 'Usuário',
          online: true,
        };
        const isGroup = msg.conversationId.startsWith('grp:');
        const created: Conversation = {
          id: msg.conversationId,
          type: isGroup ? 'group' : 'dm',
          name: isGroup ? 'Grupo' : fallbackMember.name,
          members: [fallbackMember],
          messages: [msg],
          unread: isViewing || isOwn ? 0 : 1,
          lastMessageAt: msg.timestamp,
        };
        return [created, ...prev];
      });
    });

    return () => {
      socket.disconnect();
      socialSocketRef.current = null;
    };
  }, [upsertFriendAndDm]);

  // Re-register whenever userProfile changes
  useEffect(() => {
    const socket = socialSocketRef.current;
    if (socket && socket.connected) {
      socket.emit('social:register', {
        id: userProfile.id,
        name: userProfile.name,
        email: userProfile.email,
        avatarUrl: userProfile.avatarUrl,
      });
    }
  }, [userProfile]);

  const handleJoinRoom = (roomId: string, label?: string, password?: string) => {
    const cleanId = sanitizeRoomCode(roomId);
    if (!cleanId) return;

    const cleanLabel = label?.trim();
    let resolvedLabel = cleanLabel;

    setRecentRooms((prev) => {
      const existing = prev.find((r) => r.id === cleanId);
      resolvedLabel = cleanLabel || existing?.label || `Sala #${cleanId}`;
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
      name: resolvedLabel || cleanLabel || undefined,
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

      socket.emit('social:search', { query }, (res: PublicUser[] | { users?: PublicUser[] }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (Array.isArray(res)) {
          resolve(res);
        } else if (res && Array.isArray(res.users)) {
          resolve(res.users);
        } else {
          resolve([]);
        }
      });
    });
  }, []);

  const handleSendFriendRequest = useCallback((toUserId: string): Promise<boolean> => {
    return new Promise((resolve) => {
      const socket = socialSocketRef.current;
      if (!socket || !socket.connected) {
        resolve(false);
        return;
      }
      socket.emit('friend:request', { toUserId }, (res?: { ok?: boolean }) => {
        resolve(res?.ok !== false);
      });
      // Fallback if server doesn't ack
      setTimeout(() => resolve(true), 600);
    });
  }, []);

  const handleRespondFriendRequest = useCallback(
    (request: FriendRequest, accept: boolean) => {
      const socket = socialSocketRef.current;
      if (socket && socket.connected) {
        socket.emit('friend:respond', {
          requestId: request.id,
          accept,
          fromUserId: request.from.id,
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
    (conversationId: string, text: string) => {
      const clean = text.trim();
      if (!clean) return;

      const msg: DirectMessage = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        conversationId,
        senderId: userProfile.id,
        senderName: userProfile.name,
        text: clean,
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
        socket.emit('dm:message', {
          ...msg,
          toUserIds,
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

  if (activeRoomConfig) {
    return (
      <div className="flex h-full w-full overflow-hidden bg-[var(--kave-bg)]">
        <CallSidebarDrawer
          activeRoomId={activeRoomConfig.id}
          userProfile={userProfile}
          onChangeUserEmail={setUserEmail}
          recentRooms={recentRooms}
          onRemoveRecentRoom={handleRemoveRecentRoom}
          onJoinRoom={handleJoinRoom}
          onCreateInstantRoom={() => {
            const code = generateRoomCode();
            handleJoinRoom(code, `Sala #${code}`);
          }}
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
    );
  }

  return (
    <HomeView
      userProfile={userProfile}
      userName={userName}
      onChangeUserName={setUserName}
      onChangeUserEmail={setUserEmail}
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
      recentRooms={recentRooms}
      onRemoveRecentRoom={handleRemoveRecentRoom}
      onTogglePinRoom={handleTogglePinRoom}
      onEditRecentRoom={handleEditRecentRoom}
      onJoinRoom={handleJoinRoom}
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
  );
}
