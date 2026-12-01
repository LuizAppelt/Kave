import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BellOff,
  Check,
  Copy,
  LogOut,
  Mic,
  MicOff,
  Palette,
  RotateCcw,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import {
  DEFAULT_CUSTOM_THEME,
  KAVE_THEMES,
  type CustomThemeColors,
  type InputProfile,
  type ThemeId,
} from '../types';
import { createMicSession, type MicSession } from '../lib/audio';
import { decodeThemeCode, encodeThemeCode } from '../lib/theme';

interface UserSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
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
  onReplayTutorial?: () => void;
  onLogout?: () => void;
}

export function UserSettingsModal({
  isOpen,
  onClose,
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
  onReplayTutorial,
  onLogout,
}: UserSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<'audio' | 'appearance'>('audio');
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [testingMic, setTestingMic] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const [themeCodeInput, setThemeCodeInput] = useState('');
  const [themeCopied, setThemeCopied] = useState(false);
  const [themeImportError, setThemeImportError] = useState(false);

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
    if (!isOpen) {
      setTestingMic(false);
      return;
    }
    refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!testingMic || !isOpen) {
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
  }, [testingMic, isOpen, inputProfile, selectedMicId, fpsMode]);

  if (!isOpen) return null;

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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 select-none"
      onClick={onClose}
    >
      <div
        className="flex flex-col sm:flex-row h-[90dvh] sm:h-[520px] w-full max-w-2xl overflow-hidden rounded-xl bg-[var(--kave-bg)] shadow-2xl border border-white/[0.05]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Navigation Sidebar (horizontal strip on mobile, left sidebar on desktop) */}
        <aside className="flex sm:w-48 shrink-0 flex-row sm:flex-col items-center sm:items-stretch justify-between bg-[var(--kave-sidebar)] p-2.5 sm:p-3 border-b sm:border-b-0 border-white/[0.04]">
          <div className="flex sm:flex-col items-center sm:items-stretch gap-1">
            <div className="hidden sm:block px-2.5 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--kave-muted)]">
              Configurações
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('audio')}
              className={`flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] font-medium transition-colors cursor-pointer ${
                activeTab === 'audio'
                  ? 'bg-white/[0.08] text-white'
                  : 'text-[var(--kave-muted)] hover:bg-white/[0.04] hover:text-[var(--kave-text)]'
              }`}
            >
              <Volume2 className="h-4 w-4 shrink-0" />
              <span>Voz e Áudio</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('appearance')}
              className={`flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] font-medium transition-colors cursor-pointer ${
                activeTab === 'appearance'
                  ? 'bg-white/[0.08] text-white'
                  : 'text-[var(--kave-muted)] hover:bg-white/[0.04] hover:text-[var(--kave-text)]'
              }`}
            >
              <Palette className="h-4 w-4 shrink-0" />
              <span>Aparência</span>
            </button>
          </div>

          <div className="flex sm:flex-col items-center sm:items-stretch gap-1.5">
            {onReplayTutorial && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onReplayTutorial();
                }}
                className="hidden sm:block w-full rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--kave-muted)] hover:bg-white/[0.04] hover:text-white transition-colors cursor-pointer"
              >
                Rever tutorial
              </button>
            )}
            {onLogout && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onLogout();
                }}
                className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[#ef4444] hover:bg-[#ef4444]/10 transition-colors cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">Sair da conta</span>
                <span className="sm:hidden">Sair</span>
              </button>
            )}
            <div className="hidden sm:block px-2.5 pt-1 text-[11px] text-[var(--kave-muted)]">
              ESC para fechar
            </div>
          </div>
        </aside>

        {/* Right Content Area */}
        <div className="flex flex-1 flex-col min-w-0">
          <header className="flex h-12 shrink-0 items-center justify-between border-b border-white/[0.04] px-6">
            <h3 className="font-display text-sm font-bold text-white">
              {activeTab === 'audio' ? 'Voz e Áudio' : 'Aparência e Desempenho'}
            </h3>
            <button
              type="button"
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--kave-muted)] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </header>

          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {activeTab === 'audio' ? (
              <>
                {/* Input & Output Selectors */}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[var(--kave-muted)]">
                      Dispositivo de Entrada
                    </label>
                    <select
                      value={selectedMicId}
                      onChange={(e) => onChangeMicId(e.target.value)}
                      className="w-full rounded-lg bg-[var(--kave-userbar)] px-3 py-2.5 text-xs text-[var(--kave-text)] focus:ring-1 focus:ring-white/15 focus:outline-none"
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
                      Dispositivo de Saída
                    </label>
                    <select
                      value={selectedOutputId}
                      onChange={(e) => onChangeOutputId(e.target.value)}
                      className="w-full rounded-lg bg-[var(--kave-userbar)] px-3 py-2.5 text-xs text-[var(--kave-text)] focus:ring-1 focus:ring-white/15 focus:outline-none"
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

                {/* Mic Test & Meter */}
                <div className="space-y-2.5 pt-2 border-t border-white/[0.04]">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[var(--kave-muted)]">
                      Teste de Microfone
                    </span>
                    <button
                      type="button"
                      onClick={() => setTestingMic((v) => !v)}
                      className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        testingMic
                          ? 'bg-[#10b981]/15 text-[#10b981]'
                          : 'bg-[var(--kave-surface)] text-[var(--kave-text)] hover:bg-[var(--kave-surface-hover)]'
                      }`}
                    >
                      {testingMic ? (
                        <Mic className="h-3.5 w-3.5" />
                      ) : (
                        <MicOff className="h-3.5 w-3.5" />
                      )}
                      {testingMic ? 'Parar Teste' : 'Testar Microfone'}
                    </button>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--kave-userbar)]">
                    <div
                      className={`h-full rounded-full bg-[#10b981] ${
                        fpsMode ? '' : 'transition-[width] duration-75'
                      }`}
                      style={{ width: `${micLevel}%` }}
                    />
                  </div>
                  {micError && <p className="text-xs text-[#ef4444]">{micError}</p>}
                </div>

                {/* Input Profile (No AI Sparkles icon - uses technical audio waveform icon) */}
                <div className="space-y-2 pt-2 border-t border-white/[0.04]">
                  <label className="block text-xs font-medium text-[var(--kave-muted)]">
                    Processamento de Voz
                  </label>
                  <div className="grid grid-cols-2 gap-1 rounded-lg bg-[var(--kave-userbar)] p-1">
                    <button
                      type="button"
                      onClick={() => onChangeInputProfile('voice-isolation')}
                      className={`flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                        inputProfile === 'voice-isolation'
                          ? 'bg-white/[0.08] text-white'
                          : 'text-[var(--kave-muted)] hover:text-[var(--kave-text)]'
                      }`}
                    >
                      <Activity className="h-3.5 w-3.5 text-[#10b981]" />
                      Isolamento de Voz
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeInputProfile('normal')}
                      className={`flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                        inputProfile === 'normal'
                          ? 'bg-white/[0.08] text-white'
                          : 'text-[var(--kave-muted)] hover:text-[var(--kave-text)]'
                      }`}
                    >
                      Padrão (Sem filtro)
                    </button>
                  </div>
                  <p className="text-[11px] text-[var(--kave-muted)]">
                    {inputProfile === 'voice-isolation'
                      ? 'Filtra ruídos de teclado, cliques e ventilador automaticamente.'
                      : 'Captura direta do microfone sem supressão extra.'}
                  </p>
                </div>

                {/* Call Sound Effects Toggle */}
                <div className="flex items-center justify-between pt-2 border-t border-white/[0.04]">
                  <div>
                    <div className="text-xs font-semibold text-white">Sons de Chamada</div>
                    <div className="text-[11px] text-[var(--kave-muted)]">
                      Feedback sonoro ao mutar, entrar ou sair de canais de voz.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleSfx}
                    className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      sfxEnabled
                        ? 'bg-white/[0.08] text-white'
                        : 'bg-[var(--kave-userbar)] text-[var(--kave-muted)]'
                    }`}
                  >
                    {sfxEnabled ? (
                      <>
                        <Bell className="h-3.5 w-3.5 text-[#10b981]" />
                        Ativado
                      </>
                    ) : (
                      <>
                        <BellOff className="h-3.5 w-3.5" />
                        Desativado
                      </>
                    )}
                  </button>
                </div>
              </>
            ) : (
              <>
                {/* Theme Selection */}
                <div className="space-y-2.5">
                  <label className="block text-xs font-medium text-[var(--kave-muted)]">
                    Tema Visual
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {KAVE_THEMES.map((item) => {
                      const active = item.id === theme;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => onChangeTheme(item.id)}
                          className={`flex items-center justify-between rounded-lg px-3 py-2.5 text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-white/[0.08] text-white ring-1 ring-white/15'
                              : 'bg-[var(--kave-userbar)] text-[var(--kave-muted)] hover:bg-white/[0.04] hover:text-[var(--kave-text)]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-white truncate">
                              {item.name}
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
                            {active && <Check className="h-3.5 w-3.5 text-[#10b981]" />}
                          </div>
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      onClick={() => onChangeTheme('custom')}
                      className={`flex items-center justify-between rounded-lg px-3 py-2.5 text-left transition-colors cursor-pointer ${
                        theme === 'custom'
                          ? 'bg-white/[0.08] text-white ring-1 ring-white/15'
                          : 'bg-[var(--kave-userbar)] text-[var(--kave-muted)] hover:bg-white/[0.04] hover:text-[var(--kave-text)]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white">Personalizado</div>
                        <div className="text-[11px] text-[var(--kave-muted)]">
                          Destaques sob medida
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 ml-2">
                        <span
                          className="h-3.5 w-3.5 rounded-full border border-white/20"
                          style={{ backgroundColor: customTheme.primary }}
                        />
                        {theme === 'custom' && <Check className="h-3.5 w-3.5 text-[#10b981]" />}
                      </div>
                    </button>
                  </div>

                  {theme === 'custom' && (
                    <div className="mt-3 space-y-2.5 rounded-lg bg-[var(--kave-userbar)] p-3">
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
                            className="flex flex-col items-center gap-1 rounded-md bg-[var(--kave-bg)] p-2 cursor-pointer"
                          >
                            <input
                              type="color"
                              value={customTheme[key]}
                              onChange={(e) => handleUpdateCustomColor(key, e.target.value)}
                              className="h-5 w-full cursor-pointer border-0 bg-transparent p-0"
                            />
                            <span className="text-[10px] font-medium text-white">{label}</span>
                          </label>
                        ))}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={handleCopyThemeCode}
                          className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-[var(--kave-bg)] px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-[var(--kave-surface)] cursor-pointer"
                        >
                          {themeCopied ? (
                            <>
                              <Check className="h-3 w-3 text-[#10b981]" />
                              Copiado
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
                          className="flex items-center justify-center rounded-md bg-[var(--kave-bg)] p-1.5 text-[var(--kave-muted)] hover:text-white cursor-pointer"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <form onSubmit={handleImportThemeCode} className="flex gap-1.5">
                        <input
                          type="text"
                          value={themeCodeInput}
                          onChange={(e) => setThemeCodeInput(e.target.value)}
                          placeholder="Colar código KAVE:#..."
                          className={`min-w-0 flex-1 rounded-md bg-[var(--kave-bg)] px-2.5 py-1.5 text-[11px] font-mono text-white placeholder:font-sans placeholder:text-[var(--kave-muted)] focus:outline-none ${
                            themeImportError ? 'ring-1 ring-[#ef4444]' : ''
                          }`}
                        />
                        <button
                          type="submit"
                          disabled={!themeCodeInput.trim()}
                          className="rounded-md bg-[var(--kave-primary)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--kave-primary-fg)] disabled:opacity-40 cursor-pointer"
                        >
                          Aplicar
                        </button>
                      </form>
                    </div>
                  )}
                </div>

                {/* FPS Mode Performance Toggle */}
                <div className="flex items-center justify-between pt-4 border-t border-white/[0.04]">
                  <div>
                    <div className="text-xs font-semibold text-white">Modo FPS (Desempenho)</div>
                    <div className="text-[11px] text-[var(--kave-muted)]">
                      Desativa transições e reduz a frequência do medidor de áudio durante jogos.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleFpsMode}
                    className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      fpsMode
                        ? 'bg-[#10b981]/15 text-[#10b981]'
                        : 'bg-[var(--kave-userbar)] text-[var(--kave-muted)] hover:text-white'
                    }`}
                  >
                    <Zap className="h-3.5 w-3.5" />
                    {fpsMode ? 'Ativo' : 'Desativado'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
