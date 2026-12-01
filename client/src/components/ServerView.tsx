import { useEffect, useRef, useState } from 'react';
import {
  Ban,
  Check,
  ChevronDown,
  Crown,
  Hash,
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
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Settings,
  Settings2,
  Smile,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import type {
  ChatMessage,
  FixedServer,
  Participant,
  PublicUser,
  UserProfile,
} from '../types';
import { buildInviteLink } from '../lib/social';
import { getAvatarStyle } from '../lib/sfx';
import { UserAvatar } from './UserAvatar';
import { TypingIndicator, type TypingUser } from './TypingIndicator';
import { readAndCompressImage } from '../lib/imageUpload';

const QUICK_EMOJIS = ['👍', '🔥', '😂', '❤️', '🎮', '👀', '🎉', '✅'];

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function renderMessageText(text: string) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return parts.map((part, idx) =>
    /^https?:\/\//.test(part) ? (
      <a
        key={idx}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        className="text-[var(--kave-primary)] underline underline-offset-2 hover:opacity-80 break-all"
      >
        {part}
      </a>
    ) : (
      <span key={idx}>{part}</span>
    )
  );
}

export interface ActiveVoiceBarProps {
  muted: boolean;
  deafened: boolean;
  sharingScreen: boolean;
  channelName?: string;
  onToggleMute: () => void;
  onToggleDeafen: () => void;
  onToggleScreenShare: () => void;
  onLeaveVoice: () => void;
}

interface UserVoiceDockProps {
  userName: string;
  userAvatarUrl?: string | null;
  onChangeUserName?: (name: string) => void;
  voiceActive: boolean;
  voiceControls?: ActiveVoiceBarProps;
  onOpenAudioSettings?: () => void;
}

export function UserVoiceDock({
  userName,
  userAvatarUrl,
  onChangeUserName,
  voiceActive,
  voiceControls,
  onOpenAudioSettings,
}: UserVoiceDockProps) {
  const [editingName, setEditingName] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [localMuted, setLocalMuted] = useState(false);
  const [localDeafened, setLocalDeafened] = useState(false);

  useEffect(() => {
    setAvatarFailed(false);
  }, [userAvatarUrl]);

  const isMuted = voiceControls ? voiceControls.muted : localMuted;
  const isDeafened = voiceControls ? voiceControls.deafened : localDeafened;
  const selfAvatarClass = getAvatarStyle(userName || 'kave');

  const handleMicClick = () => {
    if (voiceControls) {
      voiceControls.onToggleMute();
    } else {
      setLocalMuted((prev) => {
        const next = !prev;
        if (!next && localDeafened) setLocalDeafened(false);
        return next;
      });
    }
  };

  const handleDeafenClick = () => {
    if (voiceControls) {
      voiceControls.onToggleDeafen();
    } else {
      setLocalDeafened((prev) => {
        const next = !prev;
        if (next) setLocalMuted(true);
        return next;
      });
    }
  };

  return (
    <div className="bg-[var(--kave-userbar)] select-none">
      {/* Connected Voice Status Panel (above user bar when in voice) */}
      {voiceActive && voiceControls && (
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.04] px-3 py-2">
          <div className="flex items-center gap-2 min-w-0">
            <Radio className="h-4 w-4 shrink-0 text-[#10b981]" />
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-[#10b981]">
                {voiceControls.channelName || 'Voz Geral'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={voiceControls.onToggleScreenShare}
              title={
                voiceControls.sharingScreen
                  ? 'Parar compartilhamento de tela'
                  : 'Compartilhar tela'
              }
              className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
                voiceControls.sharingScreen
                  ? 'bg-[var(--kave-primary)] text-[var(--kave-primary-fg)]'
                  : 'text-[var(--kave-muted)] hover:bg-[var(--kave-surface)] hover:text-[var(--kave-text)]'
              }`}
            >
              {voiceControls.sharingScreen ? (
                <MonitorOff className="h-3.5 w-3.5" />
              ) : (
                <MonitorUp className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={voiceControls.onLeaveVoice}
              title="Desconectar"
              className="flex h-7 w-7 items-center justify-center rounded-md text-[#ef4444] hover:bg-[#ef4444]/15 transition-colors cursor-pointer"
            >
              <PhoneOff className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* User Bar (always visible) */}
      <div className="flex items-center justify-between gap-2 px-2.5 py-2">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div
            className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold uppercase ${selfAvatarClass}`}
          >
            {userAvatarUrl && !avatarFailed ? (
              <img
                src={userAvatarUrl}
                alt={userName}
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="h-full w-full rounded-full object-cover"
              />
            ) : (
              (userName || 'K')[0]
            )}
            <span
              className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full ring-[3px] ring-[var(--kave-userbar)]"
              style={{ backgroundColor: 'var(--kave-online)' }}
            />
          </div>
          <div className="min-w-0 flex-1">
            {editingName && onChangeUserName ? (
              <input
                autoFocus
                value={userName}
                onChange={(e) => onChangeUserName(e.target.value)}
                onBlur={() => setEditingName(false)}
                onKeyDown={(e) => e.key === 'Enter' && setEditingName(false)}
                maxLength={24}
                className="w-full rounded bg-[var(--kave-surface)] px-1.5 py-0.5 text-xs text-[var(--kave-text)] outline-none"
              />
            ) : (
              <button
                type="button"
                onClick={() => onChangeUserName && setEditingName(true)}
                title={onChangeUserName ? 'Clique para alterar seu apelido' : userName}
                className="block w-full truncate text-left text-xs font-semibold text-[var(--kave-text)] hover:opacity-90 cursor-pointer"
              >
                {userName || 'Convidado'}
              </button>
            )}
          </div>
        </div>

        {/* 3 Grouped Voice & Settings Controls */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={handleMicClick}
            title={isMuted ? 'Ativar microfone' : 'Mutar microfone'}
            className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors cursor-pointer ${
              isMuted
                ? 'bg-[#ef4444]/15 text-[#ef4444] hover:bg-[#ef4444]/25'
                : 'text-[var(--kave-muted)] hover:bg-[var(--kave-surface)] hover:text-[var(--kave-text)]'
            }`}
          >
            {isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={handleDeafenClick}
            title={isDeafened ? 'Ativar áudio' : 'Ensurdecer áudio'}
            className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors cursor-pointer ${
              isDeafened
                ? 'bg-[#ef4444]/15 text-[#ef4444] hover:bg-[#ef4444]/25'
                : 'text-[var(--kave-muted)] hover:bg-[var(--kave-surface)] hover:text-[var(--kave-text)]'
            }`}
          >
            {isDeafened ? (
              <HeadphoneOff className="h-4 w-4" />
            ) : (
              <Headphones className="h-4 w-4" />
            )}
          </button>

          {onOpenAudioSettings && (
            <button
              type="button"
              data-tour="user-settings"
              onClick={onOpenAudioSettings}
              title="Configurações de Voz e Aparência"
              className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--kave-muted)] hover:bg-[var(--kave-surface)] hover:text-[var(--kave-text)] transition-colors cursor-pointer"
            >
              <Settings className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface ServerChannelSidebarProps {
  server: FixedServer;
  userProfile: UserProfile;
  userName: string;
  onChangeUserName: (name: string) => void;
  activeChannel: 'text' | 'voice';
  inVoiceHere: boolean;
  voiceActive: boolean;
  voiceControls?: ActiveVoiceBarProps;
  voiceParticipants: Participant[];
  onSelectTextChannel: () => void;
  onSelectVoiceChannel: () => void;
  onOpenSettings: () => void;
  onOpenAudioSettings: () => void;
  mobileNavOpen?: boolean;
}

export function ServerChannelSidebar({
  server,
  userProfile,
  userName,
  onChangeUserName,
  activeChannel,
  inVoiceHere,
  voiceActive,
  voiceControls,
  voiceParticipants,
  onSelectTextChannel,
  onSelectVoiceChannel,
  onOpenSettings,
  onOpenAudioSettings,
  mobileNavOpen = false,
}: ServerChannelSidebarProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const inviteLink = buildInviteLink(server.inviteCode);
  const isOwner = Boolean(server.ownerId && server.ownerId === userProfile.id);

  useEffect(() => {
    if (!dropdownOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [dropdownOpen]);

  const handleCopyInvite = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    navigator.clipboard?.writeText(inviteLink);
    setInviteCopied(true);
    setTimeout(() => {
      setInviteCopied(false);
      setDropdownOpen(false);
    }, 1200);
  };

  return (
    <aside
      className={`${
        mobileNavOpen
          ? 'fixed inset-y-0 left-[72px] z-40 flex shadow-2xl'
          : 'hidden'
      } md:static md:flex md:shadow-none h-full w-60 shrink-0 flex-col bg-[var(--kave-sidebar)] select-none`}
    >
      {/* Server Header with Unified Dropdown */}
      <div className="relative" ref={dropdownRef}>
        <button
          type="button"
          onClick={() => setDropdownOpen((v) => !v)}
          className="flex h-12 w-full items-center justify-between gap-2 border-b border-black/20 px-4 text-left hover:bg-white/[0.03] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <h2 className="truncate font-display text-sm font-bold text-[var(--kave-text)]">
              {server.name}
            </h2>
            {server.hasPassword && (
              <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--kave-muted)]" />
            )}
          </div>
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-[var(--kave-muted)] transition-transform ${
              dropdownOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {dropdownOpen && (
          <div className="absolute left-2.5 right-2.5 top-13 z-40 rounded-lg bg-[var(--kave-userbar)] p-1.5 shadow-xl border border-white/[0.06] space-y-0.5">
            <button
              type="button"
              onClick={handleCopyInvite}
              className="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-xs font-medium text-[var(--kave-primary)] hover:bg-[var(--kave-primary)] hover:text-[var(--kave-primary-fg)] transition-colors cursor-pointer"
            >
              <span>{inviteCopied ? 'Link copiado!' : 'Convidar pessoas'}</span>
              {inviteCopied ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <UserPlus className="h-3.5 w-3.5" />
              )}
            </button>
            {isOwner && (
              <button
                type="button"
                onClick={() => {
                  setDropdownOpen(false);
                  onOpenSettings();
                }}
                className="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-xs font-medium text-[var(--kave-text)] hover:bg-[var(--kave-surface)] transition-colors cursor-pointer"
              >
                <span>Configurações do servidor</span>
                <Settings2 className="h-3.5 w-3.5 text-[var(--kave-muted)]" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Channels List */}
      <div className="flex-1 overflow-y-auto px-2 py-3 space-y-4">
        {/* Text Channels */}
        <div>
          <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--kave-muted)]">
            Canais de Texto
          </div>
          <div
            onClick={onSelectTextChannel}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && onSelectTextChannel()}
            className={`group flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[13px] font-medium transition-colors cursor-pointer ${
              activeChannel === 'text' || !inVoiceHere
                ? 'bg-white/[0.08] text-white'
                : 'text-[var(--kave-muted)] hover:bg-white/[0.04] hover:text-[#dbdee1]'
            }`}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Hash className="h-4 w-4 shrink-0 text-[var(--kave-muted)]" />
              <span className="truncate">{server.textChannelName}</span>
            </span>

            {/* Hover-only contextual actions */}
            <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
              <button
                type="button"
                onClick={handleCopyInvite}
                title="Criar convite"
                className="p-0.5 text-[var(--kave-muted)] hover:text-white cursor-pointer"
              >
                {inviteCopied ? (
                  <Check className="h-3.5 w-3.5 text-[#10b981]" />
                ) : (
                  <UserPlus className="h-3.5 w-3.5" />
                )}
              </button>
              {isOwner && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenSettings();
                  }}
                  title="Editar canal / servidor"
                  className="p-0.5 text-[var(--kave-muted)] hover:text-white cursor-pointer"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Voice Channels */}
        <div>
          <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--kave-muted)]">
            Canais de Voz
          </div>
          <div
            onClick={onSelectVoiceChannel}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && onSelectVoiceChannel()}
            className={`group flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[13px] font-medium transition-colors cursor-pointer ${
              activeChannel === 'voice' && inVoiceHere
                ? 'bg-white/[0.08] text-white'
                : 'text-[var(--kave-muted)] hover:bg-white/[0.04] hover:text-[#dbdee1]'
            }`}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Volume2 className="h-4 w-4 shrink-0 text-[var(--kave-muted)]" />
              <span className="truncate">{server.voiceChannelName}</span>
            </span>

            <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
              <button
                type="button"
                onClick={handleCopyInvite}
                title="Convidar para voz"
                className="p-0.5 text-[var(--kave-muted)] hover:text-white cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Indented Voice Participants with Speaking Ring */}
          {voiceParticipants.length > 0 && (
            <div className="mt-1 space-y-0.5 pl-6 pr-1">
              {voiceParticipants.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs text-[#dbdee1] hover:bg-white/[0.03]"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <UserAvatar
                      name={p.name}
                      avatarUrl={p.avatarUrl}
                      sizeClass="h-6 w-6 text-[10px]"
                      className={p.speaking && !p.muted ? 'ring-2 ring-[#10b981]' : ''}
                    />
                    <span className="truncate text-xs">{p.name}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {p.sharing && (
                      <span className="rounded bg-[#10b981]/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[#10b981]">
                        Ao Vivo
                      </span>
                    )}
                    {p.muted && <MicOff className="h-3.5 w-3.5 text-[#ef4444]" />}
                    {p.deafened && <HeadphoneOff className="h-3.5 w-3.5 text-[#ef4444]" />}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Voice Status Panel + User Bar */}
      <UserVoiceDock
        userName={userName}
        userAvatarUrl={userProfile.avatarUrl}
        onChangeUserName={onChangeUserName}
        voiceActive={voiceActive}
        voiceControls={voiceControls}
        onOpenAudioSettings={onOpenAudioSettings}
      />
    </aside>
  );
}

interface ServerTextChannelProps {
  server: FixedServer;
  userId: string;
  messages: ChatMessage[];
  clearedNotice: string | null;
  showMembers: boolean;
  fpsMode: boolean;
  onToggleMembers: () => void;
  onDismissClearedNotice: () => void;
  onSendMessage: (text: string, imageUrl?: string) => void;
  typingUsers?: TypingUser[];
  onTypingChange?: (isTyping: boolean) => void;
  onOpenMobileNav?: () => void;
}

export function ServerTextChannel({
  server,
  messages,
  clearedNotice,
  showMembers,
  fpsMode,
  onToggleMembers,
  onDismissClearedNotice,
  onSendMessage,
  typingUsers = [],
  onTypingChange,
  onOpenMobileNav,
}: ServerTextChannelProps) {
  const [draft, setDraft] = useState('');
  const [pendingImage, setPendingImage] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastTypingRef = useRef(false);
  const onTypingChangeRef = useRef(onTypingChange);
  onTypingChangeRef.current = onTypingChange;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: fpsMode ? 'auto' : 'smooth' });
  }, [messages.length, typingUsers.length, fpsMode]);

  useEffect(() => {
    const isTyping = draft.length > 0;
    if (lastTypingRef.current !== isTyping) {
      lastTypingRef.current = isTyping;
      onTypingChangeRef.current?.(isTyping);
    }
  }, [draft]);

  useEffect(() => {
    setDraft('');
    return () => {
      if (lastTypingRef.current) {
        lastTypingRef.current = false;
        onTypingChangeRef.current?.(false);
      }
    };
  }, [server.id]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean && !pendingImage) return;
    onSendMessage(clean, pendingImage || undefined);
    setDraft('');
    setPendingImage(null);
    setImageError(null);
    setShowEmojiPicker(false);
  };

  const handleImageFile = async (file?: File | null) => {
    if (!file) return;
    setImageError(null);
    try {
      const dataUrl = await readAndCompressImage(file);
      setPendingImage(dataUrl);
      inputRef.current?.focus();
    } catch (err) {
      setImageError(err instanceof Error ? err.message : 'Erro ao carregar imagem.');
    }
  };

  const filteredMessages = searchQuery.trim()
    ? messages.filter(
        (m) =>
          m.text.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
          m.senderName.toLowerCase().includes(searchQuery.trim().toLowerCase())
      )
    : messages;

  return (
    <div className="flex flex-1 flex-col min-h-0 h-full bg-[var(--kave-bg)]">
      {/* Header do Chat */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 sm:gap-3 border-b border-black/20 px-3 sm:px-4 select-none">
        <div className="flex items-center gap-2 min-w-0">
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
          <Hash className="h-5 w-5 shrink-0 text-[var(--kave-muted)]" />
          <h3 className="truncate font-display text-sm font-bold text-[var(--kave-text)]">
            {server.textChannelName}
          </h3>
        </div>

        {/* Utilitários do Header: Toggle Membros + Busca */}
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onToggleMembers}
            title={showMembers ? 'Ocultar lista de membros' : 'Mostrar lista de membros'}
            className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
              showMembers
                ? 'text-white bg-white/[0.08]'
                : 'text-[var(--kave-muted)] hover:text-white hover:bg-white/[0.04]'
            }`}
          >
            <Users className="h-4 w-4" />
          </button>

          <div className="flex h-7 w-24 focus-within:w-36 sm:w-36 sm:focus-within:w-52 items-center gap-1.5 rounded-md border border-white/[0.05] bg-black/35 px-2.5 transition-all duration-150">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar"
              className="min-w-0 flex-1 bg-transparent text-xs text-[var(--kave-text)] placeholder:text-[var(--kave-muted)] focus:outline-none"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-[var(--kave-muted)] hover:text-white cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            ) : (
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--kave-muted)]" />
            )}
          </div>
        </div>
      </header>

      {clearedNotice && (
        <div className="mx-4 mt-3 flex items-center justify-between gap-2 rounded-lg bg-[var(--kave-surface)] px-3.5 py-2 text-xs text-[var(--kave-muted)]">
          <span>{clearedNotice}</span>
          <button
            type="button"
            onClick={onDismissClearedNotice}
            className="rounded p-0.5 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Fluxo de Mensagens + Empty State Ancorado na Base Esquerda */}
      <div className="flex-1 overflow-y-auto px-4 py-4 flex flex-col select-text">
        <div className="mt-auto space-y-4">
          {/* Cabeçalho de Boas-Vindas Alinhado à Esquerda no Fluxo */}
          {!searchQuery && (
            <div className="pb-2">
              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-[var(--kave-surface)] text-[var(--kave-text)]">
                <Hash className="h-7 w-7" />
              </div>
              <h4 className="font-display text-xl font-bold text-[var(--kave-text)]">
                Bem-vindo a #{server.textChannelName}!
              </h4>
              <p className="mt-1 text-xs text-[var(--kave-muted)]">
                Este é o começo do canal #{server.textChannelName}.
              </p>
            </div>
          )}

          {/* Lista de Mensagens */}
          {filteredMessages.length > 0 && (
            <div className="space-y-1 pt-2 border-t border-white/[0.05]">
              {filteredMessages.map((msg) => {
                return (
                  <div
                    key={msg.id}
                    className="group flex items-start gap-3 rounded-md px-2 py-1.5 hover:bg-white/[0.02]"
                  >
                    <UserAvatar
                      name={msg.senderName || 'kave'}
                      avatarUrl={msg.avatarUrl}
                      sizeClass="h-9 w-9 text-xs"
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="text-xs font-semibold text-[var(--kave-text)]">
                          {msg.senderName}
                        </span>
                        <span className="text-[10px] text-[var(--kave-muted)]">
                          {formatTime(msg.timestamp)}
                        </span>
                      </div>
                      {msg.text && (
                        <p className="mt-0.5 text-sm leading-relaxed text-[#dbdee1] whitespace-pre-wrap break-words">
                          {renderMessageText(msg.text)}
                        </p>
                      )}
                      {msg.imageUrl && (
                        <button
                          type="button"
                          onClick={() => setLightboxUrl(msg.imageUrl!)}
                          className="mt-1.5 block overflow-hidden rounded-lg border border-white/[0.06] bg-black/30 hover:opacity-95 transition-opacity cursor-pointer"
                        >
                          <img
                            src={msg.imageUrl}
                            alt="Imagem enviada"
                            className="max-h-72 max-w-full sm:max-w-sm object-contain"
                          />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <TypingIndicator users={typingUsers} />
          <div ref={bottomRef} />
        </div>
      </div>

      {/* Barra de Input Integrada (sem botão quadrado separado na direita) */}
      <div className="relative px-4 pb-5 pt-1 shrink-0">
        {showEmojiPicker && (
          <div className="absolute bottom-16 right-4 z-30 flex items-center gap-1 rounded-lg bg-[var(--kave-userbar)] p-2 shadow-xl border border-white/[0.06]">
            {QUICK_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  setDraft((prev) => prev + emoji);
                  setShowEmojiPicker(false);
                  inputRef.current?.focus();
                }}
                className="flex h-8 w-8 items-center justify-center rounded-md text-base hover:bg-[var(--kave-surface)] cursor-pointer"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        {pendingImage && (
          <div className="mb-2 flex items-center gap-2 rounded-lg bg-[var(--kave-surface)] p-2">
            <div className="relative inline-block">
              <img
                src={pendingImage}
                alt="Pré-visualização"
                className="h-20 w-auto max-w-[160px] rounded-md object-cover border border-white/[0.08]"
              />
              <button
                type="button"
                onClick={() => setPendingImage(null)}
                title="Remover imagem"
                className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#ef4444] text-white shadow cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>
        )}

        {imageError && (
          <div className="mb-2 text-xs text-[#ef4444]">{imageError}</div>
        )}

        <form
          onSubmit={handleSubmit}
          className="flex items-center gap-3 rounded-[8px] bg-[var(--kave-surface)] px-3.5 py-2.5"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              handleImageFile(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Enviar imagem"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-[#b5bac1] hover:bg-white/[0.15] hover:text-white transition-colors cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>

          <input
            ref={inputRef}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={(e) => {
              const items = e.clipboardData?.items;
              if (!items) return;
              for (const item of items) {
                if (item.type.startsWith('image/')) {
                  e.preventDefault();
                  handleImageFile(item.getAsFile());
                  break;
                }
              }
            }}
            placeholder={`Conversar em #${server.textChannelName}`}
            maxLength={1000}
            className="min-w-0 flex-1 bg-transparent text-sm text-[var(--kave-text)] placeholder:text-[var(--kave-muted)] focus:outline-none"
          />

          <button
            type="button"
            onClick={() => setShowEmojiPicker((v) => !v)}
            title="Inserir emoji"
            className="flex h-6 w-6 shrink-0 items-center justify-center text-[var(--kave-muted)] hover:text-white transition-colors cursor-pointer"
          >
            <Smile className="h-4 w-4" />
          </button>

          <button
            type="submit"
            disabled={!draft.trim() && !pendingImage}
            title="Enviar mensagem"
            className="flex md:hidden h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[var(--kave-primary)] text-white hover:bg-[var(--kave-primary-hover)] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </div>

      {lightboxUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            className="absolute top-4 right-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="Imagem ampliada"
            className="max-h-[90vh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}

interface ServerMembersSidebarProps {
  server: FixedServer;
  members: PublicUser[];
  voiceParticipants: Participant[];
  currentUserId: string;
  friends: PublicUser[];
  isOpen: boolean;
  onCloseMobile?: () => void;
  onOpenDmWithFriend: (friend: PublicUser) => void;
  onSendFriendRequest: (toUserId: string) => Promise<boolean>;
  onKickMember?: (targetUserId: string) => Promise<{ ok: boolean; error?: string }>;
  onBanMember?: (targetUserId: string) => Promise<{ ok: boolean; error?: string }>;
}

export function ServerMembersSidebar({
  server,
  members,
  voiceParticipants,
  currentUserId,
  friends,
  isOpen,
  onCloseMobile,
  onOpenDmWithFriend,
  onSendFriendRequest,
  onKickMember,
  onBanMember,
}: ServerMembersSidebarProps) {
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [sentRequestIds, setSentRequestIds] = useState<Record<string, boolean>>({});

  if (!isOpen) return null;

  const voiceNames = new Set(voiceParticipants.map((p) => p.name.trim().toLowerCase()));
  const friendIds = new Set(friends.map((f) => f.id));

  const onlineMembers = members.filter((m) => m.online);
  const offlineMembers = members.filter((m) => !m.online);

  const renderMemberRow = (member: PublicUser) => {
    const isSelf = member.id === currentUserId;
    const isOwner = member.id === server.ownerId;
    const isInVoice = member.online && voiceNames.has(member.name.trim().toLowerCase());
    const isFriend = friendIds.has(member.id);
    const isExpanded = selectedMemberId === member.id && !isSelf;

    return (
      <div key={member.id} className="space-y-1">
        <button
          type="button"
          onClick={() => {
            if (!isSelf) {
              setSelectedMemberId((curr) => (curr === member.id ? null : member.id));
            }
          }}
          className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left transition-colors ${
            isSelf ? 'cursor-default' : 'cursor-pointer hover:bg-white/[0.04]'
          } ${member.online ? 'opacity-100' : 'opacity-45'}`}
        >
          <UserAvatar
            name={member.name || 'Membro'}
            avatarUrl={member.avatarUrl}
            sizeClass="h-8 w-8 text-xs"
          >
            <span
              className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full ring-[3px] ring-[var(--kave-sidebar)]"
              style={{
                backgroundColor: member.online ? 'var(--kave-online)' : 'var(--kave-muted)',
              }}
            />
          </UserAvatar>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-xs font-medium text-[var(--kave-text)]">
                {member.name}
              </span>
              {isOwner && (
                <span title="Criador do Servidor">
                  <Crown className="h-3 w-3 shrink-0 text-[#f59e0b]" />
                </span>
              )}
              {isInVoice && (
                <span title="Na voz">
                  <Volume2 className="h-3 w-3 shrink-0 text-[#10b981]" />
                </span>
              )}
            </div>
          </div>
        </button>

        {isExpanded && (
          <div className="mx-2 space-y-1.5 rounded-md bg-[var(--kave-userbar)] p-1.5">
            <div className="flex items-center gap-1.5">
              {isFriend ? (
                <button
                  type="button"
                  onClick={() => onOpenDmWithFriend(member)}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-semibold bg-[var(--kave-primary)] text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] transition-colors cursor-pointer"
                >
                  <MessageSquare className="h-3 w-3" />
                  Mensagem
                </button>
              ) : (
                <button
                  type="button"
                  disabled={Boolean(sentRequestIds[member.id])}
                  onClick={async () => {
                    const ok = await onSendFriendRequest(member.id);
                    if (ok) {
                      setSentRequestIds((prev) => ({ ...prev, [member.id]: true }));
                    }
                  }}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded bg-[var(--kave-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--kave-text)] hover:bg-[var(--kave-surface-hover)] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <UserPlus className="h-3 w-3" />
                  {sentRequestIds[member.id] ? 'Enviado' : 'Adicionar'}
                </button>
              )}
            </div>

            {currentUserId === server.ownerId && !isOwner && (onKickMember || onBanMember) && (
              <div className="flex items-center gap-1.5 pt-0.5 border-t border-[var(--kave-border)]">
                {onKickMember && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!window.confirm(`Expulsar ${member.name} do servidor?`)) return;
                      await onKickMember(member.id);
                      setSelectedMemberId(null);
                    }}
                    className="flex flex-1 items-center justify-center gap-1 rounded bg-amber-500/15 px-2 py-1 text-[10px] font-semibold text-amber-300 hover:bg-amber-500/25 transition-colors cursor-pointer"
                    title="Expulsar membro"
                  >
                    <UserMinus className="h-3 w-3" />
                    Expulsar
                  </button>
                )}
                {onBanMember && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!window.confirm(`Banir permanentemente ${member.name} do servidor?`)) return;
                      await onBanMember(member.id);
                      setSelectedMemberId(null);
                    }}
                    className="flex flex-1 items-center justify-center gap-1 rounded bg-rose-500/15 px-2 py-1 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/25 transition-colors cursor-pointer"
                    title="Banir membro"
                  >
                    <Ban className="h-3 w-3" />
                    Banir
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {onCloseMobile && (
        <div
          className="fixed inset-0 z-30 bg-black/60 md:hidden"
          onClick={onCloseMobile}
        />
      )}
      <aside className="fixed inset-y-0 right-0 z-40 flex h-full w-64 shrink-0 flex-col bg-[var(--kave-sidebar)] shadow-2xl md:static md:w-60 md:shadow-none select-none">
        {/* Top 48px Header Spacer to align with Server & Chat headers */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-black/20 px-4">
          <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--kave-muted)]">
            Membros
          </span>
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="md:hidden flex h-7 w-7 items-center justify-center rounded-md text-[var(--kave-muted)] hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      <div className="flex-1 overflow-y-auto px-2 py-3 space-y-5">
        <div>
          <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--kave-muted)]">
            Online — {onlineMembers.length}
          </div>
          <div className="space-y-0.5">{onlineMembers.map(renderMemberRow)}</div>
        </div>

        {offlineMembers.length > 0 && (
          <div>
            <div className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--kave-muted)]">
              Offline — {offlineMembers.length}
            </div>
            <div className="space-y-0.5">{offlineMembers.map(renderMemberRow)}</div>
          </div>
        )}
      </div>
      </aside>
    </>
  );
}

interface ServerSettingsModalProps {
  server: FixedServer;
  currentUserId?: string;
  isOpen: boolean;
  onClose: () => void;
  onUpdateServer: (patch: {
    name?: string;
    password?: string;
    regenerateInvite?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  onDeleteServer: () => Promise<{ ok: boolean; error?: string }>;
  onLeaveServer?: () => Promise<{ ok: boolean; error?: string }>;
}

export function ServerSettingsModal({
  server,
  currentUserId,
  isOpen,
  onClose,
  onUpdateServer,
  onDeleteServer,
  onLeaveServer,
}: ServerSettingsModalProps) {
  const isOwner = !currentUserId || !server.ownerId || server.ownerId === currentUserId;
  const [editName, setEditName] = useState(server.name);
  const [editPassword, setEditPassword] = useState('');
  const [removePassword, setRemovePassword] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setEditName(server.name);
      setEditPassword('');
      setRemovePassword(false);
      setSettingsError(null);
      setConfirmDelete(false);
    }
  }, [isOpen, server.name]);

  if (!isOpen) return null;

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsError(null);
    const patch: { name?: string; password?: string } = {
      name: editName.trim() || server.name,
    };
    if (removePassword) {
      patch.password = '';
    } else if (editPassword.trim()) {
      patch.password = editPassword.trim();
    }

    const res = await onUpdateServer(patch);
    setSavingSettings(false);
    if (!res.ok) {
      setSettingsError(res.error || 'Não foi possível salvar as alterações.');
      return;
    }
    onClose();
  };

  const handleRegenerateInvite = async () => {
    setSavingSettings(true);
    setSettingsError(null);
    const res = await onUpdateServer({ regenerateInvite: true });
    setSavingSettings(false);
    if (!res.ok) {
      setSettingsError(res.error || 'Não foi possível gerar novo convite.');
    }
  };

  const handleDelete = async () => {
    setSavingSettings(true);
    const res = await onDeleteServer();
    setSavingSettings(false);
    if (!res.ok) {
      setSettingsError(res.error || 'Não foi possível excluir o servidor.');
    }
  };

  const handleLeave = async () => {
    if (!onLeaveServer) return;
    setSavingSettings(true);
    setSettingsError(null);
    const res = await onLeaveServer();
    setSavingSettings(false);
    if (!res.ok) {
      setSettingsError(res.error || 'Não foi possível sair do servidor.');
      return;
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl bg-[var(--kave-surface)] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between">
          <h3 className="font-display text-base font-bold text-[var(--kave-text)]">
            Configurações do Servidor
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--kave-muted)] hover:bg-[var(--kave-surface-hover)] hover:text-[var(--kave-text)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!isOwner ? (
          <div className="space-y-4">
            <div className="rounded-lg bg-[var(--kave-userbar)] p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[var(--kave-muted)]">Servidor</span>
                <span className="font-semibold text-[var(--kave-text)]">{server.name}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--kave-muted)]">Código de Convite</span>
                <span className="font-mono text-[var(--kave-primary)]">{server.inviteCode}</span>
              </div>
            </div>

            {settingsError && (
              <div className="rounded-lg bg-[#ef4444] px-3 py-2 text-xs font-medium text-white">
                {settingsError}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-3 border-t border-white/[0.06]">
              {onLeaveServer ? (
                <button
                  type="button"
                  disabled={savingSettings}
                  onClick={handleLeave}
                  className="flex items-center gap-1.5 rounded-lg bg-[#ef4444]/15 px-3.5 py-2 text-xs font-semibold text-[#ef4444] hover:bg-[#ef4444] hover:text-white transition-colors cursor-pointer disabled:opacity-40"
                >
                  {savingSettings ? 'Saindo...' : 'Sair do Servidor'}
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-[var(--kave-userbar)] px-4 py-2 text-xs font-medium text-[var(--kave-muted)] hover:text-[var(--kave-text)] cursor-pointer"
              >
                Fechar
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSaveSettings} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--kave-muted)]">
              Nome do Servidor
            </label>
            <input
              type="text"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              maxLength={32}
              required
              className="w-full rounded-lg bg-[var(--kave-userbar)] px-3.5 py-2.5 text-sm text-[var(--kave-text)] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 flex items-center justify-between text-xs font-medium text-[var(--kave-muted)]">
              <span>Código de Convite</span>
              <span className="font-mono text-[var(--kave-primary)]">
                {server.inviteCode}
              </span>
            </label>
            <button
              type="button"
              disabled={savingSettings}
              onClick={handleRegenerateInvite}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--kave-userbar)] px-3 py-2 text-xs font-medium text-[var(--kave-text)] hover:bg-[var(--kave-sidebar)] transition-colors cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Gerar Novo Link de Convite
            </button>
          </div>

          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[var(--kave-muted)]">
              <Lock className="h-3 w-3" />
              Senha {server.hasPassword ? '(em branco para manter)' : '(opcional)'}
            </label>
            <input
              type="password"
              value={editPassword}
              disabled={removePassword}
              onChange={(e) => setEditPassword(e.target.value)}
              placeholder={
                removePassword
                  ? 'A senha será removida'
                  : server.hasPassword
                  ? '••••••••'
                  : 'Adicionar senha'
              }
              maxLength={32}
              className="w-full rounded-lg bg-[var(--kave-userbar)] px-3.5 py-2.5 text-sm text-[var(--kave-text)] placeholder:text-[var(--kave-muted)] focus:outline-none disabled:opacity-45"
            />
            {server.hasPassword && (
              <label className="mt-2 flex items-center gap-2 text-xs text-[var(--kave-muted)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={removePassword}
                  onChange={(e) => {
                    setRemovePassword(e.target.checked);
                    if (e.target.checked) setEditPassword('');
                  }}
                  className="accent-[var(--kave-primary)] cursor-pointer"
                />
                Remover senha
              </label>
            )}
          </div>

          {settingsError && (
            <div className="rounded-lg bg-[#ef4444] px-3 py-2 text-xs font-medium text-white">
              {settingsError}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-3 border-t border-white/[0.06]">
            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold text-[#ef4444] hover:bg-[#ef4444] hover:text-white transition-colors cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Excluir Servidor
              </button>
            ) : (
              <button
                type="button"
                disabled={savingSettings}
                onClick={handleDelete}
                className="flex items-center gap-1.5 rounded-lg bg-[#ef4444] px-3 py-2 text-xs font-semibold text-white hover:bg-[#dc2626] transition-colors cursor-pointer"
              >
                Confirmar Exclusão
              </button>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-[var(--kave-userbar)] px-4 py-2 text-xs font-medium text-[var(--kave-muted)] hover:text-[var(--kave-text)] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingSettings || !editName.trim()}
                className="rounded-lg bg-[var(--kave-primary)] px-5 py-2 text-xs font-semibold text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] disabled:opacity-40 cursor-pointer"
              >
                {savingSettings ? 'Salvando...' : 'Salvar'}
              </button>
            </div>
          </div>
        </form>
        )}
      </div>
    </div>
  );
}
