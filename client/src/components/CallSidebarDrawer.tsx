import { useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Hash,
  Plus,
  Trash2,
  Tv,
  Users,
} from 'lucide-react';
import type {
  Conversation,
  FriendRequest,
  PublicUser,
  RecentRoom,
  UserProfile,
} from '../types';
import { getAvatarStyle } from '../lib/sfx';
import { KaveWordmark } from './KaveLogo';
import { ChatPanel } from './ChatPanel';
import { FriendsModal } from './FriendsModal';

interface CallSidebarDrawerProps {
  activeRoomId: string;
  userProfile: UserProfile;
  onChangeUserEmail: (email: string) => void;
  recentRooms: RecentRoom[];
  onRemoveRecentRoom: (id: string) => void;
  onJoinRoom: (roomId: string, label?: string) => void;
  onCreateInstantRoom: () => void;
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
  onSendDirectMessage: (conversationId: string, text: string) => void;
  onCallInRoom: (conversation: Conversation) => void;
}

export function CallSidebarDrawer({
  activeRoomId,
  userProfile,
  onChangeUserEmail,
  recentRooms,
  onRemoveRecentRoom,
  onJoinRoom,
  onCreateInstantRoom,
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
}: CallSidebarDrawerProps) {
  const [open, setOpen] = useState(false);
  const [showFriendsModal, setShowFriendsModal] = useState(false);

  const totalUnread =
    conversations.reduce((acc, c) => acc + (c.unread || 0), 0) + friendRequests.length;

  const activeConversation = activeConversationId
    ? conversations.find((c) => c.id === activeConversationId) || null
    : null;

  const handleToggle = () => {
    setOpen((prev) => {
      if (prev) onSelectConversation(null);
      return !prev;
    });
  };

  return (
    <div className="relative flex h-full shrink-0 z-40">
      {/* Collapsible Left Sidebar */}
      {open && (
        <aside className="flex h-full w-68 shrink-0 flex-col border-r border-[var(--kave-border-subtle)] bg-[var(--kave-sidebar)]">
          {/* Header */}
          <div className="flex h-13 shrink-0 items-center justify-between border-b border-[var(--kave-border-subtle)] px-4">
            <KaveWordmark size="sm" />
            <button
              type="button"
              onClick={handleToggle}
              title="Recolher barra lateral"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--kave-muted)] hover:bg-[var(--kave-surface-hover)] hover:text-[var(--kave-text)] transition-colors cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          </div>

          {/* Quick Actions: Nova Sala + Novo Grupo */}
          <div className="grid grid-cols-2 gap-2 p-3 pb-2">
            <button
              type="button"
              onClick={onCreateInstantRoom}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-[var(--kave-primary-soft)] px-2.5 py-2 text-xs font-semibold text-[var(--kave-text)] border border-[var(--kave-primary-border)] hover:bg-[var(--kave-primary)] hover:text-[var(--kave-primary-fg)] transition-colors cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Nova Sala
            </button>
            <button
              type="button"
              onClick={() => setShowFriendsModal(true)}
              className="relative flex items-center justify-center gap-1.5 rounded-xl bg-white/[0.04] px-2.5 py-2 text-xs font-semibold text-[var(--kave-text)] border border-[var(--kave-border-subtle)] hover:border-[var(--kave-primary-border)] hover:bg-[var(--kave-surface-hover)] transition-colors cursor-pointer"
            >
              <Users className="h-3.5 w-3.5 text-[var(--kave-secondary)]" />
              Novo Grupo
              {friendRequests.length > 0 && (
                <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--kave-primary)] px-1 text-[9px] font-bold text-[var(--kave-primary-fg)]">
                  {friendRequests.length}
                </span>
              )}
            </button>
          </div>

          {/* Scrollable Content: Rooms + Conversations */}
          <div className="flex-1 overflow-y-auto px-2.5 py-2">
            <div className="px-2 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-[var(--kave-muted)]">
              Salas Recentes
            </div>
            {recentRooms.length === 0 ? (
              <p className="px-2 py-2 text-xs text-[var(--kave-muted)]">
                Nenhuma sala recente.
              </p>
            ) : (
              <div className="space-y-1">
                {recentRooms.map((room) => {
                  const isCurrent = room.id === activeRoomId;
                  return (
                    <div
                      key={room.id}
                      className={`group flex items-center justify-between rounded-xl px-2.5 py-2 text-sm transition-colors border ${
                        isCurrent
                          ? 'bg-[var(--kave-primary-soft)] border-[var(--kave-primary-border)]'
                          : 'border-transparent text-zinc-300 hover:bg-[var(--kave-surface-hover)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (!isCurrent) onJoinRoom(room.id, room.label);
                        }}
                        className="flex flex-1 items-center gap-2.5 text-left min-w-0 cursor-pointer"
                      >
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/[0.04] border border-[var(--kave-border-subtle)] text-[var(--kave-muted)]">
                          {room.label.toLowerCase().includes('filme') ? (
                            <Tv className="h-3.5 w-3.5" />
                          ) : (
                            <Hash className="h-3.5 w-3.5" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-medium text-[var(--kave-text)]">
                              {room.label}
                            </span>
                            {isCurrent && (
                              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                            )}
                          </div>
                          <div className="text-[10px] text-[var(--kave-muted)] font-mono">
                            {isCurrent ? `${room.id} • Em call` : room.id}
                          </div>
                        </div>
                      </button>
                      {!isCurrent && (
                        <button
                          type="button"
                          onClick={() => onRemoveRecentRoom(room.id)}
                          title="Remover sala"
                          className="opacity-0 group-hover:opacity-100 p-1 text-[var(--kave-muted)] hover:text-rose-400 transition-opacity cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Conversas & Amigos */}
            <div className="mt-4 pt-3 border-t border-[var(--kave-border-subtle)]">
              <div className="flex items-center justify-between px-2 pb-1.5">
                <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--kave-muted)]">
                  Conversas &amp; Amigos
                </span>
                <button
                  type="button"
                  onClick={() => setShowFriendsModal(true)}
                  title="Adicionar amigo ou criar grupo"
                  className="flex h-6 w-6 items-center justify-center rounded-lg border border-[var(--kave-border-subtle)] bg-white/[0.04] text-[var(--kave-muted)] hover:text-[var(--kave-text)] hover:border-[var(--kave-primary-border)] transition-colors cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>

              {conversations.length === 0 && friends.length === 0 ? (
                <p className="px-2 py-2 text-xs text-[var(--kave-muted)]">
                  Adicione amigos ou crie um grupo acima.
                </p>
              ) : (
                <div className="space-y-1">
                  {conversations.map((conv) => {
                    const isActive = conv.id === activeConversationId;
                    const otherMember =
                      conv.type === 'dm'
                        ? conv.members.find((m) => m.id !== userProfile.id) || conv.members[0]
                        : null;
                    const isOnline = Boolean(otherMember?.online);
                    const convAvatarClass = getAvatarStyle(conv.name || 'kave');

                    return (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() =>
                          onSelectConversation(isActive ? null : conv.id)
                        }
                        className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer border ${
                          isActive
                            ? 'bg-[var(--kave-primary-soft)] border-[var(--kave-primary-border)]'
                            : 'border-transparent hover:bg-[var(--kave-surface-hover)]'
                        }`}
                      >
                        {conv.type === 'group' ? (
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--kave-secondary-border)] bg-[var(--kave-secondary-soft)] text-[var(--kave-secondary)]">
                            <Users className="h-3.5 w-3.5" />
                          </span>
                        ) : (
                          <span
                            className={`relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold uppercase ${convAvatarClass}`}
                          >
                            {(conv.name || 'K')[0]}
                            <span
                              className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--kave-sidebar)]"
                              style={{
                                backgroundColor: isOnline
                                  ? 'var(--kave-online)'
                                  : 'var(--kave-muted)',
                                opacity: isOnline ? 1 : 0.4,
                              }}
                            />
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium text-[var(--kave-text)]">
                            {conv.name}
                          </div>
                          <div className="truncate text-[10px] text-[var(--kave-muted)]">
                            {conv.messages.length > 0
                              ? conv.messages[conv.messages.length - 1].text
                              : conv.type === 'group'
                              ? `${conv.members.length} membros`
                              : isOnline
                              ? 'Online'
                              : 'Offline'}
                          </div>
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
                      const friendAvatarClass = getAvatarStyle(friend.name || 'kave');
                      return (
                        <button
                          key={friend.id}
                          type="button"
                          onClick={() => onOpenDmWithFriend(friend)}
                          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left border border-transparent hover:bg-[var(--kave-surface-hover)] transition-colors cursor-pointer"
                        >
                          <span
                            className={`relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold uppercase ${friendAvatarClass}`}
                          >
                            {(friend.name || 'K')[0]}
                            <span
                              className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--kave-sidebar)]"
                              style={{
                                backgroundColor: friend.online
                                  ? 'var(--kave-online)'
                                  : 'var(--kave-muted)',
                                opacity: friend.online ? 1 : 0.4,
                              }}
                            />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-medium text-[var(--kave-text)]">
                              {friend.name}
                            </div>
                            <div className="text-[10px] text-[var(--kave-muted)]">
                              {friend.online ? 'Online' : 'Offline'}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                </div>
              )}
            </div>
          </div>
        </aside>
      )}

      {/* Optional DM / Group Chat Panel alongside the call */}
      {open && activeConversation && (
        <div className="flex h-full w-80 shrink-0 flex-col border-r border-[var(--kave-border-subtle)] bg-[var(--kave-bg)]">
          <ChatPanel
            conversation={activeConversation}
            currentUserId={userProfile.id}
            onSendMessage={onSendDirectMessage}
            onCallInRoom={onCallInRoom}
            onJoinRoomCode={(code) => onJoinRoom(code, `Sala #${code}`)}
            onBackToLobby={() => onSelectConversation(null)}
          />
        </div>
      )}

      {/* Retractable Edge Tab Handle */}
      <button
        type="button"
        onClick={handleToggle}
        title={open ? 'Recolher conversas e grupos' : 'Expandir conversas e grupos'}
        className="absolute -right-5 top-1/2 -translate-y-1/2 z-50 flex h-16 w-5 items-center justify-center rounded-r-xl border border-l-0 border-white/[0.12] bg-[#0a0a0e]/95 text-zinc-400 hover:bg-[#14141b] hover:text-white shadow-lg transition-colors cursor-pointer"
      >
        {open ? (
          <ChevronLeft className="h-3.5 w-3.5" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5" />
        )}
        {!open && totalUnread > 0 && (
          <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--kave-primary)] px-1 text-[9px] font-bold text-[var(--kave-primary-fg)]">
            {totalUnread > 9 ? '9+' : totalUnread}
          </span>
        )}
      </button>

      {/* Friends & New Group Modal */}
      <FriendsModal
        isOpen={showFriendsModal}
        onClose={() => setShowFriendsModal(false)}
        currentUser={userProfile}
        friends={friends}
        friendRequests={friendRequests}
        onChangeEmail={onChangeUserEmail}
        onSearchUsers={onSearchUsers}
        onSendFriendRequest={onSendFriendRequest}
        onRespondFriendRequest={onRespondFriendRequest}
        onCreateGroup={onCreateGroup}
        initialTab="group"
      />
    </div>
  );
}
