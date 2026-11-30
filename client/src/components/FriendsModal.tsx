import { useEffect, useState } from 'react';
import {
  Check,
  Mail,
  Search,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { FriendRequest, PublicUser, UserProfile } from '../types';
import { getAvatarStyle } from '../lib/sfx';

type ModalTab = 'search' | 'requests' | 'group';

interface FriendsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: UserProfile;
  onChangeEmail: (email: string) => void;
  friends: PublicUser[];
  friendRequests: FriendRequest[];
  onSearchUsers: (query: string) => Promise<PublicUser[]>;
  onSendFriendRequest: (toUserId: string) => Promise<boolean>;
  onRespondFriendRequest: (request: FriendRequest, accept: boolean) => void;
  onCreateGroup: (name: string, memberIds: string[]) => void;
  initialTab?: ModalTab;
}

export function FriendsModal({
  isOpen,
  onClose,
  currentUser,
  onChangeEmail,
  friends,
  friendRequests,
  onSearchUsers,
  onSendFriendRequest,
  onRespondFriendRequest,
  onCreateGroup,
  initialTab = 'search',
}: FriendsModalProps) {
  const [tab, setTab] = useState<ModalTab>(initialTab);
  const [emailDraft, setEmailDraft] = useState(currentUser.email);
  const [emailSaved, setEmailSaved] = useState(false);

  // Search tab state
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<PublicUser[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [sentIds, setSentIds] = useState<Record<string, boolean>>({});

  // Group tab state
  const [groupName, setGroupName] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setEmailDraft(currentUser.email);
      setEmailSaved(false);
    }
  }, [isOpen, initialTab, currentUser.email]);

  if (!isOpen) return null;

  const friendIdSet = new Set(friends.map((f) => f.id));

  const handleSaveEmail = (e: React.FormEvent) => {
    e.preventDefault();
    onChangeEmail(emailDraft.trim().toLowerCase());
    setEmailSaved(true);
    setTimeout(() => setEmailSaved(false), 1600);
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = query.trim();
    if (!clean) return;
    setSearching(true);
    setHasSearched(true);
    try {
      const users = await onSearchUsers(clean);
      setResults(users.filter((u) => u.id !== currentUser.id));
    } finally {
      setSearching(false);
    }
  };

  const handleAddFriend = async (userId: string) => {
    const ok = await onSendFriendRequest(userId);
    if (ok) {
      setSentIds((prev) => ({ ...prev, [userId]: true }));
    }
  };

  const toggleGroupMember = (id: string) => {
    setSelectedMemberIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleCreateGroupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = groupName.trim();
    if (!cleanName || selectedMemberIds.length === 0) return;
    onCreateGroup(cleanName, selectedMemberIds);
    setGroupName('');
    setSelectedMemberIds([]);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-[var(--kave-border)] bg-[var(--kave-surface)] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--kave-border-subtle)]">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[var(--kave-primary)]" />
            <h3 className="font-display text-sm font-bold text-[var(--kave-text)]">
              Amigos &amp; Grupos
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--kave-muted)] hover:bg-[var(--kave-surface-hover)] hover:text-[var(--kave-text)] transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Own Email for Discovery */}
        <form
          onSubmit={handleSaveEmail}
          className="px-5 py-3 border-b border-[var(--kave-border-subtle)] bg-[var(--kave-bg)]/60"
        >
          <label className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--kave-muted)]">
            <Mail className="h-3 w-3 text-[var(--kave-secondary)]" />
            Seu e-mail para ser encontrado (opcional, privado)
          </label>
          <div className="flex gap-1.5">
            <input
              type="email"
              value={emailDraft}
              onChange={(e) => setEmailDraft(e.target.value)}
              placeholder="voce@exemplo.com"
              className="min-w-0 flex-1 rounded-lg border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-2.5 py-1.5 text-xs text-[var(--kave-text)] placeholder:text-[var(--kave-muted)] focus:border-[var(--kave-secondary)] focus:outline-none"
            />
            <button
              type="submit"
              className="flex items-center gap-1 rounded-lg bg-[var(--kave-secondary-soft)] border border-[var(--kave-secondary-border)] px-3 py-1.5 text-xs font-semibold text-[var(--kave-secondary)] hover:bg-[var(--kave-secondary)] hover:text-black transition-colors cursor-pointer"
            >
              {emailSaved ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  Salvo
                </>
              ) : (
                'Salvar'
              )}
            </button>
          </div>
        </form>

        {/* Tabs */}
        <div className="grid grid-cols-3 gap-1 p-2 border-b border-[var(--kave-border-subtle)] bg-[var(--kave-bg)]/40">
          <button
            type="button"
            onClick={() => setTab('search')}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition-colors cursor-pointer border ${
              tab === 'search'
                ? 'bg-[var(--kave-primary-soft)] text-[var(--kave-text)] border-[var(--kave-primary-border)]'
                : 'border-transparent text-[var(--kave-muted)] hover:text-[var(--kave-text)]'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            Pesquisar
          </button>
          <button
            type="button"
            onClick={() => setTab('requests')}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition-colors cursor-pointer border ${
              tab === 'requests'
                ? 'bg-[var(--kave-primary-soft)] text-[var(--kave-text)] border-[var(--kave-primary-border)]'
                : 'border-transparent text-[var(--kave-muted)] hover:text-[var(--kave-text)]'
            }`}
          >
            <UserCheck className="h-3.5 w-3.5" />
            Solicitações
            {friendRequests.length > 0 && (
              <span className="ml-0.5 rounded-full bg-[var(--kave-primary)] px-1.5 py-0.2 text-[10px] font-bold text-[var(--kave-primary-fg)]">
                {friendRequests.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('group')}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition-colors cursor-pointer border ${
              tab === 'group'
                ? 'bg-[var(--kave-primary-soft)] text-[var(--kave-text)] border-[var(--kave-primary-border)]'
                : 'border-transparent text-[var(--kave-muted)] hover:text-[var(--kave-text)]'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            Novo Grupo
          </button>
        </div>

        {/* Tab Body */}
        <div className="p-5 max-h-80 overflow-y-auto">
          {tab === 'search' && (
            <div className="space-y-4">
              <form onSubmit={handleSearch} className="flex gap-2">
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Nome ou e-mail exato..."
                  className="min-w-0 flex-1 rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-3 py-2 text-xs text-[var(--kave-text)] placeholder:text-[var(--kave-muted)] focus:border-[var(--kave-secondary)] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!query.trim() || searching}
                  className="rounded-xl bg-[var(--kave-primary)] px-3.5 py-2 text-xs font-semibold text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] disabled:opacity-40 cursor-pointer"
                >
                  {searching ? '...' : 'Buscar'}
                </button>
              </form>

              {results.length > 0 ? (
                <div className="space-y-2">
                  {results.map((user) => {
                    const isFriend = friendIdSet.has(user.id);
                    const isSent = Boolean(sentIds[user.id]);
                    const avatarClass = getAvatarStyle(user.name || 'kave');
                    return (
                      <div
                        key={user.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-3 py-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-xs font-semibold uppercase ${avatarClass}`}
                          >
                            {(user.name || 'K')[0]}
                            <span
                              className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--kave-bg)]"
                              style={{
                                backgroundColor: user.online
                                  ? 'var(--kave-online)'
                                  : 'var(--kave-muted)',
                                opacity: user.online ? 1 : 0.4,
                              }}
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-[var(--kave-text)]">
                              {user.name}
                            </div>
                            <div className="text-[10px] text-[var(--kave-muted)]">
                              {user.online ? 'Online' : 'Offline'}
                            </div>
                          </div>
                        </div>

                        {isFriend ? (
                          <span className="rounded-lg bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-[var(--kave-muted)]">
                            Amigo
                          </span>
                        ) : isSent ? (
                          <span className="rounded-lg bg-[var(--kave-secondary-soft)] border border-[var(--kave-secondary-border)] px-2.5 py-1 text-[11px] font-medium text-[var(--kave-secondary)]">
                            Enviado
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleAddFriend(user.id)}
                            className="flex items-center gap-1 rounded-lg bg-[var(--kave-primary-soft)] border border-[var(--kave-primary-border)] px-2.5 py-1 text-[11px] font-semibold text-[var(--kave-text)] hover:bg-[var(--kave-primary)] hover:text-[var(--kave-primary-fg)] transition-colors cursor-pointer"
                          >
                            <UserPlus className="h-3 w-3" />
                            Adicionar
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : hasSearched && !searching ? (
                <p className="py-4 text-center text-xs text-[var(--kave-muted)]">
                  Nenhum usuário encontrado.
                </p>
              ) : (
                <p className="py-4 text-center text-xs text-[var(--kave-muted)]">
                  Busque amigos pelo nome ou pelo e-mail exato. E-mails nunca são exibidos nos
                  resultados.
                </p>
              )}
            </div>
          )}

          {tab === 'requests' && (
            <div className="space-y-2">
              {friendRequests.length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--kave-muted)]">
                  Nenhuma solicitação pendente.
                </p>
              ) : (
                friendRequests.map((req) => {
                  const avatarClass = getAvatarStyle(req.from.name || 'kave');
                  return (
                    <div
                      key={req.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-3 py-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-xs font-semibold uppercase ${avatarClass}`}
                        >
                          {(req.from.name || 'K')[0]}
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-[var(--kave-text)]">
                            {req.from.name}
                          </div>
                          <div className="text-[10px] text-[var(--kave-muted)]">
                            Quer ser seu amigo
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onRespondFriendRequest(req, true)}
                          className="rounded-lg bg-[var(--kave-primary)] px-2.5 py-1 text-[11px] font-semibold text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] transition-colors cursor-pointer"
                        >
                          Aceitar
                        </button>
                        <button
                          type="button"
                          onClick={() => onRespondFriendRequest(req, false)}
                          className="rounded-lg border border-[var(--kave-border-subtle)] bg-[var(--kave-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--kave-muted)] hover:text-rose-400 transition-colors cursor-pointer"
                        >
                          Recusar
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {tab === 'group' && (
            <form onSubmit={handleCreateGroupSubmit} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--kave-muted)]">
                  Nome do Grupo
                </label>
                <input
                  type="text"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="Ex: Squad Valorant"
                  maxLength={32}
                  className="w-full rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-3 py-2 text-xs text-[var(--kave-text)] placeholder:text-[var(--kave-muted)] focus:border-[var(--kave-secondary)] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--kave-muted)]">
                  Selecionar Amigos ({selectedMemberIds.length})
                </label>
                {friends.length === 0 ? (
                  <p className="rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] p-3 text-center text-xs text-[var(--kave-muted)]">
                    Adicione amigos primeiro para criar um grupo.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {friends.map((friend) => {
                      const checked = selectedMemberIds.includes(friend.id);
                      return (
                        <label
                          key={friend.id}
                          className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 cursor-pointer transition-colors ${
                            checked
                              ? 'border-[var(--kave-primary-border)] bg-[var(--kave-primary-soft)]'
                              : 'border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] hover:bg-[var(--kave-surface-hover)]'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleGroupMember(friend.id)}
                              className="accent-[var(--kave-primary)] cursor-pointer"
                            />
                            <span className="truncate text-xs font-medium text-[var(--kave-text)]">
                              {friend.name}
                            </span>
                          </div>
                          <span
                            className="h-2 w-2 rounded-full shrink-0"
                            style={{
                              backgroundColor: friend.online
                                ? 'var(--kave-online)'
                                : 'var(--kave-muted)',
                              opacity: friend.online ? 1 : 0.4,
                            }}
                          />
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={!groupName.trim() || selectedMemberIds.length === 0}
                className="w-full rounded-xl bg-[var(--kave-primary)] py-2.5 text-xs font-semibold text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                Criar Grupo
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
