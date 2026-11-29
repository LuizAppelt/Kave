import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BellOff,
  Check,
  Copy,
  Hash,
  Headphones,
  Mic,
  MicOff,
  Palette,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Tv,
  Volume2,
  Zap,
} from 'lucide-react';
import {
  DEFAULT_CUSTOM_THEME,
  KAVE_THEMES,
  type CustomThemeColors,
  type InputProfile,
  type RecentRoom,
  type ThemeId,
} from '../types';
import { createMicSession, type MicSession } from '../lib/audio';
import { getAvatarStyle } from '../lib/sfx';
import { decodeThemeCode, encodeThemeCode } from '../lib/theme';
import { KaveWordmark } from './KaveLogo';

interface HomeViewProps {
  userName: string;
  onChangeUserName: (name: string) => void;
  inputProfile: InputProfile;
  onChangeInputProfile: (profile: InputProfile) => void;
  selectedMicId: string;
  onChangeMicId: (id: string) => void;
  selectedOutputId: string;
  onChangeOutputId: (id: string) => void;
  fpsMode: boolean;
  onToggleFpsMode: () => void;
  sfxEnabled: boolean;
  onToggleSfx: () => void;
  theme: ThemeId;
  onChangeTheme: (theme: ThemeId) => void;
  customTheme: CustomThemeColors;
  onChangeCustomTheme: (colors: CustomThemeColors) => void;
  recentRooms: RecentRoom[];
  onRemoveRecentRoom: (id: string) => void;
  onJoinRoom: (roomId: string, label?: string) => void;
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function HomeView({
  userName,
  onChangeUserName,
  inputProfile,
  onChangeInputProfile,
  selectedMicId,
  onChangeMicId,
  selectedOutputId,
  onChangeOutputId,
  fpsMode,
  onToggleFpsMode,
  sfxEnabled,
  onToggleSfx,
  theme,
  onChangeTheme,
  customTheme,
  onChangeCustomTheme,
  recentRooms,
  onRemoveRecentRoom,
  onJoinRoom,
}: HomeViewProps) {
  const [roomCodeInput, setRoomCodeInput] = useState('');
  const [editingName, setEditingName] = useState(false);
  const [showThemeMenu, setShowThemeMenu] = useState(false);
  const [themeCodeInput, setThemeCodeInput] = useState('');
  const [themeCopied, setThemeCopied] = useState(false);
  const [themeImportError, setThemeImportError] = useState(false);
  const themeMenuRef = useRef<HTMLDivElement | null>(null);
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [testingMic, setTestingMic] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);

  const micSessionRef = useRef<MicSession | null>(null);
  const rafRef = useRef<number | null>(null);

  const refreshDevices = async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setMicDevices(devices.filter((d) => d.kind === 'audioinput'));
      setOutputDevices(devices.filter((d) => d.kind === 'audiooutput'));
    } catch {
      // Ignore if permissions not granted yet
    }
  };

  useEffect(() => {
    refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
    };
  }, []);

  useEffect(() => {
    if (!testingMic) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      micSessionRef.current?.cleanup();
      micSessionRef.current = null;
      setMicLevel(0);
      return;
    }

    let cancelled = false;
    setMicError(null);

    createMicSession(inputProfile, selectedMicId || undefined)
      .then((session) => {
        if (cancelled) {
          session.cleanup();
          return;
        }
        micSessionRef.current = session;
        refreshDevices();

        let lastTick = 0;
        const loop = (now: number) => {
          if (cancelled) return;
          const interval = fpsMode ? 110 : 40;
          if (now - lastTick >= interval) {
            setMicLevel(session.getLevel());
            lastTick = now;
          }
          rafRef.current = requestAnimationFrame(loop);
        };
        rafRef.current = requestAnimationFrame(loop);
      })
      .catch(() => {
        if (!cancelled) {
          setMicError('Não foi possível acessar o microfone.');
          setTestingMic(false);
        }
      });

    return () => {
      cancelled = true;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      micSessionRef.current?.cleanup();
      micSessionRef.current = null;
    };
  }, [testingMic, inputProfile, selectedMicId, fpsMode]);

  useEffect(() => {
    if (!showThemeMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (themeMenuRef.current && !themeMenuRef.current.contains(e.target as Node)) {
        setShowThemeMenu(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [showThemeMenu]);

  const handleCreateInstant = () => {
    const code = generateRoomCode();
    onJoinRoom(code, `Sala #${code}`);
  };

  const handleJoinByCode = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = roomCodeInput.trim().toUpperCase();
    if (!clean) return;
    onJoinRoom(clean, `Sala #${clean}`);
  };

  const avatarClass = getAvatarStyle(userName || 'kave');
  const activeThemeLabel =
    theme === 'custom'
      ? 'Personalizado'
      : KAVE_THEMES.find((t) => t.id === theme)?.name || 'Cyber Nocturne';

  const handleUpdateCustomColor = (key: keyof CustomThemeColors, value: string) => {
    onChangeCustomTheme({ ...customTheme, [key]: value.toUpperCase() });
    if (theme !== 'custom') {
      onChangeTheme('custom');
    }
  };

  const handleCopyThemeCode = () => {
    navigator.clipboard?.writeText(encodeThemeCode(customTheme));
    setThemeCopied(true);
    setTimeout(() => setThemeCopied(false), 1800);
  };

  const handleImportThemeCode = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = decodeThemeCode(themeCodeInput);
    if (!parsed) {
      setThemeImportError(true);
      setTimeout(() => setThemeImportError(false), 1800);
      return;
    }
    onChangeCustomTheme(parsed);
    onChangeTheme('custom');
    setThemeCodeInput('');
    setThemeImportError(false);
  };

  return (
    <div className="flex h-full w-full bg-[var(--kave-bg)] text-[var(--kave-text)] select-none">
      {/* Sidebar */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-[var(--kave-border-subtle)] bg-[var(--kave-sidebar)]">
        {/* Brand */}
        <div className="flex items-center justify-between px-4 py-4 border-b border-[var(--kave-border-subtle)]">
          <KaveWordmark size="md" />
        </div>

        {/* New Room CTA */}
        <div className="p-3">
          <button
            onClick={handleCreateInstant}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--kave-primary-soft)] px-3 py-2.5 text-xs font-semibold text-[var(--kave-text)] border border-[var(--kave-primary-border)] hover:bg-[var(--kave-primary)] hover:text-[var(--kave-primary-fg)] transition-colors cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Nova Sala
          </button>
        </div>

        {/* Rooms List */}
        <div className="flex-1 overflow-y-auto px-2.5 py-1">
          <div className="px-2 pb-2 text-[11px] font-medium uppercase tracking-wider text-[var(--kave-muted)]">
            Salas Recentes
          </div>
          {recentRooms.length === 0 ? (
            <p className="px-2 py-3 text-xs text-[var(--kave-muted)]">
              Nenhuma sala recente ainda.
            </p>
          ) : (
            <div className="space-y-1">
              {recentRooms.map((room) => (
                <div
                  key={room.id}
                  className="group flex items-center justify-between rounded-xl px-2.5 py-2 text-sm text-zinc-300 hover:bg-[var(--kave-surface-hover)] transition-colors"
                >
                  <button
                    onClick={() => onJoinRoom(room.id, room.label)}
                    className="flex flex-1 items-center gap-2.5 text-left min-w-0 cursor-pointer"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.04] border border-[var(--kave-border-subtle)] text-[var(--kave-muted)] group-hover:text-[var(--kave-primary)] group-hover:border-[var(--kave-primary-border)] transition-colors">
                      {room.label.toLowerCase().includes('filme') ? (
                        <Tv className="h-3.5 w-3.5" />
                      ) : (
                        <Hash className="h-3.5 w-3.5" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-[var(--kave-text)]">
                        {room.label}
                      </div>
                      <div className="text-[11px] text-[var(--kave-muted)] font-mono">{room.id}</div>
                    </div>
                  </button>
                  <button
                    onClick={() => onRemoveRecentRoom(room.id)}
                    title="Remover sala"
                    className="opacity-0 group-hover:opacity-100 p-1.5 text-[var(--kave-muted)] hover:text-rose-400 transition-opacity cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Bottom User Bar */}
        <div className="border-t border-[var(--kave-border-subtle)] bg-[var(--kave-userbar)] p-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-xs font-semibold uppercase ${avatarClass}`}
            >
              {(userName || 'K')[0]}
              <span
                className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--kave-userbar)]"
                style={{ backgroundColor: 'var(--kave-online)' }}
              />
            </div>
            <div className="min-w-0 flex-1">
              {editingName ? (
                <input
                  autoFocus
                  value={userName}
                  onChange={(e) => onChangeUserName(e.target.value)}
                  onBlur={() => setEditingName(false)}
                  onKeyDown={(e) => e.key === 'Enter' && setEditingName(false)}
                  maxLength={24}
                  className="w-full rounded-md bg-[var(--kave-surface)] px-2 py-0.5 text-xs text-[var(--kave-text)] outline-none border border-[var(--kave-primary-border)]"
                />
              ) : (
                <button
                  onClick={() => setEditingName(true)}
                  title="Clique para alterar seu apelido"
                  className="block w-full truncate text-left text-xs font-semibold text-[var(--kave-text)] hover:opacity-90 cursor-pointer"
                >
                  {userName || 'Convidado'}
                </button>
              )}
              <div className="text-[11px] text-[var(--kave-muted)]">Disponível</div>
            </div>
            <button
              onClick={onToggleSfx}
              title={sfxEnabled ? 'Sons de call ativados' : 'Sons de call desativados'}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--kave-muted)] hover:bg-[var(--kave-surface-hover)] hover:text-[var(--kave-text)] transition-colors cursor-pointer"
            >
              {sfxEnabled ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4 opacity-50" />}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="relative flex flex-1 flex-col overflow-y-auto bg-[var(--kave-bg)]">
        {/* Top Bar */}
        <header className="flex items-center justify-between px-8 py-4 border-b border-[var(--kave-border-subtle)]">
          <div className="text-sm font-medium text-[var(--kave-muted)]">
            Olá, <span className="text-[var(--kave-text)] font-semibold">{userName || 'Convidado'}</span>
          </div>
          <div className="flex items-center gap-2">
            {/* Theme Selector Dropdown */}
            <div className="relative" ref={themeMenuRef}>
              <button
                onClick={() => setShowThemeMenu((v) => !v)}
                className={`flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium border transition-colors cursor-pointer ${
                  showThemeMenu
                    ? 'bg-[var(--kave-primary-soft)] text-[var(--kave-text)] border-[var(--kave-primary-border)]'
                    : 'bg-[var(--kave-surface)] text-[var(--kave-muted)] border-[var(--kave-border-subtle)] hover:text-[var(--kave-text)] hover:border-[var(--kave-border)]'
                }`}
                title="Escolher tema visual"
              >
                <Palette className="h-3.5 w-3.5 text-[var(--kave-primary)]" />
                <span>{activeThemeLabel}</span>
              </button>

              {showThemeMenu && (
                <div className="absolute right-0 top-full z-40 mt-2 w-72 rounded-2xl border border-[var(--kave-border)] bg-[var(--kave-surface)] p-2 shadow-2xl">
                  <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--kave-muted)]">
                    Temas do KAVE
                  </div>
                  <div className="space-y-1">
                    {KAVE_THEMES.map((item) => {
                      const active = item.id === theme;
                      return (
                        <button
                          key={item.id}
                          onClick={() => {
                            onChangeTheme(item.id);
                            setShowThemeMenu(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer border ${
                            active
                              ? 'bg-[var(--kave-primary-soft)] border-[var(--kave-primary-border)]'
                              : 'border-transparent hover:bg-[var(--kave-surface-hover)]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--kave-text)]">
                              <span>{item.name}</span>
                              {item.id === 'cyber-nocturne' && (
                                <span className="rounded px-1 py-0.5 text-[9px] font-mono uppercase bg-white/[0.08] text-[var(--kave-muted)]">
                                  Padrão
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[var(--kave-muted)] truncate">
                              {item.tagline}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0 ml-2">
                            <div className="flex -space-x-1">
                              {item.swatches.map((hex, i) => (
                                <span
                                  key={i}
                                  className="h-3.5 w-3.5 rounded-full border border-white/20"
                                  style={{ backgroundColor: hex }}
                                />
                              ))}
                            </div>
                            {active && <Check className="h-3.5 w-3.5 text-[var(--kave-primary)]" />}
                          </div>
                        </button>
                      );
                    })}

                    {/* Custom Theme Option */}
                    <button
                      onClick={() => onChangeTheme('custom')}
                      className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer border ${
                        theme === 'custom'
                          ? 'bg-[var(--kave-primary-soft)] border-[var(--kave-primary-border)]'
                          : 'border-transparent hover:bg-[var(--kave-surface-hover)]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--kave-text)]">
                          Personalizado
                        </div>
                        <div className="text-[11px] text-[var(--kave-muted)] truncate">
                          Suas cores sobre AMOLED
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 ml-2">
                        <div className="flex -space-x-1">
                          <span
                            className="h-3.5 w-3.5 rounded-full border border-white/20"
                            style={{ backgroundColor: customTheme.primary }}
                          />
                          <span
                            className="h-3.5 w-3.5 rounded-full border border-white/20"
                            style={{ backgroundColor: customTheme.secondary }}
                          />
                          <span
                            className="h-3.5 w-3.5 rounded-full border border-white/20"
                            style={{ backgroundColor: customTheme.tertiary }}
                          />
                        </div>
                        {theme === 'custom' && (
                          <Check className="h-3.5 w-3.5 text-[var(--kave-primary)]" />
                        )}
                      </div>
                    </button>
                  </div>

                  {/* Custom Theme Live Color Editor */}
                  {theme === 'custom' && (
                    <div className="mt-2 pt-2.5 border-t border-[var(--kave-border-subtle)] px-1.5 space-y-2.5">
                      <div className="grid grid-cols-3 gap-2">
                        {(
                          [
                            ['primary', 'Principal'],
                            ['secondary', 'Secundária'],
                            ['tertiary', 'Apoio'],
                          ] as const
                        ).map(([key, label]) => (
                          <label
                            key={key}
                            className="flex flex-col items-center gap-1 rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] p-2 cursor-pointer hover:border-[var(--kave-border)]"
                          >
                            <input
                              type="color"
                              value={customTheme[key]}
                              onChange={(e) => handleUpdateCustomColor(key, e.target.value)}
                              className="h-6 w-full cursor-pointer rounded border-0 bg-transparent p-0"
                            />
                            <span className="text-[10px] font-medium text-[var(--kave-text)]">
                              {label}
                            </span>
                            <span className="text-[9px] font-mono text-[var(--kave-muted)]">
                              {customTheme[key]}
                            </span>
                          </label>
                        ))}
                      </div>

                      {/* Copy / Reset Actions */}
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={handleCopyThemeCode}
                          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--kave-text)] hover:border-[var(--kave-border)] cursor-pointer"
                        >
                          {themeCopied ? (
                            <>
                              <Check className="h-3 w-3 text-[var(--kave-secondary)]" />
                              Código copiado!
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3 text-[var(--kave-muted)]" />
                              Copiar código
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onChangeCustomTheme(DEFAULT_CUSTOM_THEME)}
                          title="Resetar cores"
                          className="flex items-center justify-center rounded-lg border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] p-1.5 text-[var(--kave-muted)] hover:text-[var(--kave-text)] cursor-pointer"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {/* Import Theme Code */}
                      <form onSubmit={handleImportThemeCode} className="flex gap-1.5">
                        <input
                          type="text"
                          value={themeCodeInput}
                          onChange={(e) => setThemeCodeInput(e.target.value)}
                          placeholder="Colar código KAVE:#..."
                          className={`min-w-0 flex-1 rounded-lg border bg-[var(--kave-bg)] px-2.5 py-1.5 text-[11px] font-mono text-[var(--kave-text)] placeholder:font-sans placeholder:text-[var(--kave-muted)] focus:outline-none ${
                            themeImportError
                              ? 'border-rose-500'
                              : 'border-[var(--kave-border-subtle)] focus:border-[var(--kave-secondary)]'
                          }`}
                        />
                        <button
                          type="submit"
                          disabled={!themeCodeInput.trim()}
                          className="rounded-lg bg-[var(--kave-primary)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--kave-primary-fg)] disabled:opacity-35 cursor-pointer"
                        >
                          Usar
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              onClick={onToggleFpsMode}
              className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium border transition-colors cursor-pointer ${
                fpsMode
                  ? 'bg-[var(--kave-tertiary-soft)] text-[var(--kave-tertiary)] border-[var(--kave-tertiary-border)]'
                  : 'bg-[var(--kave-surface)] text-[var(--kave-muted)] border-[var(--kave-border-subtle)] hover:text-[var(--kave-text)] hover:border-[var(--kave-border)]'
              }`}
              title="Desativa animações para máximo desempenho em jogos"
            >
              <Zap className="h-3.5 w-3.5" />
              Modo FPS {fpsMode ? 'Ativo' : ''}
            </button>
          </div>
        </header>

        {/* Center Content */}
        <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-5 px-8 py-8">
          {/* Lobby Action Card */}
          <section className="rounded-2xl border border-[var(--kave-border)] bg-[var(--kave-surface)] p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
            <div className="mb-5">
              <h2 className="font-display text-xl font-bold tracking-tight text-[var(--kave-text)]">
                Pronto para entrar?
              </h2>
              <p className="mt-1 text-sm text-[var(--kave-muted)]">
                Inicie uma sala agora ou digite o código enviado por um amigo.
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                onClick={handleCreateInstant}
                className="flex items-center justify-center gap-2 rounded-xl bg-[var(--kave-primary)] px-5 py-3 text-sm font-semibold text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] transition-colors cursor-pointer shrink-0"
                style={{ boxShadow: fpsMode ? 'none' : 'var(--kave-primary-glow)' }}
              >
                <Headphones className="h-4 w-4" />
                Criar Sala
              </button>

              <form onSubmit={handleJoinByCode} className="flex flex-1 gap-2">
                <input
                  type="text"
                  value={roomCodeInput}
                  onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
                  placeholder="Código da sala"
                  maxLength={12}
                  className="flex-1 rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-4 py-2.5 text-sm font-mono uppercase text-[var(--kave-text)] placeholder:font-sans placeholder:normal-case placeholder:text-[var(--kave-muted)] focus:border-[var(--kave-secondary)] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!roomCodeInput.trim()}
                  className="flex items-center gap-1.5 rounded-xl bg-[var(--kave-secondary-soft)] border border-[var(--kave-secondary-border)] px-5 py-2.5 text-sm font-semibold text-[var(--kave-secondary)] hover:bg-[var(--kave-secondary)] hover:text-black disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  Entrar
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>
            </div>
          </section>

          {/* Audio & Voice Setup Card */}
          <section className="rounded-2xl border border-[var(--kave-border)] bg-[var(--kave-surface)] p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Volume2 className="h-4 w-4 text-[var(--kave-secondary)]" />
                <h3 className="font-display text-sm font-bold text-[var(--kave-text)]">Voz e Áudio</h3>
              </div>
              <button
                onClick={() => setTestingMic((v) => !v)}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium border transition-colors cursor-pointer ${
                  testingMic
                    ? 'bg-[var(--kave-secondary-soft)] text-[var(--kave-secondary)] border-[var(--kave-secondary-border)]'
                    : 'bg-[var(--kave-bg)] text-[var(--kave-text)] border-[var(--kave-border-subtle)] hover:bg-[var(--kave-surface-hover)]'
                }`}
              >
                {testingMic ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
                {testingMic ? 'Parar Teste' : 'Testar Microfone'}
              </button>
            </div>

            {/* Live Mic Level Meter */}
            <div className="mb-5">
              <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--kave-bg)] border border-[var(--kave-border-subtle)]">
                <div
                  className={`h-full rounded-full ${fpsMode ? '' : 'transition-[width] duration-75'}`}
                  style={{
                    width: `${micLevel}%`,
                    background: 'var(--kave-meter-gradient)',
                  }}
                />
              </div>
              {micError && <p className="mt-1.5 text-xs text-rose-400">{micError}</p>}
            </div>

            {/* Perfil de Entrada */}
            <div className="mb-5">
              <label className="mb-2 block text-xs font-medium text-[var(--kave-muted)]">
                Perfil de Entrada
              </label>
              <div className="grid grid-cols-2 rounded-xl bg-[var(--kave-bg)] p-1 border border-[var(--kave-border-subtle)]">
                <button
                  type="button"
                  onClick={() => onChangeInputProfile('voice-isolation')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                    inputProfile === 'voice-isolation'
                      ? 'bg-[var(--kave-primary-soft)] text-[var(--kave-text)] border border-[var(--kave-primary-border)]'
                      : 'text-[var(--kave-muted)] hover:text-[var(--kave-text)] border border-transparent'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5 text-[var(--kave-primary)]" />
                  Isolamento de Voz
                </button>
                <button
                  type="button"
                  onClick={() => onChangeInputProfile('normal')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                    inputProfile === 'normal'
                      ? 'bg-white/[0.08] text-[var(--kave-text)] border border-white/[0.12]'
                      : 'text-[var(--kave-muted)] hover:text-[var(--kave-text)] border border-transparent'
                  }`}
                >
                  Normal
                </button>
              </div>
              <p className="mt-1.5 text-[11px] text-[var(--kave-muted)]">
                {inputProfile === 'voice-isolation'
                  ? 'Reduz ruídos de fundo como teclado e ventilador.'
                  : 'Captura natural do microfone sem filtros extras.'}
              </p>
            </div>

            {/* Input & Output Device Selectors */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--kave-muted)]">
                  Microfone
                </label>
                <select
                  value={selectedMicId}
                  onChange={(e) => onChangeMicId(e.target.value)}
                  className="w-full rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-3 py-2.5 text-xs text-[var(--kave-text)] focus:border-[var(--kave-secondary)] focus:outline-none"
                >
                  <option value="">Padrão do Sistema</option>
                  {micDevices.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Microfone ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--kave-muted)]">
                  Saída de Áudio
                </label>
                <select
                  value={selectedOutputId}
                  onChange={(e) => onChangeOutputId(e.target.value)}
                  className="w-full rounded-xl border border-[var(--kave-border-subtle)] bg-[var(--kave-bg)] px-3 py-2.5 text-xs text-[var(--kave-text)] focus:border-[var(--kave-secondary)] focus:outline-none"
                >
                  <option value="">Padrão do Sistema</option>
                  {outputDevices.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Saída ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
