import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppWindow, Globe, Monitor, Volume2, VolumeX, X } from 'lucide-react';
import type { StreamSettings } from '../types';

export type ShareSurface = 'monitor' | 'window' | 'browser';

export interface ScreenShareConfig {
  resolution: StreamSettings['resolution'];
  fps: StreamSettings['fps'];
  surface: ShareSurface;
  shareAudio: boolean;
}

interface ScreenShareModalProps {
  isOpen: boolean;
  initialSettings: StreamSettings;
  onClose: () => void;
  onStartShare: (config: ScreenShareConfig) => void;
}

export function ScreenShareModal({
  isOpen,
  initialSettings,
  onClose,
  onStartShare,
}: ScreenShareModalProps) {
  const [surface, setSurface] = useState<ShareSurface>('monitor');
  const [resolution, setResolution] = useState<StreamSettings['resolution']>(
    initialSettings.resolution
  );
  const [fps, setFps] = useState<StreamSettings['fps']>(initialSettings.fps);
  const [shareAudio, setShareAudio] = useState(true);

  useEffect(() => {
    if (!isOpen) return;
    setResolution(initialSettings.resolution);
    setFps(initialSettings.fps);
  }, [isOpen, initialSettings]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const surfaceOptions: Array<{
    id: ShareSurface;
    label: string;
    icon: typeof Monitor;
  }> = [
    { id: 'monitor', label: 'Tela Inteira', icon: Monitor },
    { id: 'window', label: 'Aplicativo', icon: AppWindow },
    { id: 'browser', label: 'Guia', icon: Globe },
  ];

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 select-none"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-white/[0.06] bg-[var(--kave-bg)] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between">
          <h3 className="font-display text-base font-bold text-white">
            Compartilhar Tela
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--kave-muted)] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5">
          {/* Source Type */}
          <div>
            <label className="mb-2 block text-xs font-medium text-[var(--kave-muted)]">
              O que compartilhar
            </label>
            <div className="grid grid-cols-3 gap-2">
              {surfaceOptions.map((opt) => {
                const Icon = opt.icon;
                const active = surface === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSurface(opt.id)}
                    className={`flex flex-col items-center justify-center gap-1.5 rounded-lg py-3 px-2 text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-white/[0.09] text-white ring-1 ring-white/20'
                        : 'bg-[var(--kave-userbar)] text-[var(--kave-muted)] hover:bg-white/[0.04] hover:text-[var(--kave-text)]'
                    }`}
                  >
                    <Icon className={`h-4 w-4 ${active ? 'text-[var(--kave-primary)]' : ''}`} />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Resolution & FPS */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-2 block text-xs font-medium text-[var(--kave-muted)]">
                Resolução
              </label>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-[var(--kave-userbar)] p-1">
                {(['720p', '1080p'] as const).map((res) => (
                  <button
                    key={res}
                    type="button"
                    onClick={() => setResolution(res)}
                    className={`rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      resolution === res
                        ? 'bg-white/[0.09] text-white'
                        : 'text-[var(--kave-muted)] hover:text-white'
                    }`}
                  >
                    {res}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-2 block text-xs font-medium text-[var(--kave-muted)]">
                Taxa de Quadros
              </label>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-[var(--kave-userbar)] p-1">
                {([30, 60] as const).map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => setFps(rate)}
                    className={`rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      fps === rate
                        ? 'bg-white/[0.09] text-white'
                        : 'text-[var(--kave-muted)] hover:text-white'
                    }`}
                  >
                    {rate} FPS
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* System / App Audio Toggle */}
          <div className="flex items-center justify-between rounded-lg bg-[var(--kave-userbar)] px-3.5 py-3">
            <div className="flex items-center gap-2.5">
              {shareAudio ? (
                <Volume2 className="h-4 w-4 text-[#10b981]" />
              ) : (
                <VolumeX className="h-4 w-4 text-[var(--kave-muted)]" />
              )}
              <div>
                <div className="text-xs font-semibold text-white">Compartilhar áudio</div>
                <div className="text-[11px] text-[var(--kave-muted)]">
                  Inclui o som do aplicativo ou tela na chamada.
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShareAudio((v) => !v)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                shareAudio
                  ? 'bg-[#10b981]/15 text-[#10b981]'
                  : 'bg-[var(--kave-surface)] text-[var(--kave-muted)] hover:text-white'
              }`}
            >
              {shareAudio ? 'Ativo' : 'Mudo'}
            </button>
          </div>

          <p className="text-[11px] text-[var(--kave-muted)]">
            Por segurança do navegador, confirme a janela ou monitor na caixa seguinte após iniciar.
          </p>

          {/* Actions */}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-[var(--kave-userbar)] px-4 py-2 text-xs font-medium text-[var(--kave-muted)] hover:text-white transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onStartShare({ resolution, fps, surface, shareAudio });
              }}
              className="rounded-lg bg-[var(--kave-primary)] px-5 py-2 text-xs font-semibold text-[var(--kave-primary-fg)] hover:bg-[var(--kave-primary-hover)] transition-colors cursor-pointer"
            >
              Iniciar Transmissão
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
