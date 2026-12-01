<div align="center">
  <img src="client/public/favicon.svg" alt="Kave Logo" width="84" height="84" />
  <h1>Kave</h1>
  <p><strong>Comunicação por voz, watch party e transmissão de tela ultraleve — feito para jogar e assistir junto sem pesar no PC.</strong></p>

  <p>
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS" />
    <img src="https://img.shields.io/badge/Tauri-Desktop-FFC131?style=flat-square&logo=tauri&logoColor=black" alt="Tauri" />
    <img src="https://img.shields.io/badge/WebRTC-P2P-333333?style=flat-square&logo=webrtc&logoColor=white" alt="WebRTC" />
    <img src="https://img.shields.io/badge/Socket.IO-4.8-010101?style=flat-square&logo=socketdotio&logoColor=white" alt="Socket.IO" />
  </p>
</div>

---

## Por que o Kave existe?

Softwares tradicionais de voz e comunidade ficaram pesados, consomem muita RAM em segundo plano durante jogos e passaram a restringir ou remover recursos essenciais de compartilhamento.

O **Kave** nasce com três pilares claros:

1. **Otimização real para jogos**: construído como app desktop nativo com **Tauri (Rust)** em vez de Electron — sem empacotar um Chromium inteiro, mantendo o consumo de memória e CPU lá embaixo enquanto você joga.
2. **Transmissão de tela sem barreiras**: compartilhamento de tela direto via **WebRTC P2P** de baixa latência, trazendo de volta a experiência fluida e sem amarras que se perdeu em outras plataformas.
3. **Player embutido para arquivos locais**: assista filmes, animes, replays ou vídeos salvos no seu computador direto pela sala, transmitindo o arquivo local para seus amigos com **suporte nativo a legendas `.srt`**.

---

## Principais Funcionalidades

### Foco em Performance & Jogos
- **App Desktop ultraleve (Tauri 2 + Rust)**: inicialização rápida, bandeja do sistema (*tray*), minimização silenciosa ao fechar e baixo impacto em FPS/RAM durante jogos.
- **Atalhos globais in-game**: controle rápido de microfone (`Ctrl+Shift+M`) e deafen (`Ctrl+Shift+D`) mesmo em jogos em tela cheia.
- **Áudio e vídeo WebRTC P2P**: comunicação direta entre os participantes com áudio Opus estéreo e baixa latência.
- **Monitoramento de conexão em tempo real**: métricas WebRTC (latência/ping e status da chamada) visíveis na interface.
- **Controle fino de áudio**: mute, deafen, perfis de entrada (isolamento de voz/normal), controle de volume individual por participante e efeitos sonoros de feedback.

### Watch Party & Transmissão
- **Compartilhamento de tela configurável**: transmita jogos, janelas ou a tela inteira com seleção de resolução (`720p`/`1080p`) e taxa de quadros (`30`/`60 FPS`).
- **Player de vídeo local embutido**: selecione um arquivo de vídeo do seu PC e transmita diretamente no player da sala.
- **Suporte a legendas `.srt`**: carregue arquivos `.srt` locais convertidos e sincronizados automaticamente no player.

### Experiência Social & Servidores
- **Login com Google OAuth 2.0**: autenticação verificada via JWKS com sessão JWT persistente (`HttpOnly` cookie de 30 dias) e onboarding guiado.
- **Servidores fixos**: crie ou entre via convite (com senha opcional) em servidores persistentes com canais dedicados de texto e voz.
- **Amigos, DMs e grupos**: adicione amigos, acompanhe presença online em tempo real, indicador de digitação, envio de imagens e convites diretos para salas.
- **Temas personalizáveis**: 4 temas prontos (*Graphite Indigo*, *Obsidian Amber*, *Ember*, *Emerald*) além de paleta customizada.

---

## Arquitetura

O Kave separa **controle/sinalização** de **mídia** para manter o servidor leve e a transmissão com a menor latência possível:

![Arquitetura do Kave](docs/kave-architecture.svg "Kave — Separação entre plano de controle (Express + Socket.IO no Render) e plano de mídia direta WebRTC P2P")

> 💡 Para a versão interativa com **resumo ao passar o mouse em cada bloco** e alternância **PT-BR / EN**, abra [`docs/kave-architecture.html`](docs/kave-architecture.html) no navegador (ou publique via GitHub Pages).

<details>
<summary><strong>Resumo dos componentes da arquitetura</strong></summary>

- **Tauri 2 + Armazenamento Local (`client/src-tauri`)**: shell desktop nativo em Rust com bandeja do sistema (*tray*), atalhos globais (`Ctrl+Shift+M` / `Ctrl+Shift+D`) e cache local em `localStorage`.
- **React 19 + Tailwind (`client/src`)**: interface principal com salas de voz, servidores fixos, amigos, DMs, grupos, onboarding e temas.
- **Motor de Mídia WebRTC (`RoomView` / `lib/audio.ts` / `lib/srt.ts`)**: plano de mídia P2P direto com áudio Opus estéreo, transmissão de tela (`720p`/`1080p`, `30`/`60 FPS`) e vídeo local com legendas `.srt`.
- **API de Auth Express (`server/index.js`)**: valida o `id_token` do Google via JWKS, emite sessão JWT HS256 (`kave_session`) e expõe `/auth/*` e `/health`.
- **Hub Realtime Socket.IO (`server/index.js`)**: orquestra sinalização WebRTC (`offer`/`answer`/`ice-candidate`), salas de voz, servidores fixos, chat em tempo real, presença online e convites.
- **Persistência em JSON (`server/data/`)**: armazena contas (`users.json`), servidores fixos (`servers.json`) e filas offline (`pending_queues.json`).
- **Google Identity & STUN**: verificação OAuth 2.0 via JWKS e servidores STUN públicos (`stun.l.google.com:19302`) para travessia NAT entre peers.

</details>

---

## Preview

> Espaço reservado para capturas de tela da interface.

| Tela Inicial & Amigos | Sala de Watch Party / Transmissão |
| :---: | :---: |
| *(adicione um print aqui)* | *(adicione um print aqui)* |

---

## Estrutura do Projeto

```text
Kave/
├── client/                  # Frontend (React 19 + Vite + Tailwind CSS 4)
│   ├── public/              # Assets públicos (favicon)
│   ├── src/
│   │   ├── components/      # HomeView, RoomView, ServerView, ServerRail, LoginScreen, ScreenShareModal, ChatPanel, FriendsModal, OnboardingTour, UserSettingsModal...
│   │   ├── lib/             # auth, audio, imageUpload, sfx, srt, social, tauri, theme, webrtcStats
│   │   ├── App.tsx          # Fluxo principal da aplicação
│   │   └── types.ts         # Tipagens compartilhadas
│   └── src-tauri/           # Aplicação desktop nativa em Rust (Tauri 2 + Tray + Global Shortcuts)
├── docs/                    # Diagramas de arquitetura (.svg para README e .html interativo PT-BR/EN)
├── server/                  # Servidor Express 5 + Socket.IO 4.8 (Auth Google, Sinalização, Salas, Servidores e Social)
│   ├── data/                # Persistência em JSON (users.json, servers.json, pending_queues.json)
│   └── index.js
└── render.yaml              # Blueprint de deploy do servidor no Render
```

---

## Como Rodar Localmente

### Pré-requisitos
- **Node.js** 18+ e **npm**
- *(Opcional, para o app desktop)* **Rust / Cargo** e dependências do [Tauri](https://v2.tauri.app/start/prerequisites/)

### 1. Clone o repositório
```bash
git clone https://github.com/LuizAppelt/Kave.git
cd Kave
```

### 2. Configure as variáveis de ambiente
Copie os arquivos de exemplo:

```bash
# Servidor
cp server/.env.example server/.env

# Cliente
cp client/.env.example client/.env
```

| Arquivo | Variável | Padrão | Descrição |
| :--- | :--- | :--- | :--- |
| `server/.env` | `PORT` | `3001` | Porta HTTP/Socket.IO do servidor |
| `server/.env` | `GOOGLE_CLIENT_ID` | *(obrigatório para login)* | Client ID OAuth 2.0 do Google Cloud Console |
| `server/.env` | `JWT_SECRET` | *(dev fallback)* | Chave secreta para assinatura dos cookies de sessão JWT |
| `client/.env` | `VITE_SERVER_URL` | `http://localhost:3001` | URL do servidor de sinalização e autenticação |
| `client/.env` | `VITE_GOOGLE_CLIENT_ID` | *(opcional)* | Mesmo Client ID do Google (fallback se não servido via `/auth/me`) |

### 3. Inicie o servidor
```bash
cd server
npm install
npm run dev
```
Verifique se está ativo em `http://localhost:3001/health`.

### 4. Inicie o cliente (Web ou Desktop)

**Modo Web:**
```bash
cd client
npm install
npm run dev
```
Acesse `http://localhost:5173`.

**Modo Desktop (Tauri):**
```bash
cd client
npm install
npm run tauri dev
```

---

## Deploy do Servidor (Render)

O projeto já inclui um arquivo [`render.yaml`](render.yaml) configurado na raiz para subir o servidor de sinalização diretamente no **Render** via Blueprint. Após o deploy, configure `GOOGLE_CLIENT_ID` e `JWT_SECRET` no painel do Render e aponte `VITE_SERVER_URL` no cliente para a URL pública gerada.

---

## Roadmap

- [x] Atalhos globais de teclado para Mute (`Ctrl+Shift+M`) e Deafen (`Ctrl+Shift+D`) + bandeja do sistema
- [x] Seleção de resolução (`720p`/`1080p`) e FPS (`30`/`60`) na transmissão de tela
- [ ] Push-to-Talk configurável e atalhos personalizáveis
- [ ] Overlay leve in-game
- [ ] Ajuste fino de bitrate na transmissão de tela
- [ ] Sincronização avançada de playback no player local

---

<div align="center">
  Feito com foco em performance e simplicidade.
</div>
