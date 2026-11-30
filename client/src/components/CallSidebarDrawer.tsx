import { useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Users,
} from 'lucide-react';
import type {
  Conversation,
  FixedServer,
  FriendRequest,
  PublicUser,
  UserProfile,
} from '../types';
import { getAvatarStyle } from '../lib/sfx';
import { KaveWordmark } from './KaveLogo';
import { ChatPanel } from './ChatPanel';
import { FriendsModal } from './FriendsModal';

interface CallSidebarDrawerProps {
  userProfile: UserProfile;
  onChangeUserEmail: (email: string) => void;
  onJoinRoom: (roomId: string, label?: string) => void;
  servers: FixedServer[];
  onOpenServer: (server: FixedServer) => void;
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
  userProfile,
  onChangeUserEmail,
  onJoinRoom,
  servers,
  onOpenServer,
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

          {/* Quick Action: Novo Grupo */}
          <div className="p-3 pb-2">
            <button
              type="button"
              onClick={() => setShowFriendsModal(true)}
              className="relative flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--kave-surface)] px-2.5 py-2 text-xs font-semibold text-[var(--kave-text)] border border-[var(--kave-border-subtle)] hover:border-[var(--kave-primary-border)] hover:bg-[var(--kave-surface-hover)] transition-colors cursor-pointer"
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

          {/* Scrollable Content: Servers + Conversations */}
          <div className="flex-1 overflow-y-auto px-2.5 py-2">
            <div className="mb-3">
              <div className="px-2 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-[var(--kave-muted)]">
                Servidores Fixos
              </div>
              {servers.length === 0 ? (
                <p className="px-2 py-2 text-xs text-[var(--kave-muted)]">
                  Nenhum servidor salvo.
                </p>
              ) : (
                <div className="space-y-1">
                  {servers.map((srv) => {
                    const srvAvatarClass = getAvatarStyle(srv.name || 'kave');
                    const voiceCount = srv.voiceCount || 0;
                    return (
                      <button
                        key={srv.id}
                        type="button"
                        onClick={() => onOpenServer(srv)}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left border border-transparent hover:bg-[var(--kave-surface-hover)] transition-colors cursor-pointer"
                      >
                        <span
                          className={`relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-[10px] font-bold uppercase ${srvAvatarClass}`}
                        >
                          {(srv.name || 'S')[0]}
                          {voiceCount > 0 && (
                            <span className="absolute -bottom-1 -right-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-emerald-500 px-1 text-[8px] font-bold text-black ring-2 ring-[var(--kave-sidebar)]">
                              {voiceCount}
                            </span>
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium text-[var(--kave-text)]">
                            {srv.name}
                          </div>
                          <div className="truncate text-[10px] font-mono text-[var(--kave-muted)]">
                            {voiceCount > 0 ? `${voiceCount} na voz` : srv.inviteCode}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Conversas & Amigos */}
            <div className="mt-2 pt-3 border-t border-[var(--kave-border-subtle)]">
              <div className="flex items-center justify-between px-2 pb-1.5">
                <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--kave-muted)]">
                  Conversas &amp; Amigos
                </span>
                <button
                  type="button"
                  onClick={() => setShowFriendsModal(true)}
                  title="Adicionar amigo ou criar grupo"
                  className="flex h-6 w-6 items-center justify-center rounded-lg border border-[var(--kave-border-subtle)] bg-[var(--kave-surface)] text-[var(--kave-muted)] hover:text-[var(--kave-text)] hover:border-[var(--kave-primary-border)] transition-colors cursor-pointer"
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
                          {(conv.messages.length > 0 || conv.type === 'group') && (
                            <div className="truncate text-[10px] text-[var(--kave-muted)]">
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
