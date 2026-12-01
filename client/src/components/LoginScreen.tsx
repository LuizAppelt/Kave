import { useEffect, useRef, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { KaveCubeIcon } from './KaveLogo';
import {
  loginWithGoogleCredential,
  loginWithGoogleDesktopCode,
  type AuthUser,
} from '../lib/auth';
import { isTauriEnv, startDesktopGoogleOAuth } from '../lib/tauri';

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: {
            client_id: string;
            callback: (response: { credential?: string }) => void;
            auto_select?: boolean;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: {
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
              shape?: 'rectangular' | 'pill' | 'circle' | 'square';
              width?: number;
              locale?: string;
            }
          ) => void;
          prompt: () => void;
        };
      };
    };
  }
}

interface LoginScreenProps {
  googleClientId: string | null;
  googleDesktopClientId?: string | null;
  onAuthenticated: (user: AuthUser) => void;
}

let gsiLoadPromise: Promise<void> | null = null;

function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.google?.accounts?.id) return Promise.resolve();
  if (gsiLoadPromise) return gsiLoadPromise;

  gsiLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existing) {
      existing.remove();
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      gsiLoadPromise = null;
      reject(new Error('Falha ao carregar Google Identity Services.'));
    };
    document.head.appendChild(script);
  });

  return gsiLoadPromise;
}

export function LoginScreen({
  googleClientId,
  googleDesktopClientId,
  onAuthenticated,
}: LoginScreenProps) {
  const isDesktop = isTauriEnv();
  const effectiveDesktopClientId = googleDesktopClientId || googleClientId;

  const buttonContainerRef = useRef<HTMLDivElement | null>(null);
  const [loadingScript, setLoadingScript] = useState(!isDesktop && Boolean(googleClientId));
  const [scriptRetryTick, setScriptRetryTick] = useState(0);
  const [authenticating, setAuthenticating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onAuthenticatedRef = useRef(onAuthenticated);
  onAuthenticatedRef.current = onAuthenticated;

  useEffect(() => {
    if (isDesktop || !googleClientId) {
      setLoadingScript(false);
      return;
    }

    let cancelled = false;
    setLoadingScript(true);
    setError(null);

    loadGoogleIdentityScript()
      .then(() => {
        if (cancelled) return;
        const gsi = window.google?.accounts?.id;
        if (!gsi || !buttonContainerRef.current) {
          setError('Serviço de login do Google indisponível.');
          setLoadingScript(false);
          return;
        }

        gsi.initialize({
          client_id: googleClientId,
          auto_select: true,
          callback: async (response) => {
            const cred = response?.credential;
            if (!cred) {
              setError('Credencial do Google não recebida.');
              return;
            }
            setAuthenticating(true);
            setError(null);
            const res = await loginWithGoogleCredential(cred);
            setAuthenticating(false);
            if (!res.ok || !res.user) {
              setError(res.error || 'Falha ao autenticar com o Google.');
              return;
            }
            onAuthenticatedRef.current(res.user);
          },
        });

        buttonContainerRef.current.innerHTML = '';
        gsi.renderButton(buttonContainerRef.current, {
          theme: 'filled_black',
          size: 'large',
          text: 'continue_with',
          shape: 'rectangular',
          width: 280,
          locale: 'pt-BR',
        });

        setLoadingScript(false);
      })
      .catch(() => {
        if (!cancelled) {
          setError('Não foi possível carregar o script do Google.');
          setLoadingScript(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [googleClientId, isDesktop, scriptRetryTick]);

  const handleDesktopGoogleLogin = async () => {
    if (!effectiveDesktopClientId) return;
    setAuthenticating(true);
    setError(null);
    try {
      const { code, codeVerifier, redirectUri } = await startDesktopGoogleOAuth(
        effectiveDesktopClientId
      );
      const res = await loginWithGoogleDesktopCode(code, codeVerifier, redirectUri);
      if (!res.ok || !res.user) {
        setError(res.error || 'Falha ao validar login Google.');
        return;
      }
      onAuthenticatedRef.current(res.user);
    } catch (err) {
      setError(
        typeof err === 'string'
          ? err
          : err instanceof Error
          ? err.message
          : 'Não foi possível concluir o login no navegador.'
      );
    } finally {
      setAuthenticating(false);
    }
  };

  const missingClientId = isDesktop ? !effectiveDesktopClientId : !googleClientId;

  return (
    <div className="flex h-full w-full items-center justify-center bg-[var(--kave-userbar)] p-6 select-none">
      <div className="w-full max-w-sm rounded-xl border border-white/[0.06] bg-[var(--kave-bg)] p-8 text-center shadow-2xl">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--kave-sidebar)]">
          <KaveCubeIcon size={40} />
        </div>

        <h1 className="font-display text-xl font-bold tracking-tight text-white">
          Entrar no KAVE
        </h1>
        <p className="mt-1.5 text-xs text-[var(--kave-muted)]">
          Conecte-se com sua conta Google para acessar servidores e chamadas.
        </p>

        <div className="mt-6 flex flex-col items-center justify-center min-h-[44px]">
          {missingClientId ? (
            <div className="w-full rounded-lg bg-[var(--kave-surface)] px-4 py-3 text-left text-xs text-[var(--kave-muted)] space-y-1">
              <div className="font-semibold text-white">Serviço de login indisponível</div>
              <p>
                Não foi possível obter a configuração de autenticação do servidor. Verifique sua
                conexão ou se o servidor está online.
              </p>
            </div>
          ) : isDesktop ? (
            <>
              <button
                type="button"
                disabled={authenticating}
                onClick={handleDesktopGoogleLogin}
                className="flex w-full max-w-[280px] items-center justify-center gap-2.5 rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-zinc-900 hover:bg-zinc-100 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <ExternalLink className="h-4 w-4 shrink-0" />
                {authenticating ? 'Aguardando navegador...' : 'Continuar com Google'}
              </button>
              <p className="mt-2.5 text-[11px] text-[var(--kave-muted)]">
                O login abrirá no navegador padrão do Windows (OAuth Desktop seguro).
              </p>
            </>
          ) : (
            <>
              <div
                ref={buttonContainerRef}
                className={authenticating || loadingScript ? 'opacity-50 pointer-events-none' : ''}
              />
              {(loadingScript || authenticating) && (
                <p className="mt-3 text-xs text-[var(--kave-muted)]">
                  {authenticating ? 'Validando conta Google...' : 'Carregando login...'}
                </p>
              )}
            </>
          )}
        </div>

        {error && (
          <div className="mt-4 rounded-lg bg-[#ef4444]/15 px-3 py-2 text-xs font-medium text-[#ef4444] space-y-2">
            <div>{error}</div>
            {!isDesktop && !authenticating && (
              <button
                type="button"
                onClick={() => setScriptRetryTick((t) => t + 1)}
                className="inline-flex items-center gap-1.5 rounded-md bg-white/[0.08] px-2.5 py-1 text-[11px] text-white hover:bg-white/[0.15] cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" />
                Tentar novamente
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
