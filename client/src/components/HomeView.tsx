import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BellOff,
  Hash,
  Headphones,
  Mic,
  MicOff,
  Plus,
  Sparkles,
  Trash2,
  Tv,
  Volume2,
  Zap,
} from 'lucide-react';
import type { InputProfile, RecentRoom } from '../types';
import { createMicSession, type MicSession } from '../lib/audio';
import { getAvatarStyle } from '../lib/sfx';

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
  recentRooms,
  onRemoveRecentRoom,
  onJoinRoom,
}: HomeViewProps) {
  const [roomCodeInput, setRoomCodeInput] = useState('');
  const [editingName, setEditingName] = useState(false);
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

  return (
    <div className="flex h-full w-full bg-black text-zinc-100 select-none">
      {/* Sidebar — Discord Essentials (AMOLED Black) */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-white/[0.07] bg-[#060608]">
        {/* Brand */}
        <div className="flex items-center justify-between px-4 py-4 border-b border-white/[0.06]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-black font-black text-sm tracking-tighter">
              k
            </div>
            <span className="text-base font-bold tracking-tight text-white">kave</span>
          </div>
        </div>

        {/* New Room CTA */}
        <div className="p-3">
          <button
            onClick={handleCreateInstant}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-white/[0.06] px-3 py-2.5 text-xs font-medium text-zinc-100 border border-white/[0.09] hover:bg-white/[0.11] hover:border-white/[0.15] transition-colors cursor-pointer"
          >
            <Plus className="h-4 w-4 text-amber-400" />
            Nova Sala
          </button>
        </div>

        {/* Rooms List */}
        <div className="flex-1 overflow-y-auto px-2.5 py-1">
          <div className="px-2 pb-2 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            Salas Recentes
          </div>
          {recentRooms.length === 0 ? (
            <p className="px-2 py-3 text-xs text-zinc-600">
              Nenhuma sala recente ainda.
            </p>
          ) : (
            <div className="space-y-1">
              {recentRooms.map((room) => (
                <div
                  key={room.id}
                  className="group flex items-center justify-between rounded-xl px-2.5 py-2 text-sm text-zinc-300 hover:bg-white/[0.05] transition-colors"
                >
                  <button
                    onClick={() => onJoinRoom(room.id, room.label)}
                    className="flex flex-1 items-center gap-2.5 text-left min-w-0 cursor-pointer"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.04] border border-white/[0.06] text-zinc-400 group-hover:text-amber-400 group-hover:border-amber-500/30 transition-colors">
                      {room.label.toLowerCase().includes('filme') ? (
                        <Tv className="h-3.5 w-3.5" />
                      ) : (
                        <Hash className="h-3.5 w-3.5" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-zinc-200 group-hover:text-white">
                        {room.label}
                      </div>
                      <div className="text-[11px] text-zinc-500 font-mono">{room.id}</div>
                    </div>
                  </button>
                  <button
                    onClick={() => onRemoveRecentRoom(room.id)}
                    title="Remover sala"
                    className="opacity-0 group-hover:opacity-100 p-1.5 text-zinc-500 hover:text-rose-400 transition-opacity cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Bottom User Bar (Discord Style) */}
        <div className="border-t border-white/[0.07] bg-[#040406] p-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-xs font-semibold uppercase ${avatarClass}`}
            >
              {(userName || 'K')[0]}
              <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-[#040406]" />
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
                  className="w-full rounded-md bg-zinc-900 px-2 py-0.5 text-xs text-white outline-none border border-indigo-500/60"
                />
              ) : (
                <button
                  onClick={() => setEditingName(true)}
                  title="Clique para alterar seu apelido"
                  className="block w-full truncate text-left text-xs font-semibold text-zinc-100 hover:text-white cursor-pointer"
                >
                  {userName || 'Convidado'}
                </button>
              )}
              <div className="text-[11px] text-zinc-500">Disponível</div>
            </div>
            <button
              onClick={onToggleSfx}
              title={sfxEnabled ? 'Sons de call ativados' : 'Sons de call desativados'}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200 transition-colors cursor-pointer"
            >
              {sfxEnabled ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4 text-zinc-600" />}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content (Pure AMOLED Black) */}
      <main className="relative flex flex-1 flex-col overflow-y-auto bg-black">
        {/* Top Bar */}
        <header className="flex items-center justify-between px-8 py-4 border-b border-white/[0.06]">
          <div className="text-sm font-medium text-zinc-400">
            Olá, <span className="text-zinc-100 font-semibold">{userName || 'Convidado'}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onToggleFpsMode}
              className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium border transition-colors cursor-pointer ${
                fpsMode
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  : 'bg-[#0a0a0d] text-zinc-400 border-white/[0.08] hover:text-zinc-200 hover:border-white/[0.15]'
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
          <section className="rounded-2xl border border-white/[0.08] bg-[#0a0a0d] p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
            <div className="mb-5">
              <h2 className="text-xl font-semibold tracking-tight text-white">
                Pronto para entrar?
              </h2>
              <p className="mt-1 text-sm text-zinc-400">
                Inicie uma sala agora ou digite o código enviado por um amigo.
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                onClick={handleCreateInstant}
                className="flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-semibold text-black hover:bg-amber-400 transition-colors cursor-pointer shrink-0"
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
                  className="flex-1 rounded-xl border border-white/[0.09] bg-black px-4 py-2.5 text-sm font-mono uppercase text-white placeholder:font-sans placeholder:normal-case placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!roomCodeInput.trim()}
                  className="flex items-center gap-1.5 rounded-xl bg-indigo-500 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  Entrar
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>
            </div>
          </section>

          {/* Audio & Voice Setup Card */}
          <section className="rounded-2xl border border-white/[0.08] bg-[#0a0a0d] p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Volume2 className="h-4 w-4 text-indigo-400" />
                <h3 className="text-sm font-semibold text-white">Voz e Áudio</h3>
              </div>
              <button
                onClick={() => setTestingMic((v) => !v)}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium border transition-colors cursor-pointer ${
                  testingMic
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                    : 'bg-black text-zinc-300 border-white/[0.09] hover:bg-white/[0.05]'
                }`}
              >
                {testingMic ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
                {testingMic ? 'Parar Teste' : 'Testar Microfone'}
              </button>
            </div>

            {/* Live Mic Level Meter */}
            <div className="mb-5">
              <div className="h-2 w-full overflow-hidden rounded-full bg-black border border-white/[0.07]">
                <div
                  className={`h-full rounded-full bg-gradient-to-r from-emerald-500 via-amber-400 to-indigo-400 ${
                    fpsMode ? '' : 'transition-[width] duration-75'
                  }`}
                  style={{ width: `${micLevel}%` }}
                />
              </div>
              {micError && <p className="mt-1.5 text-xs text-rose-400">{micError}</p>}
            </div>

            {/* Perfil de Entrada */}
            <div className="mb-5">
              <label className="mb-2 block text-xs font-medium text-zinc-400">
                Perfil de Entrada
              </label>
              <div className="grid grid-cols-2 rounded-xl bg-black p-1 border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => onChangeInputProfile('voice-isolation')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                    inputProfile === 'voice-isolation'
                      ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-500/40'
                      : 'text-zinc-500 hover:text-zinc-200 border border-transparent'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                  Isolamento de Voz
                </button>
                <button
                  type="button"
                  onClick={() => onChangeInputProfile('normal')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                    inputProfile === 'normal'
                      ? 'bg-white/[0.08] text-white border border-white/[0.12]'
                      : 'text-zinc-500 hover:text-zinc-200 border border-transparent'
                  }`}
                >
                  Normal
                </button>
              </div>
              <p className="mt-1.5 text-[11px] text-zinc-500">
                {inputProfile === 'voice-isolation'
                  ? 'Reduz ruídos de fundo como teclado e ventilador.'
                  : 'Captura natural do microfone sem filtros extras.'}
              </p>
            </div>

            {/* Input & Output Device Selectors */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                  Microfone
                </label>
                <select
                  value={selectedMicId}
                  onChange={(e) => onChangeMicId(e.target.value)}
                  className="w-full rounded-xl border border-white/[0.08] bg-black px-3 py-2.5 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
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
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                  Saída de Áudio
                </label>
                <select
                  value={selectedOutputId}
                  onChange={(e) => onChangeOutputId(e.target.value)}
                  className="w-full rounded-xl border border-white/[0.08] bg-black px-3 py-2.5 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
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
