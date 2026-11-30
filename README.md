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
- **App Desktop ultraleve (Tauri + Rust)**: inicialização rápida e baixo impacto em FPS/RAM durante sessões de jogo.
- **Áudio e vídeo WebRTC P2P**: comunicação direta entre os participantes com baixa latência.
- **Monitoramento de conexão em tempo real**: métricas WebRTC (latência/ping e status da chamada) visíveis na interface.
- **Controle fino de áudio**: mute, deafen, controle de volume individual por participante e efeitos sonoros de feedback.

### Watch Party & Transmissão
- **Compartilhamento de tela**: transmita jogos, janelas ou a tela inteira diretamente na sala.
- **Player de vídeo local embutido**: selecione um arquivo de vídeo do seu PC e transmita diretamente no player da sala.
- **Suporte a legendas `.srt`**: carregue arquivos `.srt` locais sincronizados com o player.

### Experiência Social
- **Sistema de amigos e presença online**: adicione amigos, veja quem está online e acompanhe o status em tempo real.
- **Convites diretos para salas**: chame amigos para sua sala com um clique ou compartilhe o código da sala.
- **Chat integrado**: troca de mensagens em tempo real na sala com detecção automática de links clicáveis.
- **Temas personalizáveis**: alterne o visual do app conforme sua preferência.

---

## Arquitetura

O Kave separa **controle/sinalização** de **mídia** para manter o servidor leve e a transmissão com a menor latência possível:

```mermaid
flowchart LR
    subgraph ClientA["Cliente A (Web / Tauri Desktop)"]
        UI_A["React + Tailwind"]
        RTC_A["WebRTC (Áudio / Tela / Vídeo Local)"]
    end

    subgraph ClientB["Cliente B (Web / Tauri Desktop)"]
        UI_B["React + Tailwind"]
        RTC_B["WebRTC (Áudio / Tela / Vídeo Local)"]
    end

    Server["Servidor Node.js (Express + Socket.IO)<br/>Salas • Sinalização • Chat • Presença • Convites"]

    UI_A <-->|"Socket.IO (Sinalização, Chat, Social)"| Server
    UI_B <-->|"Socket.IO (Sinalização, Chat, Social)"| Server
    RTC_A <-->|"WebRTC P2P (Baixa Latência)"| RTC_B
```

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
├── client/                  # Frontend (React 19 + Vite + Tailwind CSS)
│   ├── public/              # Assets públicos (favicon)
│   ├── src/
│   │   ├── components/      # HomeView, RoomView, ChatPanel, FriendsModal, CallSidebarDrawer, KaveLogo
│   │   ├── lib/             # audio, sfx, srt, social, tauri, theme, webrtcStats
│   │   ├── App.tsx          # Fluxo principal da aplicação
│   │   └── types.ts         # Tipagens compartilhadas
│   └── src-tauri/           # Aplicação desktop nativa em Rust (Tauri)
├── server/                  # Servidor de sinalização, salas, chat e presença (Express + Socket.IO)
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
| `client/.env` | `VITE_SERVER_URL` | `http://localhost:3001` | URL do servidor de sinalização |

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

O projeto já inclui um arquivo [`render.yaml`](render.yaml) configurado na raiz para subir o servidor de sinalização diretamente no **Render** via Blueprint. Após o deploy, basta apontar `VITE_SERVER_URL` no cliente para a URL pública gerada.

---

## Roadmap

- [ ] Atalhos globais de teclado (Push-to-Talk e Mute rápido durante jogos)
- [ ] Overlay leve in-game
- [ ] Ajuste de bitrate/FPS dedicado na transmissão de tela
- [ ] Sincronização avançada de playback no player local

---

<div align="center">
  Feito com foco em performance e simplicidade.
</div>
