import { Plus } from 'lucide-react';
import type { FixedServer } from '../types';
import { getAvatarStyle } from '../lib/sfx';
import { KaveCubeIcon } from './KaveLogo';

interface ServerRailProps {
  servers: FixedServer[];
  activeServerId: string | null;
  unreadDirectCount: number;
  fpsMode: boolean;
  onSelectHome: () => void;
  onSelectServer: (server: FixedServer) => void;
  onOpenServerModal: () => void;
}

export function ServerRail({
  servers,
  activeServerId,
  unreadDirectCount,
  fpsMode,
  onSelectHome,
  onSelectServer,
  onOpenServerModal,
}: ServerRailProps) {
  const isHomeActive = activeServerId === null;
  const anim = fpsMode ? '' : 'transition-all duration-150';

  return (
    <nav
      aria-label="Navegação de Servidores"
      className="flex h-full w-[72px] shrink-0 flex-col items-center bg-[var(--kave-userbar)] py-3 select-none"
    >
      {/* Home / Direct Messages Button (Clean & Discreet) */}
      <div className="relative flex w-full items-center justify-center group">
        <span
          className={`absolute left-0 w-1 rounded-r-full bg-white ${anim} ${
            isHomeActive
              ? 'h-9 opacity-100'
              : 'h-0 opacity-0 group-hover:h-5 group-hover:opacity-100'
          }`}
        />
        <button
          type="button"
          onClick={onSelectHome}
          title="Início • Mensagens Privadas"
          className={`relative flex h-12 w-12 items-center justify-center cursor-pointer ${anim} ${
            isHomeActive
              ? 'rounded-2xl bg-[var(--kave-surface)]'
              : 'rounded-[24px] bg-[var(--kave-sidebar)] hover:rounded-2xl hover:bg-[var(--kave-surface)]'
          }`}
        >
          <KaveCubeIcon size={24} />
          {unreadDirectCount > 0 && (
            <span className="absolute -bottom-1 -right-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[var(--kave-primary)] px-1 text-[10px] font-bold text-[var(--kave-primary-fg)] ring-4 ring-[var(--kave-userbar)]">
              {unreadDirectCount > 99 ? '99+' : unreadDirectCount}
            </span>
          )}
        </button>
      </div>

      {/* Subtle Divider */}
      <div className="my-2 h-[2px] w-8 shrink-0 rounded-full bg-white/[0.12]" />

      {/* Server Stack */}
      <div className="flex w-full flex-1 flex-col items-center gap-2 overflow-y-auto py-0.5">
        {servers.map((srv) => {
          const isActive = activeServerId === srv.id;
          const voiceCount = srv.voiceCount || 0;
          const avatarClass = getAvatarStyle(srv.name || 'kave');

          return (
            <div
              key={srv.id}
              className="relative flex w-full shrink-0 items-center justify-center group"
            >
              <span
                className={`absolute left-0 w-1 rounded-r-full bg-white ${anim} ${
                  isActive
                    ? 'h-10 opacity-100'
                    : 'h-0 opacity-0 group-hover:h-5 group-hover:opacity-100'
                }`}
              />
              <button
                type="button"
                onClick={() => onSelectServer(srv)}
                title={srv.name}
                className={`relative flex h-12 w-12 items-center justify-center text-[13px] font-bold uppercase cursor-pointer ${anim} ${
                  isActive
                    ? 'rounded-2xl bg-[var(--kave-primary)] text-[var(--kave-primary-fg)]'
                    : `rounded-[24px] hover:rounded-2xl ${avatarClass}`
                }`}
              >
                {(srv.name || 'S').slice(0, 2)}

                {voiceCount > 0 && (
                  <span className="absolute -bottom-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#10b981] px-1 text-[9px] font-bold text-[#0b1512] ring-2 ring-[var(--kave-userbar)]">
                    {voiceCount}
                  </span>
                )}
              </button>
            </div>
          );
        })}

        {/* Add / Join Server Button (subtle base, gains color on hover) */}
        <div className="relative flex w-full shrink-0 items-center justify-center pt-1">
          <button
            type="button"
            data-tour="create-server"
            onClick={onOpenServerModal}
            title="Criar ou entrar em servidor"
            className={`flex h-12 w-12 items-center justify-center rounded-[24px] bg-[var(--kave-sidebar)] text-[var(--kave-muted)] hover:rounded-2xl hover:bg-[#10b981] hover:text-white cursor-pointer ${anim}`}
          >
            <Plus className="h-5 w-5" />
          </button>
        </div>
      </div>
    </nav>
  );
}
