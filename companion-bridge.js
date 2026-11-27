// companion-bridge.js - Authenticated Loopback Bridge for Tauri 2 Windows Floating Chat Companion
// + Browser Document Picture-in-Picture (PiP) Fallback + In-App Low-Opacity Hover Chat

const CompanionBridge = {
  WS_URL: 'ws://127.0.0.1:47821',
  ws: null,
  connected: false,
  enabled: false,
  sessionToken: null,
  roomState: {
    connected: false,
    peerName: 'Peer',
    selfName: 'You',
    screenSharing: false,
    inCall: false
  },
  _reconnectTimer: null,
  _recentBuffer: [],
  _pipWindow: null,
  _hoverFadeTimer: null,

  init(enabled = false) {
    this.enabled = Boolean(enabled);
    this._updateStatusUI();
    if (this.enabled) {
      this.connect();
    }
  },

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (this.enabled) {
      if (this.connected && this.ws && this.ws.readyState === WebSocket.OPEN) {
        this._send({ type: 'SET_VISIBLE', visible: true });
      } else {
        this.connect();
      }
    } else {
      // IMPORTANT: Hiding the floating window NEVER disconnects the room, screen share, audio call, or chat sync!
      if (this.connected && this.ws && this.ws.readyState === WebSocket.OPEN) {
        this._send({ type: 'SET_VISIBLE', visible: false });
      }
      this.closePiPWindow();
    }
    this._updateStatusUI();
  },

  restoreFloatingWindow() {
    this.enabled = true;
    const toggle = document.getElementById('toggle-win-companion');
    if (toggle) toggle.checked = true;
    if (window.App) {
      App.settings.winCompanion = true;
      App.saveSettings();
    }
    if (this.connected && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this._send({ type: 'SET_VISIBLE', visible: true, focus: true });
      if (window.App) App.showToast('Windows Floating Chat restored');
    } else {
      this.connect();
      if (window.App) App.showToast('Connecting to Windows Floating Chat Companion...');
    }
    this._updateStatusUI();
  },

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    clearTimeout(this._reconnectTimer);
    try {
      const ws = new WebSocket(this.WS_URL);
      this.ws = ws;

      ws.onopen = () => {
        this.connected = true;
        this._updateStatusUI();
        // Authenticate companion against current room session
        this._sendAuth();
        this._send({ type: 'SET_VISIBLE', visible: this.enabled });
        // Replay in-memory session messages (last 20) for seamless sync without disk history
        if (this.roomState.connected && this._recentBuffer.length) {
          this._send({ type: 'SYNC_BUFFER', messages: this._recentBuffer.slice(-20) });
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (!msg || !msg.type) return;

          if (msg.type === 'SEND_CHAT' && typeof msg.text === 'string') {
            // Verify token matches active session
            if (this.sessionToken && msg.token && msg.token !== this.sessionToken) return;
            const clean = msg.text.trim();
            if (clean && window.App && App.sendChatMessage) {
              App.sendChatMessage(clean);
            }
          } else if (msg.type === 'VISIBILITY_CHANGED') {
            // Sync toggle if hidden from companion/tray without disconnecting anything
            this.enabled = Boolean(msg.visible);
            const toggle = document.getElementById('toggle-win-companion');
            if (toggle) toggle.checked = this.enabled;
            if (window.App) {
              App.settings.winCompanion = this.enabled;
              App.saveSettings();
            }
            this._updateStatusUI();
          }
        } catch (e) {}
      };

      ws.onclose = () => {
        this.connected = false;
        this.ws = null;
        this._updateStatusUI();
        if (this.enabled || this.roomState.connected) {
          this._reconnectTimer = setTimeout(() => this.connect(), 3500);
        }
      };

      ws.onerror = () => {
        // Silent — companion app may simply not be running right now
      };
    } catch (e) {
      this.connected = false;
    }
  },

  _send(obj) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify({ ...obj, token: this.sessionToken || '' }));
      return true;
    } catch (e) {
      return false;
    }
  },

  _sendAuth() {
    this._send({
      type: 'ROOM_AUTH',
      sessionToken: this.sessionToken || '',
      roomState: this.roomState
    });
  },

  onRoomConnected(sessionId, peerName, selfName) {
    // Generate ephemeral per-session authentication token
    this.sessionToken = `${sessionId || Utils.generateId()}-${Utils.generateId().slice(0, 12)}`;
    this._recentBuffer = [];
    this.roomState = {
      connected: true,
      peerName: peerName || 'Peer',
      selfName: selfName || 'You',
      screenSharing: false,
      inCall: false
    };
    if (this.enabled && !this.connected) this.connect();
    this._sendAuth();
    this._syncPiPHeader();
  },

  onPeerNameUpdated(peerName) {
    this.roomState.peerName = peerName || 'Peer';
    this._send({ type: 'ROOM_STATE', roomState: this.roomState });
    this._syncPiPHeader();
  },

  onScreenShareState(isSharing) {
    this.roomState.screenSharing = Boolean(isSharing);
    this._send({ type: 'ROOM_STATE', roomState: this.roomState });
    if (!isSharing) {
      this._send({ type: 'ANNOT_EVENT', payload: { type: Protocol.TYPES.ANNOT_CLEAR } });
    }
  },

  onCallState(inCall) {
    this.roomState.inCall = Boolean(inCall);
    this._send({ type: 'ROOM_STATE', roomState: this.roomState });
  },

  onRoomDisconnected() {
    this.roomState.connected = false;
    this.roomState.screenSharing = false;
    this.roomState.inCall = false;
    this._recentBuffer = [];
    this._send({ type: 'ROOM_DISCONNECTED' });
    this.sessionToken = null;
    this.closePiPWindow();
    this.hideSharerHoverChat();
  },

  onChatMessage(msg, isSelf) {
    const entry = {
      id: msg.id || Utils.generateId(),
      sender: isSelf ? 'self' : 'peer',
      author: isSelf ? this.roomState.selfName : this.roomState.peerName,
      text: msg.text || '',
      ts: msg.ts || Date.now()
    };
    this._recentBuffer.push(entry);
    if (this._recentBuffer.length > 40) this._recentBuffer.shift();

    // 1. Sync to Tauri 2 Windows Floating Chat Companion (always synced even if hidden!)
    this._send({ type: 'CHAT_MSG', message: entry });

    // 2. Sync to Browser Document PiP window if open
    this._appendToPiP(entry);

    // 3. If user is currently sharing screen and receives an incoming message, show low-opacity hover toast
    if (!isSelf && this.roomState.screenSharing) {
      this.showSharerHoverToast(entry);
    }
  },

  sendAnnotation(annotMsg) {
    this._send({ type: 'ANNOT_EVENT', payload: annotMsg });
  },

  _updateStatusUI() {
    const statusEl = document.getElementById('win-companion-status');
    const restoreBtn = document.getElementById('btn-restore-companion');
    if (statusEl) {
      if (this.connected) {
        statusEl.textContent = this.enabled ? 'Connected · Floating window active' : 'Connected · Window hidden (sync active)';
        statusEl.className = 'companion-status-pill online';
      } else {
        statusEl.textContent = this.enabled ? 'Waiting for Windows Companion app...' : 'Disabled';
        statusEl.className = 'companion-status-pill';
      }
    }
    if (restoreBtn) {
      restoreBtn.classList.toggle('hidden', !this.connected || this.enabled);
    }
  },

  // =========================================================================
  // In-App Low-Opacity Hover Chat (Sharer Side)
  // =========================================================================

  showSharerHoverToast(entry) {
    const box = document.getElementById('sharer-hover-chat');
    const list = document.getElementById('sharer-hover-list');
    if (!box || !list) return;

    box.classList.remove('hidden', 'translucent');
    const item = document.createElement('div');
    item.className = 'sharer-hover-bubble';
    item.innerHTML = `<strong>${Utils.escapeHtml(entry.author)}</strong><span>${Utils.escapeHtml(entry.text)}</span>`;
    list.appendChild(item);
    while (list.children.length > 3) list.removeChild(list.firstChild);

    clearTimeout(this._hoverFadeTimer);
    this._hoverFadeTimer = setTimeout(() => {
      box.classList.add('translucent');
    }, 3500);
  },

  hideSharerHoverChat() {
    const box = document.getElementById('sharer-hover-chat');
    const list = document.getElementById('sharer-hover-list');
    if (box) box.classList.add('hidden');
    if (list) list.innerHTML = '';
    clearTimeout(this._hoverFadeTimer);
  },

  // =========================================================================
  // Browser Document Picture-in-Picture (PiP) Floating Chat Fallback (Chrome/Edge)
  // =========================================================================

  isPiPSupported() {
    return Boolean(window.documentPictureInPicture && typeof window.documentPictureInPicture.requestWindow === 'function');
  },

  async openPiPChatWindow() {
    if (!this.isPiPSupported()) {
      if (window.App) {
        App.showAlert(
          'Your browser does not support Document Picture-in-Picture. Use the lightweight Windows Floating Chat Companion app for system-wide always-on-top frosted glass chat!',
          'Floating Chat'
        );
      }
      return;
    }

    if (this._pipWindow && !this._pipWindow.closed) {
      this._pipWindow.focus();
      return;
    }

    try {
      const pipWin = await window.documentPictureInPicture.requestWindow({
        width: 320,
        height: 360
      });
      this._pipWindow = pipWin;

      pipWin.document.title = `Webchat · ${this.roomState.peerName}`;
      pipWin.document.head.innerHTML = `
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif; }
          body {
            height: 100vh; display: flex; flex-direction: column; overflow: hidden;
            background: linear-gradient(145deg, rgba(17,24,39,0.92), rgba(15,23,42,0.96));
            color: #f8fafc;
            transition: opacity 0.35s ease;
          }
          body.idle-dim { opacity: 0.52; }
          body:hover { opacity: 1 !important; }
          .hdr {
            display: flex; align-items: center; justify-content: space-between;
            padding: 10px 12px; border-bottom: 1px solid rgba(255,255,255,0.1);
            background: rgba(255,255,255,0.04); font-size: 13px; font-weight: 600;
          }
          .dot { width: 8px; height: 8px; border-radius: 50%; background: #10b981; display: inline-block; margin-right: 7px; }
          .log {
            flex: 1; overflow-y: auto; padding: 10px; display: flex; flex-direction: column; gap: 7px;
          }
          .msg {
            max-width: 86%; padding: 8px 11px; border-radius: 14px; font-size: 13px; line-height: 1.38; word-break: break-word;
          }
          .msg.peer {
            align-self: flex-start; background: rgba(255,255,255,0.12); color: #f8fafc; border-bottom-left-radius: 4px;
          }
          .msg.self {
            align-self: flex-end; background: linear-gradient(135deg, #3b82f6, #6366f1); color: #fff; border-bottom-right-radius: 4px;
          }
          .bar {
            display: flex; gap: 6px; padding: 8px 10px; border-top: 1px solid rgba(255,255,255,0.1);
            background: rgba(0,0,0,0.22);
          }
          input {
            flex: 1; background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.15);
            border-radius: 10px; padding: 7px 10px; color: #fff; font-size: 13px; outline: none;
          }
          input::placeholder { color: rgba(255,255,255,0.48); }
          button {
            background: linear-gradient(135deg, #3b82f6, #4f46e5); color: #fff; border: none;
            border-radius: 10px; padding: 0 12px; font-weight: 600; font-size: 12px; cursor: pointer;
          }
        </style>
      `;

      pipWin.document.body.innerHTML = `
        <div class="hdr"><span><span class="dot"></span><span id="pip-peer">${Utils.escapeHtml(this.roomState.peerName)}</span></span><span style="font-size:11px;opacity:.65;">Live Sync</span></div>
        <div class="log" id="pip-log"></div>
        <form class="bar" id="pip-form">
          <input id="pip-input" type="text" placeholder="Reply..." autocomplete="off">
          <button type="submit">Send</button>
        </form>
      `;

      const form = pipWin.document.getElementById('pip-form');
      const input = pipWin.document.getElementById('pip-input');
      form.onsubmit = (e) => {
        e.preventDefault();
        const txt = input.value.trim();
        if (!txt) return;
        if (window.App && App.sendChatMessage) App.sendChatMessage(txt);
        input.value = '';
      };

      // Populate recent messages
      this._recentBuffer.slice(-15).forEach((m) => this._appendToPiP(m));

      pipWin.addEventListener('pagehide', () => {
        this._pipWindow = null;
      });
    } catch (e) {
      console.warn('PiP window failed:', e);
    }
  },

  _syncPiPHeader() {
    if (!this._pipWindow || this._pipWindow.closed) return;
    const el = this._pipWindow.document.getElementById('pip-peer');
    if (el) el.textContent = this.roomState.peerName;
  },

  _appendToPiP(entry) {
    if (!this._pipWindow || this._pipWindow.closed) return;
    const log = this._pipWindow.document.getElementById('pip-log');
    if (!log) return;
    const div = this._pipWindow.document.createElement('div');
    div.className = `msg ${entry.sender === 'self' ? 'self' : 'peer'}`;
    div.textContent = entry.text;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    this._pipWindow.document.body.classList.remove('idle-dim');
    clearTimeout(this._pipDimTimer);
    this._pipDimTimer = setTimeout(() => {
      if (this._pipWindow && !this._pipWindow.closed) {
        this._pipWindow.document.body.classList.add('idle-dim');
      }
    }, 4500);
  },

  closePiPWindow() {
    if (this._pipWindow && !this._pipWindow.closed) {
      try { this._pipWindow.close(); } catch (e) {}
    }
    this._pipWindow = null;
  }
};

window.CompanionBridge = CompanionBridge;
