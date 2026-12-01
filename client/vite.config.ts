import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  // Guard production builds against accidentally bundling localhost / insecure HTTP
  if (command === 'build' && mode === 'production' && env.KAVE_ALLOW_LOCAL_BUILD !== '1') {
    const serverUrl = (env.VITE_SERVER_URL || '').trim()
    const isLocal =
      !serverUrl ||
      /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(\/|$)/i.test(serverUrl)
    if (isLocal || !serverUrl.startsWith('https://')) {
      throw new Error(
        `[kave-build] Build de produção bloqueado: VITE_SERVER_URL deve usar https:// e não apontar para localhost (atual: "${serverUrl || '(vazio)'}"). ` +
          `Defina VITE_SERVER_URL=https://... ou use KAVE_ALLOW_LOCAL_BUILD=1 para testes locais.`
      )
    }
  }

  return {
    plugins: [react(), tailwindcss()],
    clearScreen: false,
    server: {
      port: 5173,
      strictPort: true,
      watch: {
        ignored: ['**/src-tauri/**'],
      },
    },
  }
})
