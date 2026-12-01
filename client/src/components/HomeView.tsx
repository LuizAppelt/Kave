import { useState } from 'react';
import {
  Check,
  Headphones,
  Menu,
  MessageSquare,
  Plus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  Conversation,
  FriendRequest,
  PublicUser,
  UserProfile,
} from '../types';
import { KaveWordmark } from './KaveLogo';
import { ChatPanel } from './ChatPanel';
import { FriendsModal } from './FriendsModal';
import { UserVoiceDock, type ActiveVoiceBarProps } from './ServerView';
import { UserAvatar } from './UserAvatar';
import type { TypingUser } from './TypingIndicator';

interface HomeViewProps {
  userProfile: UserProfile;
  userName: string;
  onChangeUserName: (name: string) => void;
  onChangeUserEmail: (email: string) => void;
  onJoinRoom: (roomId: string, label?: string, password?: string) => void;
  onOpenSettingsModal: () => void;
  voiceActive?: boolean;
  voiceControls?: ActiveVoiceBarProps;
  friends: PublicUser[];
  friendRequests: FriendRequest[];
  conversations: Conversation[];
  activeConversationId: string | null;
  onSelectConversation: (convId: string | null) => void;
  onOpenDmWithFriend: (friend: PublicUser) => void;
  onSearchUsers: (query: string) => Promise<PublicUser[]>;
  onSendFriendRequest: (toUserId: string) => Promise<boolean>;
  onRespondFriendRequest: (request: FriendRequest, accept: boolean) => void;
  onCreateGroup: (name: string, memberIds: string[]) => void;
  onSendDirectMessage: (conversationId: string, text: string, imageUrl?: string) => void;
  onCallInRoom: (conversation: Conversation) => void;
  dmTypingUsers?: Record<string, TypingUser[]>;
  onDmTypingChange?: (conversationId: string, isTyping: boolean) => void;
  mobileNavOpen?: boolean;
  onOpenMobileNav?: () => void;
  onCloseMobileNav?: () => void;
}

export function HomeView({
  userProfile,
  userName,
  onChangeUserName,
  onChangeUserEmail,
  onJoinRoom,
  onOpenSettingsModal,
  voiceActive,
  voiceControls,
  friends,
  friendRequests,
  conversations,
  activeConversationId,
  onSelectConversation,
  onOpenDmWithFriend,
  onSearchUsers,
  onSendFriendRequest,
  onRespondFriendRequest,
  onCreateGroup,
  onSendDirectMessage,
  onCallInRoom,
  dmTypingUsers = {},
  onDmTypingChange,
  mobileNavOpen = false,
  onOpenMobileNav,
  onCloseMobileNav,
}: HomeViewProps) {
  const [friendsTab, setFriendsTab] = useState<'online' | 'all' | 'pending'>('online');
  const [showFriendsModal, setShowFriendsModal] = useState(false);

  const activeConversation = activeConversationId
    ? conversations.find((c) => c.id === activeConversationId) || null
    : null;

  const onlineFriends = friends.filter((f) => f.online);
  const displayedFriends = friendsTab === 'online' ? onlineFriends : friends;

  const handleCallFriend = (friend: PublicUser) => {
    const existingConv = conversations.find(
      (c) => c.type === 'dm' && c.members.some((m) => m.id === friend.id)
    );
    if (existingConv) {
      onCallInRoom(existingConv);
    } else {
      onOpenDmWithFriend(friend);
    }
  };

  return (
    <div className="flex flex-1 min-w-0 h-full bg-[var(--kave-bg)] text-[var(--kave-text)] select-none">
      {/* Column 2: Direct Messages & Friends Sidebar (Mobile drawer + Desktop static) */}
      <aside
        className={`${
          mobileNavOpen
            ? 'fixed inset-y-0 left-[72px] z-40 flex w-60 shadow-2xl'
            : 'hidden'
        } md:static md:flex md:w-60 md:shadow-none shrink-0 flex-col bg-[var(--kave-sidebar)]`}
      >
        {/* Brand Header */}
        <button
          type="button"
          onClick={() => {
            onSelectConversation(null);
            onCloseMobileNav?.();
          }}
          className="flex h-12 shrink-0 items-center justify-between border-b border-black/25 px-4 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
        >
          <KaveWordmark size="sm" />
        </button>

        {/* Direct Messages & Friends List */}
        <div className="flex-1 overflow-y-auto px-2 py-3 space-y-3">
          {/* Friends Navigation Item */}
          <button
            type="button"
            onClick={() => {
              onSelectConversation(null);
              onCloseMobileNav?.();
            }}
            className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-[13px] font-medium transition-colors cursor-pointer ${
              !activeConversation
                ? 'bg-white/[0.08] text-white'
                : 'text-[var(--kave-muted)] hover:bg-white/[0.04] hover:text-[var(--kave-text)]'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Users className="h-4 w-4 shrink-0" />
              <span>Amigos</span>
            </span>
            {friendRequests.length > 0 && (
              <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--kave-primary)] px-1 text-[10px] font-bold text-[var(--kave-primary-fg)]">
                {friendRequests.length}
              </span>
            )}
          </button>

          <div>
            {/* Section Title with aligned '+' action */}
            <div className="flex items-center justify-between px-2 pb-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--kave-muted)]">
                Mensagens Privadas
              </span>
              <button
                type="button"
                data-tour="add-friend"
                onClick={() => setShowFriendsModal(true)}
                title="Iniciar conversa ou criar grupo"
                className="flex h-5 w-5 items-center justify-center rounded text-[var(--kave-muted)] hover:text-white transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            {conversations.length === 0 && friends.length === 0 ? (
              <p className="px-2 py-1.5 text-xs text-[var(--kave-muted)]">
                Nenhuma conversa iniciada.
              </p>
            ) : (
              <div className="space-y-0.5">
                {conversations.map((conv) => {
                  const isActive = conv.id === activeConversationId;
                  const otherMember =
                    conv.type === 'dm'
                      ? conv.members.find((m) => m.id !== userProfile.id) || conv.members[0]
                      : null;
                  const isOnline = Boolean(otherMember?.online);

                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => onSelectConversation(conv.id)}
                      className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-white/[0.08] text-white'
                          : 'text-[var(--kave-muted)] hover:bg-white/[0.04] hover:text-[var(--kave-text)]'
                      }`}
                    >
                      {conv.type === 'group' ? (
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--kave-secondary-soft)] text-[var(--kave-secondary)]">
                          <Users className="h-3.5 w-3.5" />
                        </span>
                      ) : (
                        <UserAvatar
                          name={conv.name || 'K'}
                          avatarUrl={otherMember?.avatarUrl}
                          sizeClass="h-8 w-8 text-[11px]"
                        >
                          <span
                            className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full ring-[3px] ring-[var(--kave-sidebar)]"
                            style={{
                              backgroundColor: isOnline
                                ? 'var(--kave-online)'
                                : 'var(--kave-muted)',
                              opacity: isOnline ? 1 : 0.4,
                            }}
                          />
                        </UserAvatar>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium">
                          {conv.name}
                        </div>
                        {(conv.messages.length > 0 || conv.type === 'group') && (
                          <div className="truncate text-[11px] text-[var(--kave-muted)]">
                            {conv.messages.length > 0
                              ? conv.messages[conv.messages.length - 1].text
                              : `${conv.members.length} membros`}
                          </div>
                        )}
                      </div>
                      {conv.unread > 0 && (
                        <span className="flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[var(--kave-primary)] px-1.5 text-[10px] font-bold text-[var(--kave-primary-fg)]">
                          {conv.unread > 99 ? '99+' : conv.unread}
                        </span>
                      )}
                    </button>
                  );
                })}

                {friends
                  .filter(
                    (f) =>
                      !conversations.some(
                        (c) => c.type === 'dm' && c.members.some((m) => m.id === f.id)
                      )
                  )
                  .map((friend) => {
                    return (
                      <button
                        key={friend.id}
                        type="button"
                        onClick={() => onOpenDmWithFriend(friend)}
                        className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[var(--kave-muted)] hover:bg-white/[0.04] hover:text-[var(--kave-text)] transition-colors cursor-pointer"
                      >
                        <UserAvatar
                          name={friend.name || 'K'}
                          avatarUrl={friend.avatarUrl}
                          sizeClass="h-8 w-8 text-[11px]"
                        >
                          <span
                            className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full ring-[3px] ring-[var(--kave-sidebar)]"
                            style={{
                              backgroundColor: friend.online
                                ? 'var(--kave-online)'
                                : 'var(--kave-muted)',
                              opacity: friend.online ? 1 : 0.4,
                            }}
                          />
                        </UserAvatar>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] font-medium">
                            {friend.name}
                          </div>
                        </div>
                      </button>
                    );
                  })}
              </div>
            )}
          </div>
        </div>

        {/* Voice Status Panel + User Bar */}
        <UserVoiceDock
          userName={userName}
          userAvatarUrl={userProfile.avatarUrl}
          onChangeUserName={onChangeUserName}
          voiceActive={Boolean(voiceActive)}
          voiceControls={voiceControls}
          onOpenAudioSettings={onOpenSettingsModal}
        />
      </aside>

      {/* Column 3: Main Area (Active Chat OR Clean Friends View) */}
      <main className="relative flex flex-1 flex-col min-w-0 overflow-hidden bg-[var(--kave-bg)]">
        {activeConversation ? (
          <ChatPanel
            conversation={activeConversation}
            currentUserId={userProfile.id}
            currentUserAvatarUrl={userProfile.avatarUrl}
            onSendMessage={onSendDirectMessage}
            onCallInRoom={onCallInRoom}
            onJoinRoomCode={(code) => onJoinRoom(code, `Sala #${code}`)}
            onBackToLobby={() => onSelectConversation(null)}
            typingUsers={dmTypingUsers[activeConversation.id] || []}
            onTypingChange={onDmTypingChange}
            onOpenMobileNav={onOpenMobileNav}
          />
        ) : (
          <>
            {/* Top Friends Navigation Header (48px) */}
            <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-black/25 px-3 sm:px-6">
              <div className="flex items-center gap-2 sm:gap-3 min-w-0 overflow-x-auto no-scrollbar">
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
                <div className="hidden sm:flex items-center gap-2 text-white shrink-0">
                  <Users className="h-4 w-4 text-[var(--kave-muted)]" />
                  <span className="font-display text-sm font-bold">Amigos</span>
                </div>

                <div className="hidden sm:block h-4 w-[1px] bg-white/[0.08] shrink-0" />

                {/* Text Navigation Tabs */}
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setFriendsTab('online')}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      friendsTab === 'online'
                        ? 'bg-white/[0.08] text-white'
                        : 'text-[var(--kave-muted)] hover:bg-white/[0.04] hover:text-[var(--kave-text)]'
                    }`}
                  >
                    Online
                  </button>
                  <button
                    type="button"
                    onClick={() => setFriendsTab('all')}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      friendsTab === 'all'
                        ? 'bg-white/[0.08] text-white'
                        : 'text-[var(--kave-muted)] hover:bg-white/[0.04] hover:text-[var(--kave-text)]'
                    }`}
                  >
                    Todos
                  </button>
                  <button
                    type="button"
                    onClick={() => setFriendsTab('pending')}
                    className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      friendsTab === 'pending'
                        ? 'bg-white/[0.08] text-white'
                        : 'text-[var(--kave-muted)] hover:bg-white/[0.04] hover:text-[var(--kave-text)]'
                    }`}
                  >
                    <span>Pendentes</span>
                    {friendRequests.length > 0 && (
                      <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--kave-primary)] px-1 text-[10px] font-bold text-[var(--kave-primary-fg)]">
                        {friendRequests.length}
                      </span>
                    )}
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowFriendsModal(true)}
                className="flex shrink-0 items-center gap-1.5 rounded-md bg-[var(--kave-primary)] px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] transition-colors cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Adicionar Amigo</span>
                <span className="sm:hidden">Adicionar</span>
              </button>
            </header>

            {/* Center Friends List or Clean Empty State (No 1px bordered form cards) */}
            <div className="flex-1 overflow-y-auto px-6 py-5">
              {friendsTab === 'pending' ? (
                friendRequests.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center text-center">
                    <h3 className="font-display text-sm font-semibold text-[var(--kave-text)]">
                      Nenhum pedido pendente
                    </h3>
                    <p className="mt-1 max-w-sm text-xs text-[var(--kave-muted)]">
                      Solicitações de amizade recebidas aparecerão aqui.
                    </p>
                  </div>
                ) : (
                  <div>
                    <div className="pb-2 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--kave-muted)]">
                      Pendentes — {friendRequests.length}
                    </div>
                    <div className="divide-y divide-white/[0.04]">
                      {friendRequests.map((req) => {
                        return (
                          <div
                            key={req.id}
                            className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2.5 hover:bg-white/[0.03] transition-colors"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <UserAvatar
                                name={req.from.name || 'K'}
                                avatarUrl={req.from.avatarUrl}
                                sizeClass="h-9 w-9 text-xs"
                              />
                              <div className="min-w-0">
                                <div className="truncate text-sm font-semibold text-white">
                                  {req.from.name}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => onRespondFriendRequest(req, true)}
                                title="Aceitar"
                                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--kave-surface)] text-[#10b981] hover:bg-[#10b981] hover:text-black transition-colors cursor-pointer"
                              >
                                <Check className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onRespondFriendRequest(req, false)}
                                title="Recusar"
                                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--kave-surface)] text-[var(--kave-muted)] hover:bg-[#ef4444]/20 hover:text-[#ef4444] transition-colors cursor-pointer"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )
              ) : displayedFriends.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center text-center">
                  <h3 className="font-display text-sm font-semibold text-[var(--kave-text)]">
                    {friendsTab === 'online'
                      ? 'Nenhum amigo online no momento'
                      : 'Nenhuma conversa aberta'}
                  </h3>
                  <p className="mt-1 max-w-sm text-xs text-[var(--kave-muted)]">
                    Adicione amigos ou entre em um servidor na barra lateral para começar a conversar.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowFriendsModal(true)}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[var(--kave-surface)] px-3.5 py-2 text-xs font-medium text-[var(--kave-text)] hover:bg-[var(--kave-surface-hover)] transition-colors cursor-pointer"
                  >
                    <UserPlus className="h-3.5 w-3.5 text-[var(--kave-muted)]" />
                    Adicionar amigo
                  </button>
                </div>
              ) : (
                <div>
                  <div className="pb-2 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--kave-muted)]">
                    {friendsTab === 'online'
                      ? `Online — ${displayedFriends.length}`
                      : `Todos os amigos — ${displayedFriends.length}`}
                  </div>
                  <div className="divide-y divide-white/[0.04]">
                    {displayedFriends.map((friend) => {
                      return (
                        <div
                          key={friend.id}
                          onClick={() => onOpenDmWithFriend(friend)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => e.key === 'Enter' && onOpenDmWithFriend(friend)}
                          className="group flex items-center justify-between gap-3 rounded-lg px-2.5 py-2.5 hover:bg-white/[0.03] transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <UserAvatar
                              name={friend.name || 'K'}
                              avatarUrl={friend.avatarUrl}
                              sizeClass="h-9 w-9 text-xs"
                            >
                              <span
                                className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full ring-[3px] ring-[var(--kave-bg)]"
                                style={{
                                  backgroundColor: friend.online
                                    ? 'var(--kave-online)'
                                    : 'var(--kave-muted)',
                                  opacity: friend.online ? 1 : 0.4,
                                }}
                              />
                            </UserAvatar>
                            <div className="min-w-0">
                              <div className="truncate text-sm font-semibold text-white">
                                {friend.name}
                              </div>
                            </div>
                          </div>

                          <div
                            className="flex items-center gap-1.5 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => onOpenDmWithFriend(friend)}
                              title="Mensagem"
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--kave-surface)] text-[var(--kave-muted)] group-hover:text-white hover:bg-[var(--kave-surface-hover)] transition-colors cursor-pointer"
                            >
                              <MessageSquare className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCallFriend(friend)}
                              title="Chamar (Voz)"
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--kave-surface)] text-[var(--kave-muted)] group-hover:text-white hover:bg-[var(--kave-surface-hover)] transition-colors cursor-pointer"
                            >
                              <Headphones className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </main>

      <FriendsModal
        isOpen={showFriendsModal}
        onClose={() => setShowFriendsModal(false)}
        currentUser={userProfile}
        onChangeEmail={onChangeUserEmail}
        friends={friends}
        friendRequests={friendRequests}
        onSearchUsers={onSearchUsers}
        onSendFriendRequest={onSendFriendRequest}
        onRespondFriendRequest={onRespondFriendRequest}
        onCreateGroup={onCreateGroup}
        initialTab={friendRequests.length > 0 ? 'requests' : 'search'}
      />
    </div>
  );
}
