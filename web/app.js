/**
 * Seven Acesso Remoto — Lógica WebRTC, Sinalização Unificada P2P e Controle Mouse/Teclado
 * Seven Contabilidade (contecomseven.com.br)
 */

// Configuração dos servidores STUN públicos para conexão P2P (NAT Traversal)
const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' }
  ]
};

const PEER_PREFIX = 'remotedesk-p2p-';

// Função auxiliar para Hashing SHA-256 com fallback puro em JS caso crypto.subtle esteja indisponível (HTTP LAN)
async function sha256(text) {
  if (window.crypto && window.crypto.subtle) {
    const encoder = new TextEncoder();
    const data = encoder.encode(text);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }
  const rightRotate = (value, amount) => (value >>> amount) | (value << (32 - amount));
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = '';
  const words = [];
  const asciiBitLength = text.length * 8;
  let hash = [];
  const k = [];
  let primeCounter = 0;
  const isComposite = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }
  text += '\x80';
  while ((text.length % 64) - 56) text += '\x00';
  for (let i = 0; i < text.length; i++) {
    const j = text.charCodeAt(i);
    if (j >> 8) return '';
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;
  for (let j = 0; j < words.length;) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15], w2 = w[i - 2];
      const a = hash[0], e = hash[4];
      const temp1 =
        hash[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & hash[5]) ^ (~e & hash[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7] +
                (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
              0);
      const temp2 =
        (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash = [(temp1 + temp2) | 0].concat(hash);
      hash[4] = (hash[4] + temp1) | 0;
      hash.pop();
    }
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
  }
  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? 0 : '') + b.toString(16);
    }
  }
  return result;
}

class RemoteDeskApp {
  constructor() {
    this.signalingWs = null;
    this.nativeAgentWs = null;
    this.nativeAgentReady = false;
    this.nativeAccessibilityOk = false;
    this.accessibilityPollTimer = null;

    this.peerConnection = null;
    this.dataChannel = null;
    this.localStream = null;
    this.myHostId = null;
    this.connectedRemoteId = null;
    this.isInputControlActive = true;
    this.pendingClientId = null;

    // Estado do modo PeerJS Cloud (rede global unificada)
    this.usePeerJS = false;
    this.peer = null;
    this.peerHostConns = {};
    this.peerMediaCalls = {};
    this.peerClientConn = null;
    this.peerClientCall = null;
    this.peerConnectTimeout = null;

    // Modo cliente: página aberta pelo SevenAcesso.exe (http://localhost:8080/?modo=cliente)
    this.clientMode = new URLSearchParams(window.location.search).get('modo') === 'cliente';
    this.fixedIdRetries = 0;
    this.autoShareTried = false;

    this.cacheDOM();
    this.bindEvents();
    if (this.clientMode) {
      document.body.classList.add('modo-cliente');
      const title = document.querySelector('.console-section .section-header h2');
      if (title) title.textContent = 'Informe este ID ao analista da Seven';
      document.title = 'Seven Acesso Remoto';
    }
    this.initUnattendedAccess();
    this.connectSignalingServer();
    this.connectNativeAgent();
  }

  cacheDOM() {
    this.serverStatusDot = document.getElementById('server-status-dot');
    this.serverStatusText = document.getElementById('server-status-text');
    this.hostIdDisplay = document.getElementById('host-id-display');
    this.btnCopyId = document.getElementById('btn-copy-id');
    this.btnStartSharing = document.getElementById('btn-start-sharing');
    this.agentStatusDot = document.getElementById('agent-status-dot');
    this.agentStatusText = document.getElementById('agent-status-text');
    this.btnFixAccessibility = document.getElementById('btn-fix-accessibility');

    // Acesso Não Supervisionado
    this.toggleUnattended = document.getElementById('toggle-unattended');
    this.unattendedFields = document.getElementById('unattended-fields');
    this.unattendedPasswordInput = document.getElementById('unattended-password-input');
    this.btnSaveUnattended = document.getElementById('btn-save-unattended');
    this.unattendedStatusBadge = document.getElementById('unattended-status-badge');

    // Modal de Senha no Cliente
    this.passwordModal = document.getElementById('password-modal');
    this.clientPasswordInput = document.getElementById('client-password-input');
    this.passwordErrorText = document.getElementById('password-error-text');
    this.btnSubmitPassword = document.getElementById('btn-submit-password');
    this.btnRequestManual = document.getElementById('btn-request-manual');
    this.btnCancelPassword = document.getElementById('btn-cancel-password');

    this.remoteIdInput = document.getElementById('remote-id-input');
    this.btnConnectRemote = document.getElementById('btn-connect-remote');

    this.dashboardView = document.getElementById('dashboard-view');
    this.remoteSessionView = document.getElementById('remote-session-view');
    this.sessionTargetId = document.getElementById('session-target-id');
    this.remoteAgentBadge = document.getElementById('remote-agent-badge');
    this.remoteVideo = document.getElementById('remote-video');
    this.sessionOverlay = document.getElementById('session-overlay');
    this.overlayStatusText = document.getElementById('overlay-status-text');

    this.btnToggleInput = document.getElementById('btn-toggle-input');
    this.toggleInputLabel = document.getElementById('toggle-input-label');
    this.btnFullscreen = document.getElementById('btn-fullscreen');
    this.btnDisconnect = document.getElementById('btn-disconnect');

    this.accessModal = document.getElementById('access-modal');
    this.modalClientName = document.getElementById('modal-client-name');
    this.btnAcceptAccess = document.getElementById('btn-accept-access');
    this.btnRejectAccess = document.getElementById('btn-reject-access');
  }

  bindEvents() {
    this.btnCopyId.addEventListener('click', () => this.copyHostId());
    this.btnStartSharing.addEventListener('click', () => this.startScreenSharing());
    this.btnConnectRemote.addEventListener('click', () => this.initiateRemoteConnection());

    if (this.btnFixAccessibility) {
      this.btnFixAccessibility.addEventListener('click', () => {
        if (this.agentBlockedByBrowser) {
          this.showLoopbackPermissionHelp();
        } else {
          this.requestMacAccessibility();
        }
      });
    }

    // Eventos de Acesso Não Supervisionado (Host)
    this.toggleUnattended.addEventListener('change', (e) => this.handleUnattendedToggle(e.target.checked));
    this.btnSaveUnattended.addEventListener('click', () => this.saveUnattendedPassword());
    this.unattendedPasswordInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') this.saveUnattendedPassword();
    });

    // Eventos do Modal de Senha (Cliente)
    this.btnSubmitPassword.addEventListener('click', () => this.submitRemotePassword());
    this.clientPasswordInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') this.submitRemotePassword();
    });
    this.btnRequestManual.addEventListener('click', () => this.requestManualApproval());
    this.btnCancelPassword.addEventListener('click', () => {
      this.passwordModal.classList.add('hidden');
      this.disconnectSession();
    });

    // Formatação do ID com hífen automático (XXX-XXX-XXX)
    this.remoteIdInput.addEventListener('input', (e) => {
      let val = e.target.value.replace(/\D/g, '');
      if (val.length > 3 && val.length <= 6) {
        val = val.slice(0, 3) + '-' + val.slice(3);
      } else if (val.length > 6) {
        val = val.slice(0, 3) + '-' + val.slice(3, 6) + '-' + val.slice(6, 9);
      }
      e.target.value = val;
    });

    this.remoteIdInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') this.initiateRemoteConnection();
    });

    this.btnAcceptAccess.addEventListener('click', () => this.handleAccessDecision(true));
    this.btnRejectAccess.addEventListener('click', () => this.handleAccessDecision(false));

    this.btnToggleInput.addEventListener('click', () => {
      this.toggleInputControl();
      this.remoteVideo.focus({ preventScroll: true });
    });
    this.btnFullscreen.addEventListener('click', () => {
      this.toggleFullscreen();
      this.remoteVideo.focus({ preventScroll: true });
    });
    this.btnDisconnect.addEventListener('click', () => this.disconnectSession());

    // Eventos do mouse e teclado na visualização remota
    this.setupRemoteInputListeners();
  }

  generateNineDigitId() {
    const n = Math.floor(100000000 + Math.random() * 900000000);
    const s = String(n);
    return `${s.slice(0, 3)}-${s.slice(3, 6)}-${s.slice(6, 9)}`;
  }

  // ==========================================
  // CONEXÃO DE SINALIZAÇÃO UNIFICADA
  // ==========================================

  connectSignalingServer() {
    const params = new URLSearchParams(window.location.search);
    const forceLocalWs = params.get('local') === '1';

    if (forceLocalWs) {
      this.connectWebSocketFallback();
      return;
    }

    // Usa PeerJS Cloud por padrão para que o site no GitHub Pages e o app local
    // se enxerguem na mesma rede P2P global pela internet.
    if (typeof Peer !== 'undefined') {
      this.connectPeerJS();
    } else {
      this.connectWebSocketFallback();
    }
  }

  // Site publicado (GitHub Pages ou remoto.contecomseven.com.br): não existe servidor /ws,
  // só a rede P2P. O servidor local só existe quando a página vem do próprio computador.
  isStaticSite() {
    const h = window.location.hostname;
    return h.endsWith('github.io') || h.endsWith('contecomseven.com.br');
  }

  connectWebSocketFallback() {
    const hostname = window.location.hostname;
    if (this.isStaticSite() || window.location.protocol === 'file:') {
      this.serverStatusDot.className = 'status-indicator offline';
      this.serverStatusText.textContent = 'Falha na rede P2P. Verifique sua internet.';
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;

    try {
      this.signalingWs = new WebSocket(wsUrl);
    } catch (err) {
      return;
    }

    this.signalingWs.onopen = () => {
      this.usePeerJS = false;
      this.serverStatusDot.className = 'status-indicator online';
      this.serverStatusText.textContent = 'Servidor Local Online (LAN)';
      this.signalingWs.send(JSON.stringify({ type: 'register_host' }));
    };

    this.signalingWs.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        this.handleSignalingMessage(data);
      } catch (err) {
        console.error('Erro ao processar mensagem de sinalização:', err);
      }
    };

    this.signalingWs.onclose = () => {
      this.serverStatusDot.className = 'status-indicator offline';
      this.serverStatusText.textContent = 'Desconectado do servidor. Reconectando...';
      setTimeout(() => this.connectSignalingServer(), 2500);
    };
  }

  connectPeerJS() {
    this.usePeerJS = true;
    if (this.peer) {
      try { this.peer.destroy(); } catch (e) {}
      this.peer = null;
    }

    this.serverStatusDot.className = 'status-indicator';
    this.serverStatusText.textContent = 'Conectando à rede P2P...';

    let candidateId = this.generateNineDigitId();
    if (this.clientMode) {
      // ID fixo, como no AnyDesk: o mesmo número a cada vez que o cliente abre o programa
      let saved = null;
      try { saved = localStorage.getItem('seven_id_fixo'); } catch (e) {}
      if (saved && /^\d{3}-\d{3}-\d{3}$/.test(saved)) {
        candidateId = saved;
      } else {
        try { localStorage.setItem('seven_id_fixo', candidateId); } catch (e) {}
      }
    }
    this.peer = new Peer(PEER_PREFIX + candidateId, {
      config: RTC_CONFIG,
      debug: 1
    });

    this.peer.on('open', () => {
      this.myHostId = candidateId;
      this.hostIdDisplay.textContent = candidateId;
      this.serverStatusDot.className = 'status-indicator online';
      this.serverStatusText.textContent = 'Rede P2P Seven Online';
      this.fixedIdRetries = 0;
      if (this.clientMode) {
        this.autoStartSharing();
      }
    });

    this.peer.on('connection', (conn) => {
      this.setupPeerHostConnection(conn);
    });

    this.peer.on('call', (call) => {
      this.handleIncomingPeerCall(call);
    });

    this.peer.on('disconnected', () => {
      if (this.peer && !this.peer.destroyed) {
        this.serverStatusDot.className = 'status-indicator';
        this.serverStatusText.textContent = 'Reconectando à rede P2P...';
        try { this.peer.reconnect(); } catch (e) {}
      }
    });

    this.peer.on('error', (err) => {
      console.warn('[PeerJS]', err.type, err.message);
      if (err.type === 'unavailable-id') {
        if (this.clientMode) {
          // O ID fixo é do computador: nunca troca. Se outra janela antiga ainda o usa
          // (ou o registro anterior ainda não expirou na rede P2P), tenta de novo com o MESMO ID.
          this.fixedIdRetries++;
          this.serverStatusText.textContent = this.fixedIdRetries > 6
            ? 'Seu ID está em uso por outra janela do Seven Acesso. Feche-a ou reinicie o computador.'
            : 'Recuperando seu ID...';
          try { this.peer.destroy(); } catch (e) {}
          this.peer = null;
          setTimeout(() => this.connectPeerJS(), 5000);
        } else {
          if (this.clientMode) {
            try { localStorage.removeItem('seven_id_fixo'); } catch (e) {}
          }
          setTimeout(() => this.connectPeerJS(), 200);
        }
      } else if (err.type === 'peer-unavailable') {
        if (this.peerConnectTimeout) {
          clearTimeout(this.peerConnectTimeout);
          this.peerConnectTimeout = null;
        }
        alert(`O computador com ID ${this.connectedRemoteId || ''} não está online ou não foi encontrado.`);
        this.resetSessionUI();
      } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error' || err.type === 'socket-closed') {
        // Se estiver rodando localmente sem internet, tenta fallback para /ws
        const hostname = window.location.hostname;
        if (!this.isStaticSite() && window.location.protocol !== 'file:' && !this.myHostId) {
          try { this.peer.destroy(); } catch (e) {}
          this.peer = null;
          this.connectWebSocketFallback();
          return;
        }
        this.serverStatusDot.className = 'status-indicator offline';
        this.serverStatusText.textContent = 'Falha na rede P2P. Reconectando...';
        setTimeout(() => this.connectPeerJS(), 3000);
      }
    });
  }

  setupPeerHostConnection(conn) {
    this.peerHostConns[conn.peer] = conn;

    conn.on('data', (raw) => {
      let msg;
      try {
        msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
      } catch (e) {
        return;
      }

      // Eventos de mouse/teclado enviados pelo cliente conectado
      if (msg && msg.action) {
        if (this.nativeAgentWs && this.nativeAgentWs.readyState === WebSocket.OPEN) {
          this.nativeAgentWs.send(typeof raw === 'string' ? raw : JSON.stringify(raw));
        }
        return;
      }

      if (!msg || !msg.type) return;

      if (msg.type === 'request_access') {
        this.pendingClientId = conn.peer;
        this.modalClientName.textContent = msg.client_name || `Cliente (${conn.peer.replace(PEER_PREFIX, '')})`;

        const unattendedEnabled = localStorage.getItem('remotedesk_unattended_enabled') === 'true';
        const hasSavedHash = !!localStorage.getItem('remotedesk_unattended_hash');

        if (unattendedEnabled && hasSavedHash) {
          conn.send(JSON.stringify({ type: 'auth_challenge', requires_password: true }));
        } else {
          this.accessModal.classList.remove('hidden');
        }
      } else if (msg.type === 'submit_auth') {
        const currentHash = localStorage.getItem('remotedesk_unattended_hash');
        if (currentHash && msg.password_hash === currentHash) {
          this.handleAccessDecision(true, conn.peer);
        } else {
          conn.send(JSON.stringify({
            type: 'auth_failed',
            message: 'Senha incorreta. Verifique e tente novamente.'
          }));
        }
      } else if (msg.type === 'request_manual_approval') {
        this.pendingClientId = conn.peer;
        this.modalClientName.textContent = msg.client_name || `Cliente (${conn.peer.replace(PEER_PREFIX, '')})`;
        this.accessModal.classList.remove('hidden');
      } else if (msg.type === 'disconnect_session') {
        if (this.peerMediaCalls[conn.peer]) {
          this.peerMediaCalls[conn.peer].close();
          delete this.peerMediaCalls[conn.peer];
        }
        try { conn.close(); } catch (e) {}
      }
    });

    conn.on('close', () => {
      delete this.peerHostConns[conn.peer];
      if (this.peerMediaCalls[conn.peer]) {
        this.peerMediaCalls[conn.peer].close();
        delete this.peerMediaCalls[conn.peer];
      }
    });
  }

  handleIncomingPeerCall(call) {
    this.peerClientCall = call;
    call.answer();

    call.on('stream', (remoteStream) => {
      this.remoteVideo.srcObject = remoteStream;
      this.remoteVideo.play().catch(() => {});
      this.sessionOverlay.classList.add('hidden');
      this.remoteVideo.focus({ preventScroll: true });
    });

    call.on('close', () => {
      if (this.connectedRemoteId) {
        this.resetSessionUI();
      }
    });
  }

  // ==========================================
  // AGENTE NATIVO LOCAL (MOUSE E TECLADO)
  // ==========================================

  // Página aberta a partir da própria máquina (app local em http://localhost:8080)?
  // Nesse caso o navegador não exige permissão de "rede local" para falar com o agente.
  isLoopbackOrigin() {
    const h = window.location.hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost');
  }

  // Chrome/Edge 147+ (abr/2026) exigem a permissão "Local Network Access" para que um site
  // público (ex.: GitHub Pages) abra WebSocket para 127.0.0.1. Sem ela, o agente nunca conecta
  // e a sessão fica "Apenas Visualização". Retorna 'granted' | 'prompt' | 'denied' | 'unknown'.
  async getLoopbackPermissionState() {
    if (this.isLoopbackOrigin() || !navigator.permissions || !navigator.permissions.query) {
      return 'unknown';
    }
    for (const name of ['loopback-network', 'local-network-access', 'local-network']) {
      try {
        const status = await navigator.permissions.query({ name });
        if (!this.loopbackPermissionWatched) {
          this.loopbackPermissionWatched = true;
          status.addEventListener('change', () => {
            this.loopbackPermissionState = status.state;
            if (status.state !== 'denied') {
              this.connectNativeAgent();
            } else {
              this.showAgentBlockedByBrowser();
            }
          });
        }
        return status.state;
      } catch (e) {
        // Nome de permissão não suportado por esta versão do navegador; tenta o próximo
      }
    }
    return 'unknown';
  }

  showAgentBlockedByBrowser() {
    this.nativeAgentReady = false;
    this.nativeAccessibilityOk = false;
    this.agentBlockedByBrowser = true;
    this.agentStatusDot.className = 'agent-dot warning';
    this.agentStatusText.textContent = 'O navegador bloqueou o acesso ao agente de mouse/teclado. Libere a permissão de rede local deste site.';
    if (this.btnFixAccessibility) {
      this.btnFixAccessibility.textContent = 'Como liberar';
      this.btnFixAccessibility.classList.remove('hidden');
    }
    this.broadcastAgentStatusToClients();
  }

  showLoopbackPermissionHelp() {
    alert(
      'O navegador está bloqueando a ligação entre este site e o agente Seven Acesso.\n\n' +
      'Para liberar:\n' +
      '1. Clique no ícone à esquerda do endereço do site (cadeado ou "Ver informações do site").\n' +
      '   No Edge em modo aplicativo, use o menu "..." no topo da janela > Configurações do site.\n' +
      '2. Procure "Acesso à rede local" / "Dispositivos na rede local" / "Loopback" e marque "Permitir".\n' +
      '3. Recarregue a página (F5).\n\n' +
      'Confirme também que a janela preta do agente (SevenAcesso-Windows.bat) ou o app Seven Acesso está aberto.'
    );
  }

  async connectNativeAgent() {
    if (this.nativeAgentWs && (this.nativeAgentWs.readyState === WebSocket.OPEN || this.nativeAgentWs.readyState === WebSocket.CONNECTING)) {
      return;
    }
    if (this.nativeAgentRetryTimer) {
      clearTimeout(this.nativeAgentRetryTimer);
      this.nativeAgentRetryTimer = null;
    }

    this.loopbackPermissionState = await this.getLoopbackPermissionState();
    if (this.loopbackPermissionState === 'denied') {
      // Tentar de novo não adianta enquanto a permissão estiver negada; o listener de 'change' reconecta
      this.showAgentBlockedByBrowser();
      return;
    }
    if (this.loopbackPermissionState === 'prompt') {
      this.agentStatusDot.className = 'agent-dot warning';
      this.agentStatusText.textContent = 'Clique em "Permitir" no aviso do navegador para liberar o controle de mouse/teclado.';
    }

    try {
      // No app do cliente o agente usa porta própria (informada na URL: ?agente=52816)
      const agentPort = new URLSearchParams(window.location.search).get('agente') || '9999';
      this.nativeAgentWs = new WebSocket(`ws://127.0.0.1:${/^\d{2,5}$/.test(agentPort) ? agentPort : '9999'}`);

      this.nativeAgentWs.onopen = () => {
        this.nativeAgentReady = true;
        this.agentBlockedByBrowser = false;
        if (this.btnFixAccessibility) {
          this.btnFixAccessibility.textContent = 'Ativar Acessibilidade';
        }
        this.nativeAgentWs.send(JSON.stringify({ action: 'get_status' }));
      };

      this.nativeAgentWs.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'agent_status') {
            this.updateLocalAgentUI(msg);
          }
        } catch (e) {}
      };

      this.nativeAgentWs.onclose = async () => {
        this.nativeAgentReady = false;
        this.nativeAccessibilityOk = false;
        const state = await this.getLoopbackPermissionState();
        if (state === 'denied') {
          this.showAgentBlockedByBrowser();
          return;
        }
        this.agentBlockedByBrowser = false;
        this.agentStatusDot.className = 'agent-dot';
        this.agentStatusText.textContent = 'Agente nativo inativo — abra o app Seven Acesso neste computador para liberar mouse/teclado';
        if (this.btnFixAccessibility) {
          this.btnFixAccessibility.classList.add('hidden');
        }
        this.broadcastAgentStatusToClients();
        this.nativeAgentRetryTimer = setTimeout(() => this.connectNativeAgent(), 4000);
      };

      this.nativeAgentWs.onerror = () => {};
    } catch (e) {
      this.nativeAgentRetryTimer = setTimeout(() => this.connectNativeAgent(), 4000);
    }
  }

  updateLocalAgentUI(status) {
    this.nativeAgentReady = !!status.ready;
    this.nativeAccessibilityOk = !!status.accessibility;

    if (this.nativeAgentReady && this.nativeAccessibilityOk) {
      this.agentStatusDot.className = 'agent-dot online';
      this.agentStatusText.textContent = 'Agente nativo de mouse/teclado: Ativo e pronto';
      if (this.btnFixAccessibility) {
        this.btnFixAccessibility.classList.add('hidden');
      }
      if (this.accessibilityPollTimer) {
        clearInterval(this.accessibilityPollTimer);
        this.accessibilityPollTimer = null;
      }
    } else if (this.nativeAgentReady && !this.nativeAccessibilityOk) {
      this.agentStatusDot.className = 'agent-dot warning';
      this.agentStatusText.textContent = 'Agente ativo, mas sem permissão de Acessibilidade no macOS (mouse/teclado bloqueados)';
      if (this.btnFixAccessibility) {
        this.btnFixAccessibility.classList.remove('hidden');
      }
      // Continua verificando a cada 2s caso o usuário libere em Ajustes do Sistema
      if (!this.accessibilityPollTimer) {
        this.accessibilityPollTimer = setInterval(() => {
          if (this.nativeAgentWs && this.nativeAgentWs.readyState === WebSocket.OPEN) {
            this.nativeAgentWs.send(JSON.stringify({ action: 'get_status' }));
          }
        }, 2000);
      }
    }
    this.broadcastAgentStatusToClients();
  }

  requestMacAccessibility() {
    if (this.nativeAgentWs && this.nativeAgentWs.readyState === WebSocket.OPEN) {
      this.nativeAgentWs.send(JSON.stringify({ action: 'request_accessibility_prompt' }));
      alert('Se o macOS exibir a janela de permissão, clique em "Abrir Ajustes do Sistema" > Privacidade e Segurança > Acessibilidade e ative o Terminal / Python / Seven Acesso.');
    }
  }

  broadcastAgentStatusToClients() {
    const payload = JSON.stringify({
      type: 'host_agent_status',
      ready: this.nativeAgentReady,
      accessibility: this.nativeAccessibilityOk,
      blocked_by_browser: !!this.agentBlockedByBrowser
    });
    if (this.usePeerJS) {
      Object.values(this.peerHostConns).forEach((conn) => {
        if (conn && conn.open) {
          try { conn.send(payload); } catch (e) {}
        }
      });
    } else if (this.dataChannel && this.dataChannel.readyState === 'open') {
      try { this.dataChannel.send(payload); } catch (e) {}
    }
  }

  updateRemoteAgentBadge(ready, accessibility, blockedByBrowser = false) {
    if (!this.remoteAgentBadge) return;
    if (!ready && blockedByBrowser) {
      this.remoteAgentBadge.className = 'remote-agent-badge warning';
      this.remoteAgentBadge.textContent = 'Navegador do Host bloqueou o controle (liberar "rede local")';
    } else if (ready && accessibility) {
      this.remoteAgentBadge.className = 'remote-agent-badge ok';
      this.remoteAgentBadge.textContent = 'Mouse e Teclado Ativos';
    } else if (ready && !accessibility) {
      this.remoteAgentBadge.className = 'remote-agent-badge warning';
      this.remoteAgentBadge.textContent = 'Host sem Acessibilidade (macOS)';
    } else {
      this.remoteAgentBadge.className = 'remote-agent-badge offline';
      this.remoteAgentBadge.textContent = 'Apenas Visualização (Agente offline no Host)';
    }
  }

  // ==========================================
  // GERENCIAMENTO DE ACESSO NÃO SUPERVISIONADO
  // ==========================================

  initUnattendedAccess() {
    const isEnabled = localStorage.getItem('remotedesk_unattended_enabled') === 'true';
    const savedHash = localStorage.getItem('remotedesk_unattended_hash');

    this.toggleUnattended.checked = isEnabled;
    if (isEnabled) {
      this.unattendedFields.classList.remove('hidden');
    }

    if (savedHash) {
      this.unattendedStatusBadge.textContent = '✓ Senha ativa e salva com SHA-256';
      this.unattendedStatusBadge.className = 'unattended-status saved';
    } else {
      this.unattendedStatusBadge.textContent = 'Nenhuma senha definida';
      this.unattendedStatusBadge.className = 'unattended-status';
    }
  }

  handleUnattendedToggle(enabled) {
    localStorage.setItem('remotedesk_unattended_enabled', enabled ? 'true' : 'false');
    if (enabled) {
      this.unattendedFields.classList.remove('hidden');
      this.unattendedPasswordInput.focus();
    } else {
      this.unattendedFields.classList.add('hidden');
    }
  }

  async saveUnattendedPassword() {
    const rawPassword = this.unattendedPasswordInput.value.trim();
    if (!rawPassword) {
      alert('Digite uma senha para o acesso não supervisionado.');
      return;
    }

    const hash = await sha256(rawPassword);
    localStorage.setItem('remotedesk_unattended_hash', hash);
    this.unattendedPasswordInput.value = '';
    this.unattendedStatusBadge.textContent = '✓ Senha ativa e salva com SHA-256';
    this.unattendedStatusBadge.className = 'unattended-status saved';

    const orig = this.btnSaveUnattended.innerHTML;
    this.btnSaveUnattended.innerHTML = `
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
        <polyline points="20 6 9 17 4 12"></polyline>
      </svg>
    `;
    setTimeout(() => this.btnSaveUnattended.innerHTML = orig, 1500);
  }

  sendControlMessage(payload) {
    const serialized = JSON.stringify(payload);
    if (this.usePeerJS) {
      if (this.peerClientConn && this.peerClientConn.open) {
        this.peerClientConn.send(serialized);
      }
    } else if (this.signalingWs && this.signalingWs.readyState === WebSocket.OPEN) {
      this.signalingWs.send(serialized);
    }
  }

  async submitRemotePassword() {
    const rawPass = this.clientPasswordInput.value.trim();
    if (!rawPass) return;

    this.passwordErrorText.classList.add('hidden');
    const hash = await sha256(rawPass);

    this.sendControlMessage({
      type: 'submit_auth',
      target_id: this.connectedRemoteId,
      password_hash: hash
    });
  }

  requestManualApproval() {
    this.passwordModal.classList.add('hidden');
    this.sessionOverlay.classList.remove('hidden');
    this.overlayStatusText.textContent = 'Solicitando aprovação manual ao usuário remoto...';

    this.sendControlMessage({
      type: 'request_manual_approval',
      target_id: this.connectedRemoteId,
      client_name: 'Equipe Seven'
    });
  }

  handleSignalingMessage(data) {
    switch (data.type) {
      case 'host_registered':
        this.myHostId = data.host_id;
        this.hostIdDisplay.textContent = this.myHostId;
        break;

      case 'connection_requested':
        this.pendingClientId = data.client_id;
        this.modalClientName.textContent = data.client_name || `Cliente (${data.client_id})`;

        const unattendedEnabled = localStorage.getItem('remotedesk_unattended_enabled') === 'true';
        const hasSavedHash = !!localStorage.getItem('remotedesk_unattended_hash');

        if (unattendedEnabled && hasSavedHash) {
          this.signalingWs.send(JSON.stringify({
            type: 'auth_challenge',
            client_id: data.client_id,
            requires_password: true
          }));
        } else {
          this.accessModal.classList.remove('hidden');
        }
        break;

      case 'verify_auth':
        const currentHash = localStorage.getItem('remotedesk_unattended_hash');
        if (currentHash && data.password_hash === currentHash) {
          this.handleAccessDecision(true, data.client_id);
        } else {
          this.signalingWs.send(JSON.stringify({
            type: 'auth_failed',
            client_id: data.client_id,
            message: 'Senha incorreta. Verifique e tente novamente.'
          }));
        }
        break;

      case 'auth_challenge':
        this.passwordErrorText.classList.add('hidden');
        this.clientPasswordInput.value = '';
        this.passwordModal.classList.remove('hidden');
        setTimeout(() => this.clientPasswordInput.focus(), 100);
        break;

      case 'auth_failed':
        this.passwordErrorText.textContent = data.message || 'Senha incorreta.';
        this.passwordErrorText.classList.remove('hidden');
        this.clientPasswordInput.focus();
        break;

      case 'manual_approval_requested':
        this.pendingClientId = data.client_id;
        this.modalClientName.textContent = data.client_name || `Cliente (${data.client_id})`;
        this.accessModal.classList.remove('hidden');
        break;

      case 'access_accepted':
        this.passwordModal.classList.add('hidden');
        this.overlayStatusText.textContent = 'Acesso permitido! Estabelecendo fluxo P2P...';
        if (typeof data.agent_ready !== 'undefined') {
          this.updateRemoteAgentBadge(data.agent_ready, data.agent_accessibility, data.agent_blocked_by_browser);
        }
        if (!this.usePeerJS) {
          this.startClientWebRTC();
        }
        break;

      case 'host_agent_status':
        this.updateRemoteAgentBadge(data.ready, data.accessibility, data.blocked_by_browser);
        break;

      case 'access_rejected':
        this.passwordModal.classList.add('hidden');
        alert(data.message || 'O acesso foi recusado pelo computador remoto.');
        this.resetSessionUI();
        break;

      case 'webrtc_offer':
        this.handleWebRTCOffer(data.sender_id, data.sdp);
        break;

      case 'webrtc_answer':
        this.handleWebRTCAnswer(data.sdp);
        break;

      case 'webrtc_candidate':
        this.handleNewICECandidate(data.candidate);
        break;

      case 'peer_disconnected':
        alert(data.message || 'A sessão foi encerrada pela outra ponta.');
        this.resetSessionUI();
        break;

      case 'error':
        alert(data.message);
        this.resetSessionUI();
        break;
    }
  }

  // ==========================================
  // LÓGICA DO HOST (QUEM COMPARTILHA A TELA)
  // ==========================================

  // No .exe a tela inteira é escolhida automaticamente pelo navegador; o cliente não precisa clicar.
  async autoStartSharing() {
    if (this.autoShareTried || this.localStream) return;
    this.autoShareTried = true;
    const ok = await this.startScreenSharing({ silent: true });
    if (!ok) {
      if (this.isMacClient()) {
        this.showMacScreenRecordingHelp();
      } else {
        this.agentStatusText.textContent = 'Clique em "Iniciar Compartilhamento de Tela" para liberar o acesso.';
      }
    }
  }

  isMacClient() {
    return this.clientMode && /Mac/i.test(navigator.platform || navigator.userAgent);
  }

  // No Mac, o macOS só deixa o Chrome capturar a tela depois que a pessoa libera
  // "Gravação de Tela" nos Ajustes — e o Chrome precisa ser reaberto em seguida.
  showMacScreenRecordingHelp() {
    if (document.getElementById('mac-screen-help')) return;
    const box = document.createElement('div');
    box.id = 'mac-screen-help';
    box.className = 'mac-permission-help';
    box.innerHTML = `
      <strong>Falta liberar a Gravação de Tela no Mac</strong>
      <ol>
        <li>Clique em <b>Abrir Ajustes</b> abaixo.</li>
        <li>Na lista <b>Gravação de Tela</b>, ative o <b>Google Chrome</b>.</li>
        <li>Feche esta janela e abra o <b>Seven Acesso</b> de novo.</li>
      </ol>
      <div class="mac-permission-actions">
        <button type="button" class="btn btn-primary" id="btn-open-screen-settings">Abrir Ajustes</button>
        <button type="button" class="btn btn-secondary" id="btn-retry-share">Tentar novamente</button>
      </div>
    `;
    const anchor = this.btnStartSharing && this.btnStartSharing.parentNode;
    if (anchor) {
      anchor.insertBefore(box, this.btnStartSharing.nextSibling);
    }
    box.querySelector('#btn-open-screen-settings').addEventListener('click', () => {
      if (this.nativeAgentWs && this.nativeAgentWs.readyState === WebSocket.OPEN) {
        this.nativeAgentWs.send(JSON.stringify({ action: 'open_screen_recording_settings' }));
      }
    });
    box.querySelector('#btn-retry-share').addEventListener('click', async () => {
      const ok = await this.startScreenSharing({ silent: true });
      if (ok) box.remove();
    });
  }

  async startScreenSharing(options = {}) {
    if (this.localStream) return true;
    try {
      this.localStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          cursor: 'always',
          // 30 fps é o padrão de ferramentas de acesso remoto: metade da banda de 60 fps,
          // menos atraso no codificador e imagem mais estável em internet comum.
          frameRate: { ideal: 30, max: 30 }
        },
        audio: false
      });
      const capturedTrack = this.localStream.getVideoTracks()[0];
      if (capturedTrack && 'contentHint' in capturedTrack) {
        capturedTrack.contentHint = 'detail';
      }

      this.btnStartSharing.classList.remove('btn-primary');
      this.btnStartSharing.classList.add('btn-success');
      this.btnStartSharing.innerHTML = `
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
        Tela Pronta para Transmissão
      `;

      this.localStream.getVideoTracks()[0].onended = () => {
        this.btnStartSharing.classList.remove('btn-success');
        this.btnStartSharing.classList.add('btn-primary');
        this.btnStartSharing.innerHTML = `
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="10"></circle>
            <polygon points="10 8 16 12 10 16 10 8"></polygon>
          </svg>
          Iniciar Compartilhamento de Tela
        `;
        this.localStream = null;
      };
      return true;
    } catch (err) {
      console.error('Erro ao capturar tela:', err);
      if (!options.silent) {
        alert('Não foi possível capturar a tela. Verifique as permissões do navegador.');
      }
      return false;
    }
  }

  async handleAccessDecision(accepted, specificClientId = null) {
    this.accessModal.classList.add('hidden');
    const clientId = specificClientId || this.pendingClientId;
    if (!clientId) return;
    this.pendingClientId = null;

    if (this.usePeerJS) {
      const conn = this.peerHostConns[clientId];
      if (!conn || !conn.open) return;

      if (!accepted) {
        conn.send(JSON.stringify({
          type: 'access_rejected',
          message: 'O usuário remoto recusou o pedido de conexão.'
        }));
        setTimeout(() => { try { conn.close(); } catch (e) {} }, 200);
        return;
      }

      if (!this.localStream) {
        const ok = await this.startScreenSharing();
        if (!ok || !this.localStream) {
          conn.send(JSON.stringify({
            type: 'access_rejected',
            message: 'O computador remoto cancelou o compartilhamento de tela.'
          }));
          return;
        }
      }

      conn.send(JSON.stringify({
        type: 'access_accepted',
        host_id: this.myHostId,
        agent_ready: this.nativeAgentReady,
        agent_accessibility: this.nativeAccessibilityOk,
        agent_blocked_by_browser: !!this.agentBlockedByBrowser
      }));
      const call = this.peer.call(clientId, this.localStream);
      this.peerMediaCalls[clientId] = call;
      this.tuneVideoSenderWhenReady(call.peerConnection);
      return;
    }

    if (accepted && !this.localStream) {
      const ok = await this.startScreenSharing();
      if (!ok || !this.localStream) {
        this.signalingWs.send(JSON.stringify({
          type: 'respond_access',
          client_id: clientId,
          accepted: false
        }));
        return;
      }
    }

    this.signalingWs.send(JSON.stringify({
      type: 'respond_access',
      client_id: clientId,
      accepted: accepted
    }));

    if (accepted) {
      this.setupHostPeerConnection(clientId);
    }
  }

  async setupHostPeerConnection(clientId) {
    this.peerConnection = new RTCPeerConnection(RTC_CONFIG);

    if (this.localStream) {
      this.localStream.getTracks().forEach(track => {
        this.peerConnection.addTrack(track, this.localStream);
      });
    }

    this.peerConnection.ondatachannel = (event) => {
      this.dataChannel = event.channel;
      this.dataChannel.onopen = () => {
        this.broadcastAgentStatusToClients();
      };
      this.dataChannel.onmessage = (e) => {
        if (this.nativeAgentWs && this.nativeAgentWs.readyState === WebSocket.OPEN) {
          this.nativeAgentWs.send(e.data);
        }
      };
    };

    this.peerConnection.onicecandidate = (event) => {
      if (event.candidate) {
        this.signalingWs.send(JSON.stringify({
          type: 'webrtc_candidate',
          target_id: clientId,
          candidate: event.candidate
        }));
      }
    };

    const offer = await this.peerConnection.createOffer();
    await this.peerConnection.setLocalDescription(offer);
    this.tuneVideoSenderWhenReady(this.peerConnection);

    this.signalingWs.send(JSON.stringify({
      type: 'webrtc_offer',
      target_id: clientId,
      sdp: offer
    }));
  }

  // ==========================================
  // LÓGICA DO CLIENTE (QUEM ACESSA REMOTAMENTE)
  // ==========================================

  initiateRemoteConnection() {
    const targetId = this.remoteIdInput.value.trim();
    if (!targetId || targetId.length < 9) {
      alert('Por favor, digite um ID de computador válido (ex: 123-456-789).');
      return;
    }

    if (this.usePeerJS && (!this.peer || !this.myHostId)) {
      alert('Aguarde a conexão com a rede P2P ser estabelecida antes de conectar.');
      return;
    }

    this.connectedRemoteId = targetId;
    this.sessionTargetId.textContent = `Conectado a: ${targetId}`;
    if (this.remoteAgentBadge) {
      this.remoteAgentBadge.className = 'remote-agent-badge';
      this.remoteAgentBadge.textContent = 'Verificando controle...';
    }
    this.dashboardView.classList.add('hidden');
    this.remoteSessionView.classList.remove('hidden');
    this.sessionOverlay.classList.remove('hidden');
    this.overlayStatusText.textContent = 'Conectando ao computador remoto...';

    if (this.usePeerJS) {
      const targetPeerId = PEER_PREFIX + targetId;
      const conn = this.peer.connect(targetPeerId, { reliable: true });
      this.peerClientConn = conn;

      this.peerConnectTimeout = setTimeout(() => {
        if (this.peerClientConn === conn && !conn.open) {
          alert(`Não foi possível alcançar o computador ${targetId}. Verifique se o ID está correto e online.`);
          this.resetSessionUI();
        }
      }, 15000);

      conn.on('open', () => {
        if (this.peerConnectTimeout) {
          clearTimeout(this.peerConnectTimeout);
          this.peerConnectTimeout = null;
        }
        this.overlayStatusText.textContent = 'Solicitando autorização ao computador remoto...';
        conn.send(JSON.stringify({
          type: 'request_access',
          client_name: 'Equipe Seven'
        }));
      });

      conn.on('data', (raw) => {
        try {
          const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
          this.handleSignalingMessage(data);
        } catch (e) {}
      });

      conn.on('close', () => {
        if (this.connectedRemoteId) {
          alert('A sessão foi encerrada pela outra ponta.');
          this.resetSessionUI();
        }
      });
      return;
    }

    this.overlayStatusText.textContent = 'Solicitando autorização ao computador remoto...';
    this.signalingWs.send(JSON.stringify({
      type: 'request_access',
      target_id: targetId,
      client_name: 'Equipe Seven'
    }));
  }

  startClientWebRTC() {
    this.peerConnection = new RTCPeerConnection(RTC_CONFIG);

    // Canal ordenado e confiável para garantir que nenhum clique ou tecla seja perdido
    this.dataChannel = this.peerConnection.createDataChannel('input-events', {
      ordered: true
    });

    this.dataChannel.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        if (msg.type === 'host_agent_status') {
          this.updateRemoteAgentBadge(msg.ready, msg.accessibility, msg.blocked_by_browser);
        }
      } catch (err) {}
    };

    this.peerConnection.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        this.remoteVideo.srcObject = event.streams[0];
        this.remoteVideo.play().catch(() => {});
        this.sessionOverlay.classList.add('hidden');
        this.remoteVideo.focus({ preventScroll: true });
      }
    };

    this.peerConnection.onicecandidate = (event) => {
      if (event.candidate) {
        this.signalingWs.send(JSON.stringify({
          type: 'webrtc_candidate',
          target_id: this.connectedRemoteId,
          candidate: event.candidate
        }));
      }
    };
  }

  async handleWebRTCOffer(senderId, sdp) {
    if (!this.peerConnection) {
      this.startClientWebRTC();
    }
    await this.peerConnection.setRemoteDescription(new RTCSessionDescription(sdp));
    const answer = await this.peerConnection.createAnswer();
    await this.peerConnection.setLocalDescription(answer);

    this.signalingWs.send(JSON.stringify({
      type: 'webrtc_answer',
      target_id: senderId,
      sdp: answer
    }));
  }

  async handleWebRTCAnswer(sdp) {
    if (this.peerConnection) {
      await this.peerConnection.setRemoteDescription(new RTCSessionDescription(sdp));
    }
  }

  async handleNewICECandidate(candidate) {
    if (this.peerConnection && candidate) {
      try {
        await this.peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.error('Erro ao adicionar candidato ICE:', err);
      }
    }
  }

  // ==========================================
  // CAPTURA E INJEÇÃO DE EVENTOS DE ENTRADA
  // ==========================================

  isInputChannelOpen() {
    if (this.usePeerJS) {
      return !!(this.peerClientConn && this.peerClientConn.open);
    }
    return !!(this.dataChannel && this.dataChannel.readyState === 'open');
  }

  sendInputPayload(payload) {
    const serialized = JSON.stringify(payload);
    if (this.usePeerJS) {
      if (this.peerClientConn && this.peerClientConn.open) {
        this.peerClientConn.send(serialized);
      }
    } else if (this.dataChannel && this.dataChannel.readyState === 'open') {
      this.dataChannel.send(serialized);
    }
  }

  // O navegador limita o vídeo de compartilhamento de tela a ~2,5 Mbps por padrão:
  // a imagem borra e "trava" quando o mouse mexe em algo. Aumenta o limite e mantém 30 fps.
  tuneVideoSenderWhenReady(pc) {
    if (!pc) return;
    const apply = async () => {
      const senders = pc.getSenders ? pc.getSenders() : [];
      for (const sender of senders) {
        if (!sender.track || sender.track.kind !== 'video') continue;
        try {
          const params = sender.getParameters();
          if (!params.encodings || !params.encodings.length) params.encodings = [{}];
          params.encodings[0].maxBitrate = 8000000;
          params.encodings[0].maxFramerate = 30;
          params.degradationPreference = 'balanced';
          await sender.setParameters(params);
        } catch (e) {
          console.warn('Não foi possível ajustar o envio de vídeo:', e);
        }
      }
    };
    if (pc.connectionState === 'connected') {
      apply();
    } else {
      const onChange = () => {
        if (pc.connectionState === 'connected') {
          pc.removeEventListener('connectionstatechange', onChange);
          apply();
        }
      };
      pc.addEventListener('connectionstatechange', onChange);
      setTimeout(apply, 1500);
    }
  }

  setupRemoteInputListeners() {
    // Movimento do Mouse (com suporte a arrastar / drag).
    // Junta os movimentos e envia no máximo um por quadro de tela, SEMPRE com a última
    // posição — antes os movimentos dentro de 16 ms eram descartados e o cursor remoto
    // parava antes do ponto onde o mouse realmente estava.
    let pendingMove = null;
    let moveScheduled = false;
    const flushMove = () => {
      moveScheduled = false;
      if (!pendingMove) return;
      const norm = pendingMove;
      pendingMove = null;
      this.sendInputPayload({ action: 'mouse_move', x: norm.x, y: norm.y });
    };
    this.remoteVideo.addEventListener('mousemove', (e) => {
      if (!this.isInputControlActive || !this.isInputChannelOpen()) return;
      const norm = this.getNormalizedCoordinates(e);
      if (!norm) return;
      pendingMove = norm;
      if (!moveScheduled) {
        moveScheduled = true;
        requestAnimationFrame(flushMove);
      }
    });
    this.flushPendingMouseMove = flushMove;

    // Clique pressionado (MouseDown) e foco automático para teclado
    this.remoteVideo.addEventListener('mousedown', (e) => {
      this.remoteVideo.focus({ preventScroll: true });
      if (!this.isInputControlActive || !this.isInputChannelOpen()) return;
      e.preventDefault();
      flushMove();

      const norm = this.getNormalizedCoordinates(e);
      const btn = e.button === 0 ? 'left' : (e.button === 2 ? 'right' : 'middle');
      if (norm) {
        this.sendInputPayload({
          action: 'mouse_down',
          button: btn,
          x: norm.x,
          y: norm.y
        });
      }
    });

    // Clique solto (MouseUp)
    this.remoteVideo.addEventListener('mouseup', (e) => {
      if (!this.isInputControlActive || !this.isInputChannelOpen()) return;
      e.preventDefault();
      flushMove();

      const norm = this.getNormalizedCoordinates(e);
      const btn = e.button === 0 ? 'left' : (e.button === 2 ? 'right' : 'middle');
      if (norm) {
        this.sendInputPayload({
          action: 'mouse_up',
          button: btn,
          x: norm.x,
          y: norm.y
        });
      }
    });

    // Rolagem proporcional. Antes cada evento virava 3 linhas fixas: o trackpad do Mac
    // dispara dezenas de eventos por gesto, e a página do outro lado "voava".
    // Agora soma o deslocamento real e envia em unidades do Windows (120 = 1 clique da roda).
    let wheelAccX = 0;
    let wheelAccY = 0;
    let wheelTimer = null;
    const flushWheel = () => {
      wheelTimer = null;
      const wy = Math.round(-wheelAccY * 1.2);
      const wx = Math.round(wheelAccX * 1.2);
      wheelAccX = 0;
      wheelAccY = 0;
      if (wy === 0 && wx === 0) return;
      this.sendInputPayload({
        action: 'mouse_scroll',
        wy: wy,
        wx: wx,
        // compatibilidade com agentes antigos (linhas)
        dy: wy ? Math.sign(wy) * Math.max(1, Math.round(Math.abs(wy) / 40)) : 0,
        dx: wx ? Math.sign(wx) * Math.max(1, Math.round(Math.abs(wx) / 40)) : 0
      });
    };
    this.remoteVideo.addEventListener('wheel', (e) => {
      if (!this.isInputControlActive || !this.isInputChannelOpen()) return;
      e.preventDefault();
      // deltaMode: 0 = pixels, 1 = linhas, 2 = páginas
      const unit = e.deltaMode === 1 ? 40 : (e.deltaMode === 2 ? 800 : 1);
      wheelAccY += e.deltaY * unit;
      wheelAccX += e.deltaX * unit;
      if (!wheelTimer) wheelTimer = setTimeout(flushWheel, 30);
    }, { passive: false });

    // Bloqueia menu de contexto do navegador para repassar botão direito do mouse
    this.remoteVideo.addEventListener('contextmenu', (e) => e.preventDefault());

    // Teclado completo (texto Unicode, Espaço, teclas especiais e atalhos Ctrl/Cmd/Alt)
    window.addEventListener('keydown', (e) => {
      if (!this.isInputControlActive || this.remoteSessionView.classList.contains('hidden')) return;
      if (!this.isInputChannelOpen()) return;
      // Não captura o teclado enquanto houver uma janela aberta (ex.: senha) ou um campo de texto em foco
      if (document.querySelector('.modal-backdrop:not(.hidden)')) return;
      const alvo = e.target;
      if (alvo && (alvo.tagName === 'INPUT' || alvo.tagName === 'TEXTAREA' || alvo.isContentEditable)) return;

      // Impede que o navegador intercepte Tab, Espaço, Setas, Enter ou atalhos durante a sessão remota
      if (e.key !== 'F12') {
        e.preventDefault();
      }

      const modifiers = {
        ctrl: e.ctrlKey,
        shift: e.shiftKey,
        alt: e.altKey,
        meta: e.metaKey
      };

      const isModifierOnly = ['Shift', 'Control', 'Alt', 'Meta', 'AltGraph'].includes(e.key);
      if (isModifierOnly && e.repeat) return;

      if (e.key === ' ') {
        this.sendInputPayload({
          action: 'key_down',
          key: 'space',
          modifiers: modifiers
        });
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        this.sendInputPayload({
          action: 'type_text',
          text: e.key
        });
      } else {
        this.sendInputPayload({
          action: 'key_down',
          key: e.key,
          modifiers: modifiers
        });
      }
    });

    window.addEventListener('keyup', (e) => {
      if (!this.isInputControlActive || this.remoteSessionView.classList.contains('hidden')) return;
      if (!this.isInputChannelOpen()) return;
      // Não captura o teclado enquanto houver uma janela aberta (ex.: senha) ou um campo de texto em foco
      if (document.querySelector('.modal-backdrop:not(.hidden)')) return;
      const alvo = e.target;
      if (alvo && (alvo.tagName === 'INPUT' || alvo.tagName === 'TEXTAREA' || alvo.isContentEditable)) return;

      if (e.key !== 'F12') {
        e.preventDefault();
      }

      // Caracteres comuns digitados via type_text não precisam de key_up
      if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        return;
      }

      const keyToSend = e.key === ' ' ? 'space' : e.key;
      this.sendInputPayload({
        action: 'key_up',
        key: keyToSend,
        modifiers: {
          ctrl: e.ctrlKey,
          shift: e.shiftKey,
          alt: e.altKey,
          meta: e.metaKey
        }
      });
    });
  }

  getNormalizedCoordinates(e) {
    const rect = this.remoteVideo.getBoundingClientRect();
    const videoWidth = this.remoteVideo.videoWidth;
    const videoHeight = this.remoteVideo.videoHeight;

    if (!videoWidth || !videoHeight) return null;

    const videoRatio = videoWidth / videoHeight;
    const containerRatio = rect.width / rect.height;

    let displayWidth, displayHeight, offsetX, offsetY;

    if (containerRatio > videoRatio) {
      displayHeight = rect.height;
      displayWidth = rect.height * videoRatio;
      offsetX = (rect.width - displayWidth) / 2;
      offsetY = 0;
    } else {
      displayWidth = rect.width;
      displayHeight = rect.width / videoRatio;
      offsetX = 0;
      offsetY = (rect.height - displayHeight) / 2;
    }

    const mouseX = e.clientX - rect.left - offsetX;
    const mouseY = e.clientY - rect.top - offsetY;

    const normX = Math.max(0, Math.min(1, mouseX / displayWidth));
    const normY = Math.max(0, Math.min(1, mouseY / displayHeight));

    return { x: normX, y: normY };
  }

  // ==========================================
  // FERRAMENTAS & CONTROLES DA SESSÃO
  // ==========================================

  toggleInputControl() {
    this.isInputControlActive = !this.isInputControlActive;
    if (this.isInputControlActive) {
      this.btnToggleInput.classList.add('active');
      if (this.toggleInputLabel) {
        this.toggleInputLabel.textContent = 'Controle Ativo';
      }
    } else {
      this.btnToggleInput.classList.remove('active');
      if (this.toggleInputLabel) {
        this.toggleInputLabel.textContent = 'Apenas Visualização';
      }
    }
  }

  toggleFullscreen() {
    if (!document.fullscreenElement) {
      this.remoteSessionView.requestFullscreen().catch(err => console.error(err));
    } else {
      document.exitFullscreen().catch(err => console.error(err));
    }
  }

  disconnectSession() {
    if (this.usePeerJS) {
      if (this.peerClientConn && this.peerClientConn.open) {
        this.peerClientConn.send(JSON.stringify({ type: 'disconnect_session' }));
      }
    } else if (this.signalingWs && this.signalingWs.readyState === WebSocket.OPEN) {
      this.signalingWs.send(JSON.stringify({ type: 'disconnect_session' }));
    }
    this.resetSessionUI();
  }

  resetSessionUI() {
    if (this.peerConnectTimeout) {
      clearTimeout(this.peerConnectTimeout);
      this.peerConnectTimeout = null;
    }
    this.connectedRemoteId = null;

    if (this.peerClientCall) {
      try { this.peerClientCall.close(); } catch (e) {}
      this.peerClientCall = null;
    }
    if (this.peerClientConn) {
      try { this.peerClientConn.close(); } catch (e) {}
      this.peerClientConn = null;
    }
    if (this.peerConnection) {
      this.peerConnection.close();
      this.peerConnection = null;
    }
    if (this.dataChannel) {
      this.dataChannel.close();
      this.dataChannel = null;
    }
    this.remoteVideo.srcObject = null;
    this.remoteSessionView.classList.add('hidden');
    this.dashboardView.classList.remove('hidden');
    this.passwordModal.classList.add('hidden');
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  }

  copyHostId() {
    if (!this.myHostId) return;
    navigator.clipboard.writeText(this.myHostId).then(() => {
      const orig = this.btnCopyId.innerHTML;
      this.btnCopyId.innerHTML = `
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
      `;
      setTimeout(() => this.btnCopyId.innerHTML = orig, 1500);
    });
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.app = new RemoteDeskApp();
});
