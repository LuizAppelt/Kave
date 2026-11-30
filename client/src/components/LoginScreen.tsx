import { useEffect, useRef, useState } from 'react';
import { KaveCubeIcon } from './KaveLogo';
import { loginWithGoogleCredential, type AuthUser } from '../lib/auth';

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
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('GSI load error')), {
        once: true,
      });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Falha ao carregar Google Identity Services.'));
    document.head.appendChild(script);
  });

  return gsiLoadPromise;
}

export function LoginScreen({ googleClientId, onAuthenticated }: LoginScreenProps) {
  const buttonContainerRef = useRef<HTMLDivElement | null>(null);
  const [loadingScript, setLoadingScript] = useState(Boolean(googleClientId));
  const [authenticating, setAuthenticating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onAuthenticatedRef = useRef(onAuthenticated);
  onAuthenticatedRef.current = onAuthenticated;

  useEffect(() => {
    if (!googleClientId) {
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
  }, [googleClientId]);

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
          {!googleClientId ? (
            <div className="w-full rounded-lg bg-[var(--kave-surface)] px-4 py-3 text-left text-xs text-[var(--kave-muted)] space-y-1">
              <div className="font-semibold text-white">GOOGLE_CLIENT_ID não configurado</div>
              <p>
                Defina <code className="font-mono text-[var(--kave-text)]">GOOGLE_CLIENT_ID</code> no{' '}
                <code className="font-mono text-[var(--kave-text)]">server/.env</code> e reinicie o servidor.
              </p>
            </div>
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
          <div className="mt-4 rounded-lg bg-[#ef4444]/15 px-3 py-2 text-xs font-medium text-[#ef4444]">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
