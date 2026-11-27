// companion-bridge.js - Sleek Theme-Synced Picture-in-Picture Floating Chat (Zero-Install, Native Feel)

const CompanionBridge = {
  _pipWindow: null,
  _recentBuffer: [],
  _pipDimTimer: null,
  roomConnected: false,

  isPiPSupported() {
    return Boolean(
      window.documentPictureInPicture &&
      typeof window.documentPictureInPicture.requestWindow === 'function'
    );
  },

  init() {
    this._updateStatusUI();
  },

  onRoomConnected() {
    this.roomConnected = true;
    this._recentBuffer = [];
    this._updateStatusUI();
    this._syncPiPInputState();
  },

  onRoomDisconnected() {
    this.roomConnected = false;
    this._recentBuffer = [];
    this.closePiPWindow();
    this._updateStatusUI();
  },

  onThemeChanged(isDark) {
    if (!this._pipWindow || this._pipWindow.closed) return;
    const doc = this._pipWindow.document;
    doc.documentElement.classList.toggle('dark', Boolean(isDark));
    doc.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
  },

  onChatMessage(msg, isSelf) {
    const entry = {
      id: msg.id || Utils.generateId(),
      sender: isSelf ? 'self' : 'peer',
      text: msg.text || '',
      ts: msg.ts || Date.now()
    };
    this._recentBuffer.push(entry);
    if (this._recentBuffer.length > 50) this._recentBuffer.shift();
    this._appendToPiP(entry);
  },

  _formatTime(ts) {
    try {
      return new Date(ts || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return '';
    }
  },

  _syncPiPInputState() {
    if (!this._pipWindow || this._pipWindow.closed) return;
    const input = this._pipWindow.document.getElementById('pip-input');
    const btn = this._pipWindow.document.getElementById('pip-send');
    if (input) input.disabled = !this.roomConnected;
    if (btn) btn.disabled = !this.roomConnected;
  },

  _updateStatusUI() {
    const btnFloat = document.getElementById('btn-sharer-pip');
    if (btnFloat) {
      const open = Boolean(this._pipWindow && !this._pipWindow.closed);
      btnFloat.classList.toggle('active', open);
      btnFloat.textContent = open ? 'Hide Float' : 'Float Chat';
    }
    const settingsBtn = document.getElementById('btn-toggle-pip-settings');
    if (settingsBtn) {
      const open = Boolean(this._pipWindow && !this._pipWindow.closed);
      settingsBtn.textContent = open ? 'Hide Floating Chat' : 'Open Floating Chat';
    }
  },

  async togglePiPChatWindow() {
    if (this._pipWindow && !this._pipWindow.closed) {
      // Hiding/closing the floating window NEVER disconnects the room, screen share, or voice call
      this.closePiPWindow();
      return;
    }
    await this.openPiPChatWindow();
  },

  async openPiPChatWindow() {
    if (!this.isPiPSupported()) {
      if (window.App) {
        App.showAlert(
          'Floating Chat (Picture-in-Picture) requires Chrome or Edge on desktop.',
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
      const isDark = Boolean(window.App && App.settings && App.settings.darkMode);
      const pipWin = await window.documentPictureInPicture.requestWindow({
        width: 300,
        height: 340
      });
      this._pipWindow = pipWin;

      const doc = pipWin.document;
      doc.title = 'Webchat';
      doc.documentElement.classList.toggle('dark', isDark);
      doc.documentElement.style.colorScheme = isDark ? 'dark' : 'light';

      doc.head.innerHTML = `
        <style>
          :root {
            --bg: #f8fafc;
            --surface: #ffffff;
            --surface-2: #f1f5f9;
            --border: rgba(148, 163, 184, 0.28);
            --text: #0f172a;
            --sub: #64748b;
            --peer-bg: #ffffff;
            --peer-border: rgba(148, 163, 184, 0.25);
            --self-bg: linear-gradient(135deg, #2563eb 0%, #4f46e5 100%);
            --self-text: #ffffff;
            --scroll-thumb: rgba(100, 116, 139, 0.26);
            --scroll-thumb-hover: rgba(100, 116, 139, 0.45);
          }

          :root.dark {
            --bg: #0b0c10;
            --surface: #14161d;
            --surface-2: #1b1e28;
            --border: rgba(255, 255, 255, 0.09);
            --text: #f4f4f5;
            --sub: #9ca3af;
            --peer-bg: #1a1d27;
            --peer-border: rgba(255, 255, 255, 0.08);
            --self-bg: linear-gradient(135deg, #2563eb 0%, #4338ca 100%);
            --self-text: #ffffff;
            --scroll-thumb: rgba(148, 163, 184, 0.22);
            --scroll-thumb-hover: rgba(148, 163, 184, 0.42);
          }

          * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
            font-family: "Plus Jakarta Sans", "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif;
            -webkit-font-smoothing: antialiased;
          }

          html, body {
            width: 100%;
            height: 100vh;
            overflow: hidden;
            background: var(--bg);
            color: var(--text);
            display: flex;
            flex-direction: column;
            transition: background 0.2s ease, color 0.2s ease, opacity 0.35s ease;
          }

          body.idle-dim {
            opacity: 0.72;
          }

          body:hover,
          body:focus-within {
            opacity: 1 !important;
          }

          /* Sleek invisible-track custom scrollbar (no ugly white default bar) */
          .log {
            flex: 1;
            overflow-y: auto;
            overflow-x: hidden;
            padding: 10px 10px 8px;
            display: flex;
            flex-direction: column;
            gap: 6px;
            scrollbar-width: thin;
            scrollbar-color: var(--scroll-thumb) transparent;
          }

          .log::-webkit-scrollbar {
            width: 4px;
            background: transparent;
          }

          .log::-webkit-scrollbar-track {
            background: transparent;
          }

          .log::-webkit-scrollbar-thumb {
            background: var(--scroll-thumb);
            border-radius: 999px;
          }

          .log::-webkit-scrollbar-thumb:hover {
            background: var(--scroll-thumb-hover);
          }

          .empty-note {
            margin: auto;
            font-size: 12px;
            color: var(--sub);
            text-align: center;
            padding: 8px 14px;
            border-radius: 12px;
            background: var(--surface-2);
          }

          .row {
            display: flex;
            flex-direction: column;
            max-width: 85%;
            animation: pop 0.16s ease-out;
          }

          .row.peer {
            align-self: flex-start;
          }

          .row.self {
            align-self: flex-end;
          }

          .bubble {
            padding: 7px 11px;
            border-radius: 15px;
            font-size: 13px;
            line-height: 1.36;
            word-break: break-word;
          }

          .row.peer .bubble {
            background: var(--peer-bg);
            border: 1px solid var(--peer-border);
            color: var(--text);
            border-bottom-left-radius: 4px;
            box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05);
          }

          .row.self .bubble {
            background: var(--self-bg);
            color: var(--self-text);
            border-bottom-right-radius: 4px;
          }

          .time {
            font-size: 9.5px;
            color: var(--sub);
            margin-top: 2px;
            padding: 0 4px;
          }

          .row.self .time {
            text-align: right;
          }

          @keyframes pop {
            from { opacity: 0; transform: translateY(4px); }
            to { opacity: 1; transform: translateY(0); }
          }

          .bar {
            display: flex;
            align-items: center;
            gap: 6px;
            padding: 8px 9px;
            background: var(--surface);
            border-top: 1px solid var(--border);
            flex-shrink: 0;
          }

          #pip-input {
            flex: 1;
            min-width: 0;
            background: var(--surface-2);
            border: 1px solid var(--border);
            border-radius: 12px;
            padding: 7px 11px;
            color: var(--text);
            font-size: 13px;
            outline: none;
            transition: border-color 0.15s ease;
          }

          #pip-input:focus {
            border-color: #3b82f6;
          }

          #pip-input::placeholder {
            color: var(--sub);
          }

          #pip-send {
            width: 32px;
            height: 32px;
            border-radius: 10px;
            border: none;
            background: linear-gradient(135deg, #2563eb 0%, #4f46e5 100%);
            color: #ffffff;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            flex-shrink: 0;
          }

          #pip-send:disabled {
            opacity: 0.45;
            cursor: not-allowed;
          }
        </style>
      `;

      doc.body.innerHTML = `
        <div class="log" id="pip-log">
          <div class="empty-note" id="pip-empty">Live chat synced · Ready</div>
        </div>
        <form class="bar" id="pip-form">
          <input id="pip-input" type="text" placeholder="Message..." autocomplete="off">
          <button id="pip-send" type="submit" title="Send" aria-label="Send">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>
          </button>
        </form>
      `;

      const form = doc.getElementById('pip-form');
      const input = doc.getElementById('pip-input');
      form.onsubmit = (e) => {
        e.preventDefault();
        const txt = input.value.trim();
        if (!txt) return;
        if (window.App && App.sendChatMessage) App.sendChatMessage(txt);
        input.value = '';
      };

      this._syncPiPInputState();
      this._recentBuffer.slice(-25).forEach((m) => this._appendToPiP(m));
      this._updateStatusUI();

      pipWin.addEventListener('pagehide', () => {
        this._pipWindow = null;
        clearTimeout(this._pipDimTimer);
        this._updateStatusUI();
      });
    } catch (e) {
      console.warn('Floating chat PiP failed:', e);
    }
  },

  _appendToPiP(entry) {
    if (!this._pipWindow || this._pipWindow.closed) return;
    const doc = this._pipWindow.document;
    const log = doc.getElementById('pip-log');
    if (!log) return;

    const empty = doc.getElementById('pip-empty');
    if (empty) empty.remove();

    const row = doc.createElement('div');
    row.className = `row ${entry.sender === 'self' ? 'self' : 'peer'}`;

    const bubble = doc.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = entry.text;

    const time = doc.createElement('div');
    time.className = 'time';
    time.textContent = this._formatTime(entry.ts);

    row.appendChild(bubble);
    row.appendChild(time);
    log.appendChild(row);
    log.scrollTop = log.scrollHeight;

    doc.body.classList.remove('idle-dim');
    clearTimeout(this._pipDimTimer);
    this._pipDimTimer = setTimeout(() => {
      if (this._pipWindow && !this._pipWindow.closed) {
        this._pipWindow.document.body.classList.add('idle-dim');
      }
    }, 4500);
  },

  closePiPWindow() {
    clearTimeout(this._pipDimTimer);
    if (this._pipWindow && !this._pipWindow.closed) {
      try { this._pipWindow.close(); } catch (e) {}
    }
    this._pipWindow = null;
    this._updateStatusUI();
  }
};

window.CompanionBridge = CompanionBridge;
