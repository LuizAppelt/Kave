import { useEffect, useState } from 'react';
import { ArrowRight, Check, Copy, Link2, Plus, X } from 'lucide-react';
import type { FixedServer } from '../types';
import { buildInviteLink } from '../lib/social';

export interface ServerCreateJoinProps {
  onCreateServer: (
    name: string,
    password?: string
  ) => Promise<{ ok: boolean; error?: string; server?: FixedServer }>;
  onJoinServerByInvite: (
    inviteInput: string,
    password?: string
  ) => Promise<{
    ok: boolean;
    error?: string;
    authRequired?: boolean;
  }>;
  initialTab?: 'create' | 'join';
  onDone?: () => void;
  showDoneButton?: boolean;
  autoFocus?: boolean;
}

export function ServerCreateJoinPanel({
  onCreateServer,
  onJoinServerByInvite,
  initialTab = 'create',
  onDone,
  showDoneButton = false,
  autoFocus = false,
}: ServerCreateJoinProps) {
  const [tab, setTab] = useState<'create' | 'join'>(initialTab);
  const [serverName, setServerName] = useState('');
  const [createdServer, setCreatedServer] = useState<FixedServer | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [inviteInput, setInviteInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const generatedLink = createdServer ? buildInviteLink(createdServer.inviteCode) : '';

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = serverName.trim();
    if (!clean) return;
    setSubmitting(true);
    setError(null);
    const res = await onCreateServer(clean);
    setSubmitting(false);
    if (!res.ok || !res.server) {
      setError(res.error || 'Não foi possível criar o servidor.');
      return;
    }
    setCreatedServer(res.server);
  };

  const handleCopyLink = () => {
    if (!generatedLink) return;
    navigator.clipboard?.writeText(generatedLink);
    setInviteCopied(true);
    setTimeout(() => setInviteCopied(false), 1800);
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = inviteInput.trim();
    if (!clean) return;
    setSubmitting(true);
    setError(null);
    const res = await onJoinServerByInvite(clean);
    setSubmitting(false);
    if (res.authRequired) {
      setInviteInput('');
      onDone?.();
      return;
    }
    if (!res.ok) {
      setError(res.error || 'Convite inválido.');
      return;
    }
    setInviteInput('');
    onDone?.();
  };

  return (
    <div>
      {/* Subtle Native Segmented Control (no loud purple tab fill) */}
      <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg bg-[var(--kave-userbar)] p-1">
        <button
          type="button"
          onClick={() => {
            setTab('create');
            setError(null);
          }}
          className={`flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-medium transition-colors cursor-pointer ${
            tab === 'create'
              ? 'bg-white/[0.08] text-white'
              : 'text-[var(--kave-muted)] hover:text-[var(--kave-text)]'
          }`}
        >
          <Plus className="h-3.5 w-3.5" />
          Criar Servidor
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('join');
            setError(null);
          }}
          className={`flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-medium transition-colors cursor-pointer ${
            tab === 'join'
              ? 'bg-white/[0.08] text-white'
              : 'text-[var(--kave-muted)] hover:text-[var(--kave-text)]'
          }`}
        >
          <Link2 className="h-3.5 w-3.5" />
          Entrar com Convite
        </button>
      </div>

      {tab === 'create' ? (
        <div className="space-y-4">
          <form onSubmit={handleCreate} className="space-y-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--kave-muted)]">
                Nome do servidor
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  autoFocus={autoFocus}
                  disabled={Boolean(createdServer)}
                  value={serverName}
                  onChange={(e) => setServerName(e.target.value)}
                  placeholder="Ex: Squad"
                  maxLength={32}
                  required
                  className="min-w-0 flex-1 rounded-lg bg-[var(--kave-userbar)] px-3.5 py-2 text-sm text-[var(--kave-text)] placeholder:text-[var(--kave-muted)] focus:ring-1 focus:ring-white/15 focus:outline-none disabled:opacity-60"
                />
                {!createdServer && (
                  <button
                    type="submit"
                    disabled={!serverName.trim() || submitting}
                    className="shrink-0 rounded-lg bg-[var(--kave-primary)] px-4 py-2 text-xs font-semibold text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] disabled:opacity-40 cursor-pointer"
                  >
                    {submitting ? '...' : 'Criar'}
                  </button>
                )}
              </div>
            </div>
          </form>

          {/* Generated Invite Link */}
          {createdServer && (
            <div className="space-y-3 border-t border-white/[0.06] pt-3">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--kave-muted)]">
                  Link de convite
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    readOnly
                    value={generatedLink}
                    onFocus={(e) => e.currentTarget.select()}
                    className="min-w-0 flex-1 rounded-lg bg-[var(--kave-userbar)] px-3 py-2 text-xs font-mono text-[var(--kave-text)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--kave-surface)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--kave-surface-hover)] cursor-pointer"
                  >
                    {inviteCopied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#10b981]" />
                        Copiado
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copiar
                      </>
                    )}
                  </button>
                </div>
              </div>

              {showDoneButton && onDone && (
                <button
                  type="button"
                  onClick={onDone}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--kave-primary)] py-2 text-xs font-semibold text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] cursor-pointer"
                >
                  Abrir servidor
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          {error && (
            <div className="rounded-lg bg-[#ef4444]/15 px-3 py-2 text-xs font-medium text-[#ef4444]">
              {error}
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={handleJoin} className="space-y-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--kave-muted)]">
              Link ou código de convite
            </label>
            <input
              type="text"
              autoFocus={autoFocus}
              value={inviteInput}
              onChange={(e) => setInviteInput(e.target.value)}
              placeholder="Cole o link ou código..."
              required
              className="w-full rounded-lg bg-[var(--kave-userbar)] px-3.5 py-2 text-sm text-[var(--kave-text)] placeholder:text-[var(--kave-muted)] focus:ring-1 focus:ring-white/15 focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-lg bg-[#ef4444]/15 px-3 py-2 text-xs font-medium text-[#ef4444]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={!inviteInput.trim() || submitting}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--kave-primary)] py-2.5 text-xs font-semibold text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] disabled:opacity-40 cursor-pointer"
          >
            {submitting ? 'Entrando...' : 'Entrar no Servidor'}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </form>
      )}
    </div>
  );
}

interface ServerActionModalProps extends Omit<ServerCreateJoinProps, 'onDone' | 'showDoneButton' | 'autoFocus'> {
  isOpen: boolean;
  onClose: () => void;
}

export function ServerActionModal({
  isOpen,
  onClose,
  onCreateServer,
  onJoinServerByInvite,
  initialTab = 'create',
}: ServerActionModalProps) {
  const [modalKey, setModalKey] = useState(0);

  useEffect(() => {
    if (isOpen) setModalKey((k) => k + 1);
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-xl bg-[var(--kave-sidebar)] p-5 shadow-2xl border border-white/[0.05]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="font-display text-sm font-bold text-[var(--kave-text)]">
            Adicionar Servidor
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--kave-muted)] hover:bg-white/[0.06] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ServerCreateJoinPanel
          key={modalKey}
          onCreateServer={onCreateServer}
          onJoinServerByInvite={onJoinServerByInvite}
          initialTab={initialTab}
          onDone={onClose}
          showDoneButton
          autoFocus
        />
      </div>
    </div>
  );
}
