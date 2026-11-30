import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Headphones, MessageSquare, Send, Users } from 'lucide-react';
import type { Conversation } from '../types';
import { getAvatarStyle } from '../lib/sfx';

interface ChatPanelProps {
  conversation: Conversation;
  currentUserId: string;
  onSendMessage: (conversationId: string, text: string) => void;
  onCallInRoom: (conversation: Conversation) => void;
  onJoinRoomCode: (roomId: string) => void;
  onBackToLobby: () => void;
}

const ROOM_INVITE_RE = /\[SALA:([A-Z0-9]{4,12})\]/i;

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
  onSendMessage,
  onCallInRoom,
  onJoinRoomCode,
  onBackToLobby,
}: ChatPanelProps) {
  const [draft, setDraft] = useState('');
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [conversation.id, conversation.messages.length]);

  const otherMember =
    conversation.type === 'dm'
      ? conversation.members.find((m) => m.id !== currentUserId) || conversation.members[0]
      : null;

  const isDmOnline = Boolean(otherMember?.online);
  const avatarClass = getAvatarStyle(conversation.name || 'kave');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean) return;
    onSendMessage(conversation.id, clean);
    setDraft('');
  };

  return (
    <div className="flex flex-1 flex-col min-h-0 bg-[var(--kave-bg)]">
      {/* Header */}
      <header className="flex items-center justify-between gap-3 px-6 py-3.5 border-b border-[var(--kave-border-subtle)] bg-[var(--kave-surface)]/50 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackToLobby}
            title="Voltar ao Lobby"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] text-[var(--kave-muted)] hover:text-[var(--kave-text)] hover:border-[var(--kave-border)] transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>

          {conversation.type === 'group' ? (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--kave-secondary-border)] bg-[var(--kave-secondary-soft)] text-[var(--kave-secondary)]">
              <Users className="h-4 w-4" />
            </div>
          ) : (
            <div
              className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-xs font-semibold uppercase ${avatarClass}`}
            >
              {(conversation.name || 'K')[0]}
              <span
                className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--kave-bg)]"
                style={{
                  backgroundColor: isDmOnline ? 'var(--kave-online)' : 'var(--kave-muted)',
                  opacity: isDmOnline ? 1 : 0.45,
                }}
              />
            </div>
          )}

          <div className="min-w-0">
            <h2 className="truncate font-display text-sm font-bold text-[var(--kave-text)]">
              {conversation.name}
            </h2>
            <p className="text-[11px] text-[var(--kave-muted)] truncate">
              {conversation.type === 'group'
                ? `${conversation.members.length} ${
                    conversation.members.length === 1 ? 'membro' : 'membros'
                  }`
                : isDmOnline
                ? 'Online agora'
                : 'Offline'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onCallInRoom(conversation)}
            className="flex items-center gap-1.5 rounded-xl bg-[var(--kave-primary)] px-3.5 py-2 text-xs font-semibold text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] transition-colors cursor-pointer"
          >
            <Headphones className="h-3.5 w-3.5" />
            Chamar na Sala
          </button>
          <button
            type="button"
            onClick={onBackToLobby}
            className="hidden sm:flex items-center gap-1.5 rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-3 py-2 text-xs font-medium text-[var(--kave-muted)] hover:text-[var(--kave-text)] hover:border-[var(--kave-border)] transition-colors cursor-pointer"
          >
            Voltar ao Lobby
          </button>
        </div>
      </header>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-3 select-text">
        {conversation.messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center py-12">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--kave-border-subtle)] bg-[var(--kave-surface)] text-[var(--kave-muted)]">
              <MessageSquare className="h-5 w-5" />
            </div>
            <p className="text-sm font-medium text-[var(--kave-text)]">
              Nenhuma mensagem ainda
            </p>
            <p className="mt-1 max-w-xs text-xs text-[var(--kave-muted)]">
              Envie um oi para {conversation.name} ou clique em &ldquo;Chamar na Sala&rdquo; para
              iniciar uma call.
            </p>
          </div>
        ) : (
          conversation.messages.map((msg) => {
            const isOwn = msg.senderId === currentUserId;
            const inviteMatch = msg.text.match(ROOM_INVITE_RE);
            const inviteCode = inviteMatch ? inviteMatch[1].toUpperCase() : null;

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
              >
                {!isOwn && conversation.type === 'group' && (
                  <span className="mb-1 px-1 text-[10px] font-medium text-[var(--kave-muted)]">
                    {msg.senderName}
                  </span>
                )}
                <div
                  className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed border ${
                    isOwn
                      ? 'bg-[var(--kave-primary-soft)] border-[var(--kave-primary-border)] text-[var(--kave-text)] rounded-br-sm'
                      : 'bg-[var(--kave-surface)] border-[var(--kave-border-subtle)] text-[var(--kave-text)] rounded-bl-sm'
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                  {inviteCode && (
                    <button
                      type="button"
                      onClick={() => onJoinRoomCode(inviteCode)}
                      className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-[var(--kave-secondary-soft)] border border-[var(--kave-secondary-border)] px-2.5 py-1 text-xs font-semibold text-[var(--kave-secondary)] hover:bg-[var(--kave-secondary)] hover:text-black transition-colors cursor-pointer"
                    >
                      <Headphones className="h-3 w-3" />
                      Entrar na sala #{inviteCode}
                    </button>
                  )}
                  <div
                    className={`mt-1 text-[10px] text-[var(--kave-muted)] ${
                      isOwn ? 'text-right' : 'text-left'
                    }`}
                  >
                    {formatTime(msg.timestamp)}
                  </div>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input Bar */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 border-t border-[var(--kave-border-subtle)] bg-[var(--kave-surface)]/40 px-6 py-3.5 shrink-0"
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={`Mensagem para ${conversation.name}...`}
          maxLength={1000}
          className="flex-1 rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-4 py-2.5 text-sm text-[var(--kave-text)] placeholder:text-[var(--kave-muted)] focus:border-[var(--kave-secondary)] focus:outline-none"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--kave-primary)] text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
          title="Enviar mensagem"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
