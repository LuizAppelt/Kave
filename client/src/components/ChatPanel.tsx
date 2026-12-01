import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Headphones, Menu, Plus, Send, Smile, Users, X } from 'lucide-react';
import type { Conversation } from '../types';
import { UserAvatar } from './UserAvatar';
import { TypingIndicator, type TypingUser } from './TypingIndicator';
import { readAndCompressImage } from '../lib/imageUpload';

interface ChatPanelProps {
  conversation: Conversation;
  currentUserId: string;
  currentUserAvatarUrl?: string | null;
  onSendMessage: (conversationId: string, text: string, imageUrl?: string) => void;
  onCallInRoom: (conversation: Conversation) => void;
  onJoinRoomCode: (roomId: string) => void;
  onBackToLobby: () => void;
  typingUsers?: TypingUser[];
  onTypingChange?: (conversationId: string, isTyping: boolean) => void;
  onOpenMobileNav?: () => void;
}

const ROOM_INVITE_RE = /\[SALA:([A-Z0-9]{4,12})\]/i;
const QUICK_EMOJIS = ['👍', '🔥', '😂', '❤️', '🎧', '🚀', '✨', '👏'];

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

export function ChatPanel({
  conversation,
  currentUserId,
  currentUserAvatarUrl,
  onSendMessage,
  onCallInRoom,
  onJoinRoomCode,
  onBackToLobby,
  typingUsers = [],
  onTypingChange,
  onOpenMobileNav,
}: ChatPanelProps) {
  const [draft, setDraft] = useState('');
  const [pendingImage, setPendingImage] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastTypingRef = useRef(false);
  const onTypingChangeRef = useRef(onTypingChange);
  onTypingChangeRef.current = onTypingChange;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [conversation.id, conversation.messages.length, typingUsers.length]);

  useEffect(() => {
    const isTyping = draft.length > 0;
    if (lastTypingRef.current !== isTyping) {
      lastTypingRef.current = isTyping;
      onTypingChangeRef.current?.(conversation.id, isTyping);
    }
  }, [draft, conversation.id]);

  useEffect(() => {
    setDraft('');
    return () => {
      if (lastTypingRef.current) {
        lastTypingRef.current = false;
        onTypingChangeRef.current?.(conversation.id, false);
      }
    };
  }, [conversation.id]);

  const otherMember =
    conversation.type === 'dm'
      ? conversation.members.find((m) => m.id !== currentUserId) || conversation.members[0]
      : null;

  const isDmOnline = Boolean(otherMember?.online);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean && !pendingImage) return;
    onSendMessage(conversation.id, clean, pendingImage || undefined);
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

  return (
    <div className="flex flex-1 flex-col min-h-0 bg-[var(--kave-bg)]">
      {/* Header */}
      <header className="flex h-12 items-center justify-between gap-2 sm:gap-3 px-3 sm:px-6 shadow-[0_1px_0_rgba(255,255,255,0.04)] shrink-0">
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

          <button
            type="button"
            onClick={onBackToLobby}
            title="Voltar ao Lobby"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--kave-surface)] text-[var(--kave-muted)] hover:text-white transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>

          {conversation.type === 'group' ? (
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--kave-secondary-border)] bg-[var(--kave-secondary-soft)] text-[var(--kave-secondary)]">
              <Users className="h-3.5 w-3.5" />
            </div>
          ) : (
            <UserAvatar
              name={conversation.name || 'K'}
              avatarUrl={otherMember?.avatarUrl}
              sizeClass="h-7 w-7 text-[11px]"
            >
              <span
                className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full ring-[3px] ring-[var(--kave-bg)]"
                style={{
                  backgroundColor: isDmOnline ? 'var(--kave-online)' : 'var(--kave-muted)',
                  opacity: isDmOnline ? 1 : 0.45,
                }}
              />
            </UserAvatar>
          )}

          <div className="min-w-0 flex items-center gap-2">
            <h2 className="truncate font-display text-[15px] font-semibold text-white">
              {conversation.name}
            </h2>
            {conversation.type === 'group' && (
              <span className="text-xs text-[var(--kave-muted)]">
                ({conversation.members.length})
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onCallInRoom(conversation)}
            className="flex items-center gap-1.5 rounded-md bg-[var(--kave-primary)] px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] transition-colors cursor-pointer"
          >
            <Headphones className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Chamar na Sala</span>
            <span className="sm:hidden">Chamar</span>
          </button>
        </div>
      </header>

      {/* Messages Flow (anchored to bottom-left) */}
      <div className="flex flex-1 flex-col overflow-y-auto px-6 pt-5 pb-2 select-text">
        <div className="mt-auto">
          {/* Welcome Header at bottom-left of message flow */}
          <div className="mb-6">
            <UserAvatar
              name={conversation.name || 'K'}
              avatarUrl={otherMember?.avatarUrl}
              sizeClass="h-16 w-16 text-xl"
              className="mb-3"
            />
            <h3 className="font-display text-2xl font-bold text-white">
              {conversation.name}
            </h3>
            <p className="mt-1 text-sm text-[var(--kave-muted)]">
              Este é o começo do seu histórico de mensagens diretas com{' '}
              <span className="font-medium text-[var(--kave-text)]">{conversation.name}</span>.
            </p>
          </div>

          {conversation.messages.length > 0 && (
            <div className="space-y-3 pb-2">
              {conversation.messages.map((msg) => {
                const inviteMatch = msg.text.match(ROOM_INVITE_RE);
                const inviteCode = inviteMatch ? inviteMatch[1].toUpperCase() : null;
                const msgMember = conversation.members.find((m) => m.id === msg.senderId);
                const msgAvatarUrl =
                  msg.senderId === currentUserId
                    ? currentUserAvatarUrl
                    : msgMember?.avatarUrl;

                return (
                  <div
                    key={msg.id}
                    className="group flex items-start gap-3.5 rounded-md px-2 py-1 -mx-2 hover:bg-white/[0.02] transition-colors"
                  >
                    <UserAvatar
                      name={msg.senderName || 'K'}
                      avatarUrl={msgAvatarUrl}
                      sizeClass="h-9 w-9 text-xs"
                      className="mt-0.5"
                      title={msg.senderName}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="text-[14px] font-semibold text-white">
                          {msg.senderName}
                        </span>
                        <span className="text-[11px] text-[var(--kave-muted)]">
                          {formatTime(msg.timestamp)}
                        </span>
                      </div>
                      {msg.text && (
                        <p className="mt-0.5 text-[14px] leading-relaxed text-[var(--kave-text)] whitespace-pre-wrap break-words">
                          {msg.text}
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
                      {inviteCode && (
                        <button
                          type="button"
                          onClick={() => onJoinRoomCode(inviteCode)}
                          className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-[var(--kave-secondary-soft)] border border-[var(--kave-secondary-border)] px-3 py-1.5 text-xs font-semibold text-[var(--kave-secondary)] hover:bg-[var(--kave-secondary)] hover:text-black transition-colors cursor-pointer"
                        >
                          <Headphones className="h-3.5 w-3.5" />
                          Entrar na sala #{inviteCode}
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

      {/* Integrated Message Input Bar (Elevation Level 4: #272930) */}
      <div className="px-6 pb-5 pt-1 shrink-0">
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
          className="relative flex items-center gap-2.5 rounded-[8px] bg-[var(--kave-surface)] px-3.5 py-2.5 focus-within:ring-1 focus-within:ring-white/15 transition-shadow"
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
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-[var(--kave-muted)] hover:bg-white/20 hover:text-white transition-colors cursor-pointer"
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
            placeholder={`Conversar com ${conversation.name}`}
            maxLength={1000}
            className="flex-1 bg-transparent text-[14px] text-white placeholder:text-[var(--kave-muted)] focus:outline-none"
          />

          <div className="relative flex items-center">
            <button
              type="button"
              onClick={() => setShowEmojiPicker((v) => !v)}
              title="Inserir emoji"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--kave-muted)] hover:text-white transition-colors cursor-pointer"
            >
              <Smile className="h-4 w-4" />
            </button>

            {showEmojiPicker && (
              <div className="absolute bottom-9 right-0 z-30 flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[var(--kave-sidebar)] p-1.5 shadow-xl">
                {QUICK_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      setDraft((prev) => `${prev}${emoji}`);
                      setShowEmojiPicker(false);
                      inputRef.current?.focus();
                    }}
                    className="flex h-7 w-7 items-center justify-center rounded hover:bg-white/10 text-sm cursor-pointer"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
          </div>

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
