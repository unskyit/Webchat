// app.js - Controller, Event Routing, High-Speed File Receiver & UI Lifecycle

const APP_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbwsBuyfATYfSCgs3dP8CzVtTl1JCrNyibhOypH5lKyB7adpK6pBMUjk69WKruStFLbpwQ/exec';

let connection = null;
let html5QrCode = null;
let deferredPrompt = null;
let activeReplyMsg = null;
let qrFlashInterval = null;

const animHTML = `
  <div class="link-animation">
    <div class="orb"></div>
    <div class="beam-container"><div class="beam"></div></div>
    <div class="orb"></div>
  </div>
`;

const KeepAlive = {
  audio: null,
  init() {
    if (!this.audio) {
      this.audio = document.createElement('audio');
      this.audio.src =
        'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
      this.audio.loop = true;
    }
    this.audio.play().then(() => this.audio.pause()).catch(() => {});
  },
  start() {
    if (this.audio) this.audio.play().catch(() => {});
  },
  stop() {
    if (this.audio) this.audio.pause();
  }
};

function createQRChunks(base64) {
  const TOTAL_CHUNKS = Math.max(1, Math.min(20, App.settings.qrChunks || 15));
  const chunkSize = Math.ceil(base64.length / TOTAL_CHUNKS);
  const chunks = [];
  for (let i = 0; i < base64.length; i += chunkSize) {
    chunks.push(base64.substring(i, i + chunkSize));
  }
  if (TOTAL_CHUNKS === 1) return [`WCT:1/1:${base64}`];
  return chunks.map((c, i) => `WCT:${i + 1}/${chunks.length}:${c}`);
}

function extractCode(text) {
  if (text.includes('#join=')) return text.split('#join=')[1].trim();
  return text.trim();
}

const Synthesizer = {
  ctx: null,
  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  },
  playPop() {
    if (!App.settings.sound) return;
    this.init();
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(760, t);
    osc.frequency.exponentialRampToValueAtTime(380, t + 0.07);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.13, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.008, t + 0.075);
    osc.start(t);
    osc.stop(t + 0.09);
  },
  playSwoosh() {
    if (!App.settings.sound) return;
    this.init();
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(620, t);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.12, t + 0.02);
    gain.gain.linearRampToValueAtTime(0, t + 0.08);
    osc.frequency.setValueAtTime(840, t + 0.09);
    gain.gain.setValueAtTime(0, t + 0.09);
    gain.gain.linearRampToValueAtTime(0.12, t + 0.11);
    gain.gain.exponentialRampToValueAtTime(0.008, t + 0.28);
    osc.start(t);
    osc.stop(t + 0.32);
  }
};

const App = {
  container: document.getElementById('app-container'),
  settings: {
    darkMode: false,
    useCloud: true,
    qrChunks: 15,
    ghostTyping: false,
    sound: true,
    autoDownload: true
  },
  sessionTimer: null,
  sessionStartTime: 0,
  metricsInterval: null,
  cloudPollInterval: null,
  lastMetrics: { rxBytes: 0, txBytes: 0 },
  activeIncomingFile: null,
  activeBatches: {},
  fileUiCache: {},
  chatHistory: [],
  isScrolledUp: false,
  unreadCount: 0,
  initialJoinPin: null,
  receiptObserver: null,

  saveSettings() {
    try {
      localStorage.setItem('wchat_settings', JSON.stringify(this.settings));
    } catch (e) {}
  },

  loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem('wchat_settings') || '{}');
      this.settings = { ...this.settings, ...saved };
    } catch (e) {}

    const setChecked = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.checked = Boolean(val);
    };

    setChecked('toggle-theme', this.settings.darkMode);
    setChecked('toggle-sound', this.settings.sound);
    setChecked('toggle-ghost', this.settings.ghostTyping);
    setChecked('toggle-mode', this.settings.useCloud);
    setChecked('toggle-autodownload', this.settings.autoDownload);

    const qrSlider = document.getElementById('qr-slider');
    const qrVal = document.getElementById('qr-slider-val');
    if (qrSlider) qrSlider.value = String(this.settings.qrChunks);
    if (qrVal) qrVal.textContent = String(this.settings.qrChunks);

    this.applyTheme();

    const modeDesc = document.getElementById('mode-desc');
    if (modeDesc) modeDesc.textContent = this.settings.useCloud ? 'Cloud OTP' : 'Manual / QR';
  },

  applyTheme() {
    document.body.className = this.settings.darkMode ? 'dark-mode' : 'light-mode';
    const meta = document.getElementById('meta-theme-color');
    if (meta) meta.setAttribute('content', this.settings.darkMode ? '#09090b' : '#f8fafc');
  },

  init() {
    this.loadSettings();

    // Check if opened via a shared #join=PIN link
    if (window.location.hash && window.location.hash.startsWith('#join=')) {
      const pin = decodeURIComponent(window.location.hash.slice(6)).trim().toLowerCase();
      if (pin) {
        this.initialJoinPin = pin;
        this.settings.useCloud = true;
        const modeToggle = document.getElementById('toggle-mode');
        if (modeToggle) modeToggle.checked = true;
        const modeDesc = document.getElementById('mode-desc');
        if (modeDesc) modeDesc.textContent = 'Cloud OTP';
      }
    }

    window.addEventListener('beforeunload', (e) => {
      if (connection) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    window.addEventListener('popstate', (e) => {
      if (connection) {
        history.pushState({ view: 'CONNECTED' }, '', '#CONNECTED');
        App.showAlert("Please end the chat using the 'End Chat' button to safely disconnect.", 'Action Blocked');
        return;
      }
      if (e.state && e.state.view) App.renderState(e.state.view, false);
      else App.renderState('IDLE', false);
    });

    // Settings overlay controls
    const settingsOverlay = document.getElementById('settings-overlay');
    const closeSettings = () => settingsOverlay.classList.add('hidden');
    document.getElementById('btn-close-settings').onclick = closeSettings;
    document.getElementById('btn-close-settings-x').onclick = closeSettings;
    settingsOverlay.addEventListener('click', (e) => {
      if (e.target === settingsOverlay) closeSettings();
    });

    document.getElementById('toggle-theme').onchange = (e) => {
      App.settings.darkMode = e.target.checked;
      App.saveSettings();
      App.applyTheme();
    };
    document.getElementById('toggle-sound').onchange = (e) => {
      App.settings.sound = e.target.checked;
      App.saveSettings();
    };
    document.getElementById('toggle-ghost').onchange = (e) => {
      App.settings.ghostTyping = e.target.checked;
      App.saveSettings();
    };
    document.getElementById('toggle-autodownload').onchange = (e) => {
      App.settings.autoDownload = e.target.checked;
      App.saveSettings();
    };
    document.getElementById('toggle-mode').onchange = (e) => {
      App.settings.useCloud = e.target.checked;
      App.saveSettings();
      document.getElementById('mode-desc').textContent = App.settings.useCloud ? 'Cloud OTP' : 'Manual / QR';
      App.renderState('IDLE', true);
    };

    const qrSlider = document.getElementById('qr-slider');
    if (qrSlider) {
      qrSlider.oninput = (e) => {
        App.settings.qrChunks = parseInt(e.target.value, 10) || 15;
        document.getElementById('qr-slider-val').textContent = String(App.settings.qrChunks);
        App.saveSettings();
      };
    }

    const btnResetUsage = document.getElementById('btn-reset-usage');
    if (btnResetUsage) {
      btnResetUsage.onclick = () => {
        localStorage.setItem('wchat_data', JSON.stringify({ up: 0, down: 0 }));
        App._renderDataCounter({ up: 0, down: 0 });
        App.showToast('Data usage counter reset');
      };
    }

    const btnExportChat = document.getElementById('btn-export-chat');
    if (btnExportChat) {
      btnExportChat.onclick = () => App.exportChatTranscript();
    }

    // Lightbox controls
    const lightbox = document.getElementById('lightbox-overlay');
    const closeLightbox = () => lightbox.classList.add('hidden');
    document.getElementById('lightbox-close').onclick = closeLightbox;
    lightbox.addEventListener('click', (e) => {
      if (e.target === lightbox) closeLightbox();
    });

    // Global Escape key handler
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeSettings();
        closeLightbox();
        document.getElementById('context-menu').classList.add('hidden');
        const dm = document.getElementById('dice-menu');
        if (dm) dm.classList.remove('active');
      }
    });

    // Single global click handler for closing popups (prevents listener leak)
    document.addEventListener('click', (e) => {
      const ctxMenu = document.getElementById('context-menu');
      if (ctxMenu && !ctxMenu.classList.contains('hidden') && !ctxMenu.contains(e.target)) {
        ctxMenu.classList.add('hidden');
      }
      const diceMenu = document.getElementById('dice-menu');
      const diceBtn = document.getElementById('btn-dice');
      if (
        diceMenu &&
        diceMenu.classList.contains('active') &&
        !diceMenu.contains(e.target) &&
        diceBtn &&
        !diceBtn.contains(e.target)
      ) {
        diceMenu.classList.remove('active');
      }
    });

    // PWA install prompt
    const btnInstall = document.getElementById('btn-install-pwa');
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      btnInstall.classList.remove('hidden');
    });
    btnInstall.addEventListener('click', async () => {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        await deferredPrompt.userChoice;
        deferredPrompt = null;
        btnInstall.classList.add('hidden');
      }
    });

    let savedUsage = { up: 0, down: 0 };
    try {
      savedUsage = JSON.parse(localStorage.getItem('wchat_data') || '{"up":0,"down":0}');
    } catch (e) {}
    this._renderDataCounter(savedUsage);

    document.addEventListener(
      'pointerdown',
      () => {
        KeepAlive.init();
        Synthesizer.init();
      },
      { once: true }
    );

    App.renderState('IDLE', true);
  },

  _renderDataCounter(usage) {
    const el = document.getElementById('data-counter');
    if (el) {
      el.textContent = `${Utils.formatBytes(usage.up)} ↑ · ${Utils.formatBytes(usage.down)} ↓`;
    }
  },

  showToast(message, duration = 2200) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const toast = Utils.createElement('div', message, 'toast');
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.2s ease';
      setTimeout(() => toast.remove(), 220);
    }, duration);
  },

  openLightbox(url, filename = `Webchat-Media-${Date.now()}.png`) {
    const overlay = document.getElementById('lightbox-overlay');
    const img = document.getElementById('lightbox-img');
    const dlBtn = document.getElementById('lightbox-download');
    if (!overlay || !img) return;
    img.src = url;
    dlBtn.onclick = () => {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    };
    overlay.classList.remove('hidden');
  },

  setReconnectingBanner(visible) {
    const el = document.getElementById('reconnect-banner');
    if (el) el.classList.toggle('hidden', !visible);
  },

  setScreenCastButtonState(active) {
    const btn = document.getElementById('btn-screen-cast');
    if (btn) btn.classList.toggle('active-green', active);
  },

  showAlert(text, title = 'Notice') {
    const titleEl = document.getElementById('custom-alert-title');
    const textEl = document.getElementById('custom-alert-text');
    const overlay = document.getElementById('custom-alert-overlay');
    if (overlay && titleEl && textEl) {
      titleEl.textContent = title;
      textEl.textContent = text;
      overlay.classList.remove('hidden');
      document.getElementById('custom-alert-btn').onclick = () => overlay.classList.add('hidden');
    }
  },

  showConfirm(title, text, onConfirm, onCancel) {
    const titleEl = document.getElementById('custom-confirm-title');
    const textEl = document.getElementById('custom-confirm-text');
    const overlay = document.getElementById('custom-confirm-overlay');
    if (overlay && titleEl && textEl) {
      titleEl.textContent = title;
      textEl.textContent = text;
      overlay.classList.remove('hidden');

      document.getElementById('custom-confirm-cancel').onclick = () => {
        overlay.classList.add('hidden');
        if (onCancel) onCancel();
      };
      document.getElementById('custom-confirm-ok').onclick = () => {
        overlay.classList.add('hidden');
        if (onConfirm) onConfirm();
      };
    }
  },

  stopCloudPolling() {
    if (App.cloudPollInterval) {
      clearInterval(App.cloudPollInterval);
      App.cloudPollInterval = null;
    }
  },

  async stopScannerSafely() {
    if (html5QrCode) {
      try {
        await html5QrCode.stop();
      } catch (e) {}
      try {
        html5QrCode.clear();
      } catch (e) {}
      html5QrCode = null;
    }
    const rc = document.getElementById('reader-container');
    if (rc) {
      rc.style.display = 'none';
      rc.innerHTML = '';
    }
  },

  renderState(state, pushHistory = true) {
    if (pushHistory) history.pushState({ view: state }, '', `#${state}`);
    App.container.innerHTML = '';
    App.stopScannerSafely();
    App.stopCloudPolling();
    clearInterval(qrFlashInterval);

    document.getElementById('setting-row-mode').style.display = state === 'CONNECTED' ? 'none' : 'flex';
    document.getElementById('setting-row-battery').style.display = 'none';
    document.getElementById('peer-warn-banner').classList.add('hidden');
    document.getElementById('reconnect-banner').classList.add('hidden');

    const connPill = document.getElementById('header-conn-pill');
    const exportBtn = document.getElementById('btn-export-chat');
    const headerActions = document.getElementById('header-actions');

    if (state === 'IDLE') {
      if (typeof DrawController !== 'undefined') DrawController.clear(false);
      KeepAlive.stop();
      if (connPill) connPill.classList.add('hidden');
      if (exportBtn) exportBtn.classList.add('hidden');
      App.activeIncomingFile = null;
      App.activeBatches = {};
      App.fileUiCache = {};
      App.chatHistory = [];
      App.lastMetrics = { rxBytes: 0, txBytes: 0 };

      headerActions.innerHTML = `
        <button id="btn-settings-head" class="icon-btn" type="button" title="Settings">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
        </button>`;
      document.getElementById('btn-settings-head').onclick = () =>
        document.getElementById('settings-overlay').classList.remove('hidden');
      App.buildIdleView();
    } else if (state === 'CONNECTED') {
      KeepAlive.start();
      if (connPill) {
        connPill.classList.remove('hidden');
        const txt = document.getElementById('header-conn-text');
        if (txt) txt.textContent = 'P2P';
      }
      if (exportBtn) exportBtn.classList.remove('hidden');

      headerActions.innerHTML = `<button id="btn-end-head" class="btn-danger btn-sm-inline" type="button">End Chat</button>`;

      document.getElementById('btn-end-head').onclick = () => {
        if (!connection) return;
        connection.sendPayload(JSON.stringify({ v: Protocol.VERSION, type: Protocol.TYPES.WARN_DISCONNECT }));
        App.showConfirm(
          'Disconnect?',
          'Are you sure you want to end this P2P session?',
          () => {
            clearInterval(App.sessionTimer);
            clearInterval(App.metricsInterval);
            document.getElementById('metrics-hud').style.display = 'none';
            if (connection) {
              connection.destroy();
              connection = null;
            }
            App.renderState('IDLE');
          },
          () => {
            if (connection) {
              connection.sendPayload(JSON.stringify({ v: Protocol.VERSION, type: Protocol.TYPES.CANCEL_DISCONNECT }));
            }
          }
        );
      };

      App.buildChatView();
    }
  },

  updateStatusText(txt) {
    const el = document.getElementById('loading-status');
    if (el) el.textContent = txt;
  },

  buildIdleView() {
    const view = Utils.createElement('div', '', 'view idle-view');
    const card = Utils.createElement('div', '', 'card');

    const modeLabel = App.settings.useCloud ? 'Cloud OTP Mode' : 'Offline QR Mode';
    card.innerHTML = `
      <div class="mode-chip-bar">${modeLabel}</div>
      <h2 class="card-title">Start a Session</h2>
      <p class="card-sub">${
        App.settings.useCloud
          ? 'Enter or generate a shared PIN to connect directly peer-to-peer.'
          : 'Connect completely offline using animated QR streams.'
      }</p>
    `;

    if (App.settings.useCloud) {
      const pinWrap = Utils.createElement('div', '', 'pin-field-wrap');
      const inputOTP = Utils.createElement('input', '', 'otp-input');
      inputOTP.placeholder = 'e.g. secret45';
      inputOTP.autocomplete = 'off';
      inputOTP.spellcheck = false;
      if (App.initialJoinPin) {
        inputOTP.value = App.initialJoinPin;
        App.initialJoinPin = null;
      }

      const btnGen = Utils.createElement('button', '', 'pin-gen-btn');
      btnGen.type = 'button';
      btnGen.title = 'Generate random PIN';
      btnGen.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"></rect><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor"></circle><circle cx="15.5" cy="15.5" r="1.2" fill="currentColor"></circle><circle cx="12" cy="12" r="1.2" fill="currentColor"></circle></svg>`;
      btnGen.onclick = () => {
        inputOTP.value = Utils.generatePin();
        inputOTP.focus();
      };

      pinWrap.appendChild(inputOTP);
      pinWrap.appendChild(btnGen);

      const btnHost = Utils.createElement('button', 'Create Room', 'btn-primary');
      btnHost.type = 'button';
      btnHost.onclick = () => {
        const pin = (inputOTP.value.trim() || Utils.generatePin()).toLowerCase();
        App.hostCloudRoom(pin);
      };

      const btnJoin = Utils.createElement('button', 'Join Room', 'secondary');
      btnJoin.type = 'button';
      btnJoin.style.marginBottom = '0';
      btnJoin.onclick = () => {
        const pin = inputOTP.value.trim().toLowerCase();
        if (!pin) {
          App.showToast('Enter a room PIN first');
          inputOTP.focus();
          return;
        }
        App.joinCloudRoom(pin);
      };

      inputOTP.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          btnJoin.click();
        }
      });

      card.appendChild(pinWrap);
      card.appendChild(btnHost);
      card.appendChild(btnJoin);
    } else {
      const btnHost = Utils.createElement('button', 'Create Offline Room', 'btn-primary');
      btnHost.type = 'button';
      btnHost.onclick = () => App.hostManualRoom();

      const btnJoin = Utils.createElement('button', 'Join Offline Room', 'secondary');
      btnJoin.type = 'button';
      btnJoin.style.marginBottom = '0';
      btnJoin.onclick = () =>
        App.renderScannerUI('offer', (decoded) => {
          const sig = Protocol.validateSignal(Utils.decodeBase64Url(decoded), 'offer');
          if (sig) App.handleManualJoin(sig);
          else {
            App.showAlert('Invalid or expired Offer Code.', 'Scan Failed');
            App.renderState('IDLE');
          }
        });

      card.appendChild(btnHost);
      card.appendChild(btnJoin);
    }

    view.appendChild(card);
    App.container.appendChild(view);
  },

  renderScannerUI(expectedType, onSuccess) {
    const view = Utils.createElement('div', '', 'view idle-view');
    const card = Utils.createElement('div', '', 'card');

    card.innerHTML = `
      <div style="display:flex; flex-direction:column; align-items:center; margin-bottom:12px; gap: 8px;">
        <h2 class="card-title" style="margin:0;">Scan QR Stream</h2>
        <button id="btn-switch-cam" class="pill-btn hidden" type="button">🔄 Switch Lens</button>
      </div>
      <p class="card-sub" style="margin-bottom: 14px;">Point your camera steadily at the peer's QR code.</p>
    `;

    const instruction = Utils.createElement('div', 'Awaiting camera...', 'scan-instruction');
    const readerWrapper = Utils.createElement('div');
    readerWrapper.id = 'reader-container';
    readerWrapper.style.display = 'none';
    card.appendChild(instruction);
    card.appendChild(readerWrapper);

    let scannedParts = [];
    let expectedParts = 0;
    let finished = false;

    const handleScan = async (text) => {
      if (finished) return;
      if (text.startsWith('WCT:')) {
        const parts = text.split(':');
        if (parts.length >= 3) {
          const info = parts[1].split('/');
          const index = parseInt(info[0], 10) - 1;
          expectedParts = parseInt(info[1], 10);
          if (index >= 0 && expectedParts > 0 && !scannedParts[index]) {
            scannedParts[index] = parts.slice(2).join(':');
            const scannedCount = scannedParts.filter(Boolean).length;
            if (scannedCount === expectedParts) {
              finished = true;
              await App.stopScannerSafely();
              instruction.textContent = 'Connecting...';
              onSuccess(scannedParts.join(''));
            } else {
              instruction.textContent = `Captured ${scannedCount} / ${expectedParts} — keep steady`;
            }
          }
        }
      } else {
        finished = true;
        await App.stopScannerSafely();
        onSuccess(extractCode(text));
      }
    };

    let cameras = [];
    let currentCamIndex = 0;
    const btnSwitchCam = card.querySelector('#btn-switch-cam');

    const startCam = async () => {
      await App.stopScannerSafely();
      readerWrapper.style.display = 'block';
      instruction.textContent = 'Scanning...';
      html5QrCode = new Html5Qrcode('reader-container');
      try {
        const devices = await Html5Qrcode.getCameras();
        if (devices && devices.length > 0) {
          cameras = devices;
          if (cameras.length > 1) btnSwitchCam.classList.remove('hidden');
          // Prefer back camera on first open if available
          if (currentCamIndex === 0) {
            const backIdx = cameras.findIndex((c) => /back|rear|environment/i.test(c.label));
            if (backIdx >= 0) currentCamIndex = backIdx;
          }
          const config = {
            fps: 15,
            qrbox: (vw, vh) => {
              const side = Math.floor(Math.min(vw, vh) * 0.78);
              return { width: side, height: side };
            }
          };
          await html5QrCode.start(cameras[currentCamIndex].id, config, handleScan);
        } else {
          App.showAlert('No camera was found on this device.', 'Camera Error');
        }
      } catch (e) {
        App.showAlert('Camera permission was denied or failed to load.', 'Camera Error');
      }
    };

    btnSwitchCam.onclick = () => {
      if (cameras.length > 1) {
        currentCamIndex = (currentCamIndex + 1) % cameras.length;
        startCam();
      }
    };

    const btnCam = Utils.createElement('button', 'Open Camera', 'btn-primary');
    btnCam.type = 'button';
    btnCam.onclick = () => startCam();

    const btnBack = Utils.createElement('button', 'Cancel', 'secondary');
    btnBack.type = 'button';
    btnBack.style.marginBottom = '0';
    btnBack.onclick = () => App.renderState('IDLE');

    card.appendChild(btnCam);
    card.appendChild(btnBack);
    view.appendChild(card);
    App.container.innerHTML = '';
    App.container.appendChild(view);
  },

  renderQRCarousel(container, base64Payload) {
    const chunks = createQRChunks(base64Payload);
    let currentIndex = 0;
    let isPaused = false;

    const qrWrap = Utils.createElement('div', '', 'qr-wrapper');
    const qrBox = Utils.createElement('div', '', 'qr-box');
    const qrDiv = Utils.createElement('div');
    qrDiv.id = 'qrcode';
    qrBox.appendChild(qrDiv);
    qrWrap.appendChild(qrBox);

    const lblStatus = Utils.createElement('span', 'Streaming...', 'qr-status');
    qrWrap.appendChild(lblStatus);

    const updateQR = () => {
      if (isPaused) return;
      qrDiv.innerHTML = '';
      new QRCode(qrDiv, {
        text: chunks[currentIndex],
        width: 220,
        height: 220,
        colorDark: '#000000',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.L
      });
      lblStatus.textContent = `Chunk ${currentIndex + 1} of ${chunks.length} (Tap QR to pause)`;
      currentIndex = (currentIndex + 1) % chunks.length;
    };

    qrBox.onclick = () => {
      if (chunks.length <= 1) return;
      isPaused = !isPaused;
      lblStatus.textContent = isPaused
        ? `Paused on Chunk ${currentIndex || chunks.length} (Tap to resume)`
        : 'Streaming...';
    };

    if (chunks.length > 1) {
      updateQR();
      qrFlashInterval = setInterval(updateQR, 380);
    } else {
      setTimeout(() => {
        new QRCode(qrDiv, {
          text: chunks[0],
          width: 220,
          height: 220,
          colorDark: '#000000',
          colorLight: '#ffffff',
          correctLevel: QRCode.CorrectLevel.L
        });
        lblStatus.textContent = 'Single QR ready';
      }, 60);
    }

    container.appendChild(qrWrap);
  },

  async hostCloudRoom(pin) {
    const safePin = Utils.escapeHtml(pin);
    const card = Utils.createElement('div', '', 'card');
    card.innerHTML = `
      <div class="mode-chip-bar">Waiting for Peer</div>
      <h2 class="card-title">Room Created</h2>
      <div class="pin-display-box"><span class="pin-display-code">${safePin}</span></div>
      ${animHTML}
      <p id="loading-status" class="card-sub" style="margin-bottom: 16px;">Publishing room...</p>
      <div class="btn-row-2" style="margin-bottom: 10px;">
        <button id="btn-copy-pin" class="secondary" type="button">Copy PIN</button>
        <button id="btn-copy-link" class="secondary" type="button">Copy Link</button>
      </div>
      <button id="btn-cancel-wait" class="btn-danger" type="button" style="margin-bottom: 0;">Cancel</button>
    `;

    App.container.innerHTML = '<div class="view idle-view"></div>';
    App.container.firstChild.appendChild(card);

    document.getElementById('btn-copy-pin').onclick = () => {
      navigator.clipboard?.writeText(pin).then(() => App.showToast('PIN copied'));
    };
    document.getElementById('btn-copy-link').onclick = () => {
      const shareUrl = `${window.location.origin}${window.location.pathname}#join=${encodeURIComponent(pin)}`;
      navigator.clipboard?.writeText(shareUrl).then(() => App.showToast('Invite link copied'));
    };
    document.getElementById('btn-cancel-wait').onclick = () => {
      App.stopCloudPolling();
      if (connection) {
        connection.destroy();
        connection = null;
      }
      App.renderState('IDLE');
    };

    connection = new P2PConnection(App);
    try {
      const offerStr = await connection.generateOffer();
      await fetch(APP_SCRIPT_URL, {
        method: 'POST',
        body: JSON.stringify({ room: pin, type: 'offer', payload: offerStr })
      });
      App.updateStatusText('Waiting for friend to join...');

      let polling = true;
      App.stopCloudPolling();
      App.cloudPollInterval = setInterval(async () => {
        if (!polling || !connection) return;
        try {
          const res = await fetch(`${APP_SCRIPT_URL}?room=${encodeURIComponent(pin)}&type=get_answer`);
          const data = await res.json();
          if (data.payload && polling && connection) {
            polling = false;
            App.stopCloudPolling();
            App.updateStatusText('Securing P2P tunnel...');
            const answerSignal = Protocol.validateSignal(data.payload, 'answer');
            if (answerSignal) await connection.acceptAnswer(answerSignal);
          }
        } catch (e) {}
      }, 1500);
    } catch (e) {
      App.stopCloudPolling();
      if (connection) {
        connection.destroy();
        connection = null;
      }
      App.showAlert('Network failed. Ensure you are connected to the internet.', 'Network Error');
      App.renderState('IDLE');
    }
  },

  async joinCloudRoom(pin) {
    const safePin = Utils.escapeHtml(pin);
    const card = Utils.createElement('div', '', 'card');
    card.innerHTML = `
      <div class="mode-chip-bar">Joining Room</div>
      <h2 class="card-title">Connecting...</h2>
      <div class="pin-display-box"><span class="pin-display-code">${safePin}</span></div>
      ${animHTML}
      <p id="loading-status" class="card-sub" style="margin-bottom: 16px;">Finding room...</p>
      <button id="btn-cancel-join" class="btn-danger" type="button" style="margin-bottom: 0;">Cancel</button>
    `;

    App.container.innerHTML = '<div class="view idle-view"></div>';
    App.container.firstChild.appendChild(card);

    document.getElementById('btn-cancel-join').onclick = () => {
      if (connection) {
        connection.destroy();
        connection = null;
      }
      App.renderState('IDLE');
    };

    connection = new P2PConnection(App);
    try {
      const res = await fetch(`${APP_SCRIPT_URL}?room=${encodeURIComponent(pin)}&type=get_offer`);
      const data = await res.json();
      if (!data.payload) throw new Error('Room not found. Double-check the PIN.');

      const offerSignal = Protocol.validateSignal(data.payload, 'offer');
      if (!offerSignal) throw new Error('Room offer has expired or is invalid.');

      App.updateStatusText('Securing P2P tunnel...');
      const answerStr = await connection.acceptOfferAndGenerateAnswer(offerSignal);
      await fetch(APP_SCRIPT_URL, {
        method: 'POST',
        body: JSON.stringify({ room: pin, type: 'answer', payload: answerStr })
      });
    } catch (e) {
      if (connection) {
        connection.destroy();
        connection = null;
      }
      App.showAlert(e.message || 'Unable to join room.', 'Join Failed');
      App.renderState('IDLE');
    }
  },

  async hostManualRoom() {
    const card = Utils.createElement('div', '', 'card');
    card.innerHTML = `<h2 class="card-title">Generating Keys...</h2>${animHTML}`;
    App.container.innerHTML = '<div class="view idle-view"></div>';
    App.container.firstChild.appendChild(card);

    setTimeout(async () => {
      connection = new P2PConnection(App);
      const offerStr = await connection.generateOffer();
      const base64 = Utils.encodeBase64Url(offerStr);
      card.innerHTML =
        '<h2 class="card-title">Offline Room</h2><p class="card-sub" style="margin-bottom: 8px;">Have your peer scan this QR stream</p>';
      App.renderQRCarousel(card, base64);
      setTimeout(() => {
        const btnScan = Utils.createElement('button', 'Scan Answer Code', 'btn-primary');
        btnScan.type = 'button';
        btnScan.onclick = () =>
          App.renderScannerUI('answer', (decoded) => {
            const ans = Protocol.validateSignal(Utils.decodeBase64Url(decoded), 'answer');
            if (ans && connection) connection.acceptAnswer(ans);
            else {
              App.showAlert('Invalid or expired answer code.', 'Error');
              App.renderState('IDLE');
            }
          });
        const btnCancel = Utils.createElement('button', 'Cancel', 'secondary');
        btnCancel.type = 'button';
        btnCancel.style.marginBottom = '0';
        btnCancel.onclick = () => {
          if (connection) {
            connection.destroy();
            connection = null;
          }
          App.renderState('IDLE');
        };
        card.appendChild(btnScan);
        card.appendChild(btnCancel);
      }, 150);
    }, 80);
  },

  async handleManualJoin(offerSignal) {
    if (!offerSignal) return;
    const card = Utils.createElement('div', '', 'card');
    card.innerHTML = `<h2 class="card-title">Securing...</h2>${animHTML}`;
    App.container.innerHTML = '<div class="view idle-view"></div>';
    App.container.firstChild.appendChild(card);

    setTimeout(async () => {
      connection = new P2PConnection(App);
      const ansStr = await connection.acceptOfferAndGenerateAnswer(offerSignal);
      const base64 = Utils.encodeBase64Url(ansStr);
      card.innerHTML =
        '<h2 class="card-title">Send Answer</h2><p class="card-sub" style="margin-bottom: 8px;">Show this QR stream to the host</p>';
      App.renderQRCarousel(card, base64);
      const btnCancel = Utils.createElement('button', 'Cancel', 'secondary');
      btnCancel.type = 'button';
      btnCancel.style.marginBottom = '0';
      btnCancel.onclick = () => {
        if (connection) {
          connection.destroy();
          connection = null;
        }
        App.renderState('IDLE');
      };
      card.appendChild(btnCancel);
    }, 80);
  },

  _queueSelectedFiles(fileList) {
    if (!fileList || !fileList.length || !connection) return;
    const files = Array.from(fileList);
    const batchId = 'b-' + Utils.generateId();
    App.activeBatches[batchId] = { count: files.length, current: 0, ui: null };

    const emptyHint = document.getElementById('chat-empty-hint');
    if (emptyHint) emptyHint.remove();

    if (files.length > 1) {
      const log = document.getElementById('chat-log');
      const wrap = Utils.createElement('div', '', 'msg-wrap self');
      wrap.id = 'batch-' + batchId;
      wrap.innerHTML = `
        <div class="msg-bubble batch-folder">
          <div class="batch-header"><span>📁 Sending ${files.length} Files</span><span>▼</span></div>
          <div class="batch-list open" id="blist-${batchId}"></div>
        </div>`;
      wrap.querySelector('.batch-header').onclick = (ev) =>
        ev.currentTarget.nextElementSibling.classList.toggle('open');
      log.appendChild(wrap);
      log.scrollTop = log.scrollHeight;
      App.activeBatches[batchId].ui = document.getElementById(`blist-${batchId}`);
    }
    connection.enqueueFiles(files, batchId);
  },

  buildChatView() {
    const tpl = document.getElementById('tpl-chat').content.cloneNode(true);
    App.container.appendChild(tpl);

    const log = document.getElementById('chat-log');
    const emptyHint = Utils.createElement('div', '', 'chat-empty-hint');
    emptyHint.id = 'chat-empty-hint';
    emptyHint.innerHTML =
      '<strong>Encrypted P2P Session Ready</strong>Messages, drawings, and high-speed files go directly between devices.';
    log.appendChild(emptyHint);

    // Drag & Drop File Sharing
    const chatView = App.container.querySelector('.chat-view');
    const dropOverlay = document.getElementById('drop-overlay');
    let dragDepth = 0;

    chatView.addEventListener('dragenter', (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) {
        e.preventDefault();
        dragDepth++;
        dropOverlay.classList.remove('hidden');
      }
    });
    chatView.addEventListener('dragover', (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) {
        e.preventDefault();
      }
    });
    chatView.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dropOverlay.classList.add('hidden');
    });
    chatView.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      dropOverlay.classList.add('hidden');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        App._queueSelectedFiles(e.dataTransfer.files);
      }
    });

    // Tools Menu
    const diceBtn = document.getElementById('btn-dice');
    const diceMenu = document.getElementById('dice-menu');
    diceBtn.onclick = (e) => {
      e.stopPropagation();
      diceMenu.classList.toggle('active');
    };

    document.getElementById('btn-set-dir').onclick = async () => {
      diceMenu.classList.remove('active');
      const ok = await FileSystem.requestDirectory();
      if (ok) {
        document.getElementById('btn-set-dir').classList.add('active-green');
        App.showToast('Save folder connected');
      }
    };

    document.getElementById('btn-screen-cast').onclick = () => {
      diceMenu.classList.remove('active');
      if (connection) connection.toggleScreenCasting();
    };

    const btnFullscreen = document.getElementById('btn-fullscreen-cast');
    if (btnFullscreen) {
      btnFullscreen.onclick = () => {
        const cont = document.getElementById('media-container');
        if (!document.fullscreenElement) {
          if (cont.requestFullscreen) cont.requestFullscreen();
          else if (cont.webkitRequestFullscreen) cont.webkitRequestFullscreen();
        } else {
          if (document.exitFullscreen) document.exitFullscreen();
          else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
        }
      };
    }

    document.getElementById('btn-chat-settings').onclick = () => {
      diceMenu.classList.remove('active');
      document.getElementById('settings-overlay').classList.remove('hidden');
      if (connection) {
        document.getElementById('setting-row-battery').style.display = 'flex';
        document.getElementById('battery-text').textContent = 'Fetching...';
        connection.sendPayload(JSON.stringify({ v: Protocol.VERSION, type: Protocol.TYPES.BATTERY_REQ }));
      }
    };

    const fileInput = document.getElementById('file-input');
    document.getElementById('btn-file').onclick = () => {
      diceMenu.classList.remove('active');
      fileInput.click();
    };
    fileInput.onchange = (e) => {
      if (e.target.files.length) App._queueSelectedFiles(e.target.files);
      fileInput.value = '';
    };

    // Drawing Controller
    DrawController.init('chat-canvas', (cmdStr) => {
      if (connection) connection.sendPayload(cmdStr);
    });
    const drawToolbar = document.getElementById('draw-toolbar');
    const drawCollapseBtn = document.getElementById('btn-draw-collapse');

    const toggleDraw = (mode) => {
      diceMenu.classList.remove('active');
      const btnCanvas = document.getElementById('btn-draw-canvas');
      const btnChat = document.getElementById('btn-draw-chat');

      if (DrawController.isActive && DrawController.currentMode === mode) {
        DrawController.toggle(false);
        drawToolbar.classList.add('hidden');
        drawToolbar.classList.remove('collapsed');
        btnCanvas.classList.remove('active-green');
        btnChat.classList.remove('active-green');
      } else {
        DrawController.toggle(true, mode);
        drawToolbar.classList.remove('hidden');
        if (mode === 'canvas') {
          btnCanvas.classList.add('active-green');
          btnChat.classList.remove('active-green');
        } else {
          btnChat.classList.add('active-green');
          btnCanvas.classList.remove('active-green');
        }
      }
    };

    document.getElementById('btn-draw-canvas').onclick = () => toggleDraw('canvas');
    document.getElementById('btn-draw-chat').onclick = () => toggleDraw('chat');
    drawCollapseBtn.onclick = () => drawToolbar.classList.toggle('collapsed');
    document.getElementById('btn-draw-undo').onclick = () => DrawController.undo(true);
    document.getElementById('btn-draw-wipe').onclick = () => DrawController.clearCanvasOnly(true);
    document.getElementById('btn-draw-download').onclick = () => DrawController.download();
    document.getElementById('btn-draw-share').onclick = () => DrawController.share();
    document.getElementById('btn-draw-send').onclick = () => DrawController.sendAsMessage(false);
    document.getElementById('btn-draw-close').onclick = () => DrawController.clear(true);

    // Scroll management
    const scrollDownBtn = document.getElementById('scroll-down-btn');
    const scrollBadge = document.getElementById('scroll-badge');

    log.addEventListener('scroll', () => {
      const maxScroll = log.scrollHeight - log.clientHeight;
      App.isScrolledUp = maxScroll - log.scrollTop > 55;
      if (!App.isScrolledUp) {
        App.unreadCount = 0;
        scrollBadge.classList.add('hidden');
        scrollDownBtn.classList.add('hidden');
      } else {
        scrollDownBtn.classList.remove('hidden');
      }
    });

    scrollDownBtn.onclick = () => {
      log.scrollTop = log.scrollHeight;
      App.unreadCount = 0;
      scrollBadge.classList.add('hidden');
    };

    // Chat Input + Clipboard Paste for Files/Images
    const input = document.getElementById('chat-input');
    let ghostTimeout;

    input.addEventListener('input', function () {
      this.style.height = '44px';
      this.style.height = Math.min(this.scrollHeight, 110) + 'px';
      if (App.settings.ghostTyping && connection) {
        connection.sendPayload(Protocol.createGhostTyping(this.value, true));
        clearTimeout(ghostTimeout);
        ghostTimeout = setTimeout(() => {
          if (connection) connection.sendPayload(Protocol.createGhostTyping('', false));
        }, 2000);
      }
    });

    input.addEventListener('paste', (e) => {
      const items = e.clipboardData && e.clipboardData.files;
      if (items && items.length > 0) {
        e.preventDefault();
        App._queueSelectedFiles(items);
        App.showToast(`Sending ${items.length} pasted file${items.length > 1 ? 's' : ''}`);
      }
    });

    document.getElementById('close-reply').onclick = () => {
      activeReplyMsg = null;
      document.getElementById('reply-preview').classList.add('hidden');
    };

    const sendBtn = document.getElementById('btn-send');
    const sendMsg = () => {
      const txt = input.value.trim();
      if (!txt || !connection) return;
      const msgStr = Protocol.createChatMessage(txt, activeReplyMsg);
      connection.sendPayload(msgStr);
      if (App.settings.ghostTyping) connection.sendPayload(Protocol.createGhostTyping('', false));
      App.renderMessage(JSON.parse(msgStr), true);
      Synthesizer.playPop();
      input.value = '';
      input.style.height = '44px';
      activeReplyMsg = null;
      document.getElementById('reply-preview').classList.add('hidden');
    };

    sendBtn.addEventListener('pointerdown', (e) => e.preventDefault());
    sendBtn.onclick = (e) => {
      e.preventDefault();
      sendMsg();
    };

    const isMobile =
      /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) ||
      window.innerWidth <= 768;
    input.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        if (isMobile) return;
        e.preventDefault();
        sendMsg();
      }
    };

    // Message context menu
    const ctxMenu = document.getElementById('context-menu');
    document.getElementById('ctx-copy').onclick = () => {
      if (ctxMenu.dataset.text && navigator.clipboard) {
        navigator.clipboard.writeText(ctxMenu.dataset.text).then(() => App.showToast('Message copied'));
      }
      ctxMenu.classList.add('hidden');
    };
    document.getElementById('ctx-reply').onclick = () => {
      activeReplyMsg = { id: ctxMenu.dataset.id, text: ctxMenu.dataset.text };
      document.getElementById('reply-preview-text').textContent = activeReplyMsg.text;
      document.getElementById('reply-preview').classList.remove('hidden');
      ctxMenu.classList.add('hidden');
      input.focus();
    };

    App.receiptObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((ent) => {
          if (ent.isIntersecting && ent.target.dataset.status === 'deliv') {
            ent.target.dataset.status = 'seen';
            if (connection) connection.sendPayload(Protocol.createReceipt(ent.target.id, 2));
          }
        });
      },
      { root: log, threshold: 0.5 }
    );
  },

  exportChatTranscript() {
    if (!App.chatHistory.length) {
      App.showToast('No messages to export yet');
      return;
    }
    const lines = App.chatHistory.map((m) => {
      const time = new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return `[${time}] ${m.sender}: ${m.text}`;
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Webchat-Transcript-${new Date().toISOString().slice(0, 10)}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    App.showToast('Transcript downloaded');
  },

  onStateChange(status, msg) {
    if (status === 'CONNECTED') {
      Synthesizer.init();
      App.renderState('CONNECTED', true);
      App.startHUD();
    } else if (status === 'ERR_PEER_DISCONNECTED' || status === 'CLOSED') {
      clearInterval(App.sessionTimer);
      clearInterval(App.metricsInterval);
      document.getElementById('metrics-hud').style.display = 'none';
      connection = null;
      App.showAlert(msg || 'Session ended.', 'Disconnected');
      App.renderState('IDLE', true);
    }
  },

  startHUD() {
    document.getElementById('metrics-hud').style.display = 'block';
    App.sessionStartTime = Date.now();
    App.lastMetrics = { rxBytes: 0, txBytes: 0 };

    clearInterval(App.sessionTimer);
    App.sessionTimer = setInterval(() => {
      const secs = Math.floor((Date.now() - App.sessionStartTime) / 1000);
      const timerEl = document.getElementById('session-timer');
      if (timerEl) {
        timerEl.textContent = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
      }
    }, 1000);

    clearInterval(App.metricsInterval);
    App.metricsInterval = setInterval(() => {
      if (!connection) return;
      const current = connection.getMetrics();
      const diffRx = Math.max(0, current.rxBytes - App.lastMetrics.rxBytes);
      const diffTx = Math.max(0, current.txBytes - App.lastMetrics.txBytes);
      const totalRate = diffRx + diffTx;
      const speedLabel = Utils.formatSpeed(totalRate);

      const speedEl = document.getElementById('transfer-speed');
      if (speedEl) speedEl.textContent = speedLabel;

      const connText = document.getElementById('header-conn-text');
      if (connText) {
        connText.textContent = totalRate > 32768 ? speedLabel : 'P2P';
      }

      App.lastMetrics = { ...current };
      let usage = { up: 0, down: 0 };
      try {
        usage = JSON.parse(localStorage.getItem('wchat_data') || '{"up":0,"down":0}');
      } catch (e) {}
      usage.up += diffTx;
      usage.down += diffRx;
      try {
        localStorage.setItem('wchat_data', JSON.stringify(usage));
      } catch (e) {}
      App._renderDataCounter(usage);
    }, 1000);
  },

  onMessageRouter(msg) {
    if (msg.type === Protocol.TYPES.CHAT) {
      App.renderMessage(msg, false);
      if (connection) connection.sendPayload(Protocol.createReceipt(msg.id, 1));
      Synthesizer.playSwoosh();
    } else if (msg.type === Protocol.TYPES.GHOST) {
      const cont = document.getElementById('ghost-typing-container');
      const txt = document.getElementById('ghost-text-preview');
      if (!cont || !txt) return;
      if (msg.active && msg.text) {
        cont.classList.remove('hidden');
        txt.textContent = msg.text;
        if (!App.isScrolledUp) {
          const log = document.getElementById('chat-log');
          if (log) log.scrollTop = log.scrollHeight;
        }
      } else {
        cont.classList.add('hidden');
        txt.textContent = '';
      }
    } else if (
      [
        Protocol.TYPES.DRAW_START,
        Protocol.TYPES.DRAW_PT,
        Protocol.TYPES.DRAW_UNDO,
        Protocol.TYPES.DRAW_CLEAR
      ].includes(msg.type)
    ) {
      DrawController.handleNetworkCommand(msg);
    } else if (msg.type === Protocol.TYPES.DRAW_FINISH) {
      DrawController.sendAsMessage(true);
    } else if (msg.type === Protocol.TYPES.FILE_START) {
      App.onIncomingFileStart(msg);
    } else if (msg.type === Protocol.TYPES.FILE_END) {
      App.onIncomingFileEnd(msg.id, false);
    } else if (msg.type === Protocol.TYPES.FILE_CANCEL) {
      App.onIncomingFileEnd(msg.id, true);
    } else if (msg.type === Protocol.TYPES.FILE_ACK) {
      if (connection) connection.onFileAck(msg.id);
    } else if (msg.type === Protocol.TYPES.RECEIPT) {
      App.updateReceipt(msg.id, msg.status);
    } else if (msg.type && msg.type.startsWith('screen_')) {
      if (connection) connection.handleScreenSignal(msg);
    } else if (msg.type === Protocol.TYPES.BATTERY_REQ) {
      if (navigator.getBattery) {
        navigator
          .getBattery()
          .then((b) => {
            if (connection) {
              connection.sendPayload(
                JSON.stringify({
                  v: Protocol.VERSION,
                  type: Protocol.TYPES.BATTERY_RES,
                  level: Math.round(b.level * 100),
                  charging: Boolean(b.charging)
                })
              );
            }
          })
          .catch(() => {
            if (connection) {
              connection.sendPayload(
                JSON.stringify({ v: Protocol.VERSION, type: Protocol.TYPES.BATTERY_RES, level: 'ERR' })
              );
            }
          });
      } else if (connection) {
        connection.sendPayload(
          JSON.stringify({ v: Protocol.VERSION, type: Protocol.TYPES.BATTERY_RES, level: 'UNSUPPORTED' })
        );
      }
    } else if (msg.type === Protocol.TYPES.BATTERY_RES) {
      const batEl = document.getElementById('battery-text');
      if (!batEl) return;
      if (msg.level === 'UNSUPPORTED' || msg.level === 'ERR') {
        batEl.textContent = 'Not supported by peer device';
      } else {
        const chargeTag = msg.charging ? ' ⚡' : '';
        batEl.textContent = `${msg.level}%${chargeTag} · ${new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit'
        })}`;
      }
    } else if (msg.type === Protocol.TYPES.WARN_DISCONNECT) {
      document.getElementById('peer-warn-banner').classList.remove('hidden');
    } else if (msg.type === Protocol.TYPES.CANCEL_DISCONNECT) {
      document.getElementById('peer-warn-banner').classList.add('hidden');
    }
  },

  renderMessage(msg, isSelf) {
    const log = document.getElementById('chat-log');
    if (!log) return;

    const emptyHint = document.getElementById('chat-empty-hint');
    if (emptyHint) emptyHint.remove();

    App.chatHistory.push({
      sender: isSelf ? 'You' : 'Peer',
      text: msg.text,
      ts: msg.ts || Date.now()
    });

    const wrap = Utils.createElement('div', '', `msg-wrap ${isSelf ? 'self' : 'peer'}`);
    wrap.id = msg.id;

    const txtTrimmed = msg.text.trim();
    const isSingleEmoji =
      Array.from(txtTrimmed).length === 1 &&
      /^[\p{Emoji_Presentation}\p{Extended_Pictographic}]+$/u.test(txtTrimmed);

    let html = `<div class="msg-bubble ${isSingleEmoji ? 'single-emoji' : ''}">`;
    if (msg.reply && !isSingleEmoji) {
      html += `<div class="msg-quote">${Utils.escapeHtml(msg.reply.text)}</div>`;
    }
    html += `${Utils.linkifySafe(msg.text)}</div>`;
    html += `<div class="msg-meta">${new Date(msg.ts || Date.now()).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit'
    })}${
      isSelf
        ? `<span class="msg-ticks" id="tick-${Utils.escapeHtml(msg.id)}"><svg viewBox="0 0 24 24" fill="none" stroke-width="2"><polyline points="20 6 9 17 4 12"></polyline></svg></span>`
        : ''
    }</div>`;

    wrap.innerHTML = html;

    const bubble = wrap.querySelector('.msg-bubble');
    if (!isSingleEmoji) {
      let startX = 0;
      let currentX = 0;
      let isSwiping = false;

      bubble.addEventListener(
        'touchstart',
        (e) => {
          startX = e.touches[0].clientX;
          currentX = startX;
          isSwiping = true;
          bubble.classList.add('swiping');
        },
        { passive: true }
      );

      bubble.addEventListener(
        'touchmove',
        (e) => {
          if (!isSwiping) return;
          currentX = e.touches[0].clientX;
          const diff = currentX - startX;
          if (diff > 0 && diff < 80) bubble.style.transform = `translateX(${diff}px)`;
        },
        { passive: true }
      );

      bubble.addEventListener('touchend', () => {
        if (!isSwiping) return;
        isSwiping = false;
        const diff = currentX - startX;
        bubble.classList.remove('swiping');
        bubble.style.transform = '';
        if (diff > 50) {
          activeReplyMsg = { id: msg.id, text: msg.text };
          document.getElementById('reply-preview-text').textContent = activeReplyMsg.text;
          document.getElementById('reply-preview').classList.remove('hidden');
          document.getElementById('chat-input').focus();
        }
      });

      bubble.addEventListener('click', (e) => {
        if (e.target.tagName === 'A') return;
        e.stopPropagation();
        const ctxMenu = document.getElementById('context-menu');
        ctxMenu.dataset.id = msg.id;
        ctxMenu.dataset.text = msg.text;

        const rect = bubble.getBoundingClientRect();
        const y = rect.bottom + 6;
        let x = rect.left;
        if (isSelf) x = rect.right - 134;

        ctxMenu.style.top = `${Math.min(y, window.innerHeight - 90)}px`;
        ctxMenu.style.left = `${Math.max(10, Math.min(x, window.innerWidth - 144))}px`;
        ctxMenu.classList.remove('hidden');
      });
    }

    log.appendChild(wrap);

    if (App.isScrolledUp && !isSelf) {
      App.unreadCount++;
      const scrollBadge = document.getElementById('scroll-badge');
      scrollBadge.textContent = String(App.unreadCount);
      scrollBadge.classList.remove('hidden');
    } else {
      log.scrollTop = log.scrollHeight;
    }

    if (!isSelf && App.receiptObserver) {
      wrap.dataset.status = 'deliv';
      App.receiptObserver.observe(wrap);
    }
  },

  renderDrawingMessage(dataUrl, isSelf) {
    const log = document.getElementById('chat-log');
    if (!log) return;
    const emptyHint = document.getElementById('chat-empty-hint');
    if (emptyHint) emptyHint.remove();

    const wrap = Utils.createElement('div', '', `msg-wrap ${isSelf ? 'self' : 'peer'}`);
    const bubble = Utils.createElement('div', '', 'msg-bubble');
    bubble.style.cssText = 'padding: 4px; background: transparent; border: none; box-shadow: none;';
    const img = document.createElement('img');
    img.src = dataUrl;
    img.className = 'media-preview canvas-snapshot';
    img.alt = 'Shared drawing';
    img.onclick = () => App.openLightbox(dataUrl, `Webchat-Drawing-${Date.now()}.png`);
    bubble.appendChild(img);

    const meta = Utils.createElement('div', 'Drawing', 'msg-meta');
    wrap.appendChild(bubble);
    wrap.appendChild(meta);
    log.appendChild(wrap);
    if (!App.isScrolledUp || isSelf) log.scrollTop = log.scrollHeight;
  },

  updateReceipt(id, status) {
    const tick = document.getElementById(`tick-${id}`);
    if (!tick) return;
    if (status === 1 || status === 2) {
      tick.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke-width="2"><path d="M18 6l-9 11-4-5"/><path d="M22 6l-9 11"/></svg>';
    }
    if (status === 2) tick.classList.add('seen');
  },

  // SYNCHRONOUS initialization eliminates dropped chunks while Save Folder stream opens
  onIncomingFileStart(msg) {
    const emptyHint = document.getElementById('chat-empty-hint');
    if (emptyHint) emptyHint.remove();

    if (msg.bId && msg.bTot > 1 && !App.activeBatches[msg.bId]) {
      App.activeBatches[msg.bId] = { count: msg.bTot, current: 0, ui: null };
      const log = document.getElementById('chat-log');
      const wrap = Utils.createElement('div', '', 'msg-wrap peer');
      wrap.id = 'batch-' + msg.bId;
      wrap.innerHTML = `
        <div class="msg-bubble batch-folder">
          <div class="batch-header"><span>📁 Receiving ${msg.bTot} Files</span><span>▼</span></div>
          <div class="batch-list open" id="blist-${Utils.escapeHtml(msg.bId)}"></div>
        </div>`;
      wrap.querySelector('.batch-header').onclick = (ev) =>
        ev.currentTarget.nextElementSibling.classList.toggle('open');
      log.appendChild(wrap);
      if (!App.isScrolledUp) log.scrollTop = log.scrollHeight;
      App.activeBatches[msg.bId].ui = document.getElementById(`blist-${msg.bId}`);
    }

    const incoming = {
      id: msg.id,
      name: msg.name || 'file',
      size: msg.size || 0,
      mime: msg.mime || 'application/octet-stream',
      chunks: [],
      diskPending: [],
      diskPendingBytes: 0,
      stream: null,
      fileHandle: null,
      received: 0,
      bId: msg.bId,
      startTime: performance.now(),
      lastUiUpdate: 0,
      writeQueue: Promise.resolve()
    };

    // Prepare direct-to-disk stream asynchronously WITHOUT dropping arriving chunks
    if (FileSystem.sessionFolder) {
      incoming.writeQueue = FileSystem.createWritable(incoming.name)
        .then((res) => {
          if (res) {
            incoming.stream = res.stream || res;
            incoming.fileHandle = res.fileHandle || null;
          }
        })
        .catch((err) => {
          console.warn('Disk stream init failed, using RAM fallback:', err);
          incoming.stream = null;
        });
    }

    App.activeIncomingFile = incoming;
    App.onFileTransferStart(msg.id, incoming.name, incoming.size, false, msg.bId);
  },

  _flushDiskBuffer(f) {
    if (!f.diskPending.length) return;
    const batch = f.diskPending;
    f.diskPending = [];
    f.diskPendingBytes = 0;

    f.writeQueue = f.writeQueue.then(async () => {
      if (f.stream) {
        try {
          await f.stream.write(new Blob(batch));
        } catch (err) {
          console.warn('Disk write failed, reverting to RAM:', err);
          f.stream = null;
          for (let i = 0; i < batch.length; i++) f.chunks.push(batch[i]);
        }
      } else {
        for (let i = 0; i < batch.length; i++) f.chunks.push(batch[i]);
      }
    });
  },

  onBinaryChunkReceived(buffer) {
    const f = App.activeIncomingFile;
    if (!f) return;

    const view = new Uint8Array(buffer);
    f.received += view.byteLength;

    if (FileSystem.sessionFolder) {
      f.diskPending.push(view);
      f.diskPendingBytes += view.byteLength;
      // Batch writes in 1 MB blocks for fast disk streaming
      if (f.diskPendingBytes >= 1024 * 1024) {
        App._flushDiskBuffer(f);
      }
    } else {
      f.chunks.push(view);
    }

    const now = performance.now();
    if (now - f.lastUiUpdate >= 65 || f.received >= f.size) {
      f.lastUiUpdate = now;
      const elapsedSec = Math.max((now - f.startTime) / 1000, 0.05);
      const speed = f.received / elapsedSec;
      const eta = speed > 0 ? Math.max(0, (f.size - f.received) / speed) : 0;
      const pct = f.size > 0 ? Math.min(100, (f.received / f.size) * 100) : 100;
      App.onFileTransferProgress(f.id, pct, speed, eta);
    }
  },

  async onIncomingFileEnd(id, aborted = false) {
    const f = App.activeIncomingFile;

    if (!f || f.id !== id) {
      if (connection) {
        connection.sendPayload(JSON.stringify({ v: Protocol.VERSION, type: Protocol.TYPES.FILE_ACK, id }));
      }
      return;
    }

    App.activeIncomingFile = null;
    let url = null;

    try {
      if (FileSystem.sessionFolder) {
        App._flushDiskBuffer(f);
        await f.writeQueue.catch((e) => console.warn(e));
        if (f.stream) {
          if (aborted) {
            try {
              await f.stream.abort();
            } catch (e) {}
          } else {
            try {
              await f.stream.close();
            } catch (e) {}
            if (
              f.fileHandle &&
              (f.mime.startsWith('image/') || f.mime.startsWith('video/') || f.mime.startsWith('audio/'))
            ) {
              try {
                const file = await f.fileHandle.getFile();
                url = URL.createObjectURL(file);
              } catch (e) {}
            }
          }
        } else if (!aborted && f.chunks.length > 0) {
          // Fallback if disk stream failed mid-transfer
          const blob = new Blob(f.chunks, { type: f.mime });
          url = URL.createObjectURL(blob);
          if (App.settings.autoDownload) App._triggerDownload(url, f.name);
        }
      } else if (!aborted) {
        const blob = new Blob(f.chunks, { type: f.mime });
        f.chunks = [];
        url = URL.createObjectURL(blob);
        if (App.settings.autoDownload) {
          App._triggerDownload(url, f.name);
        }
      }
    } catch (err) {
      console.error('Error finalizing file:', err);
    } finally {
      App.onFileTransferComplete(id, url, !aborted, f.mime, f.name);
      if (connection) {
        connection.sendPayload(JSON.stringify({ v: Protocol.VERSION, type: Protocol.TYPES.FILE_ACK, id }));
      }
    }
  },

  _triggerDownload(url, filename) {
    const a = document.createElement('a');
    a.style.display = 'none';
    a.href = url;
    a.download = filename || 'download';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => document.body.removeChild(a), 120);
  },

  _insertMediaPreview(box, url, mimeType, filename = 'media') {
    if (!mimeType) return;
    if (mimeType.startsWith('image/')) {
      const img = document.createElement('img');
      img.src = url;
      img.className = 'media-preview';
      img.alt = filename;
      img.onclick = () => App.openLightbox(url, filename);
      box.insertBefore(img, box.firstChild);
    } else if (mimeType.startsWith('video/')) {
      const vid = document.createElement('video');
      vid.src = url;
      vid.className = 'media-preview';
      vid.controls = true;
      vid.muted = true;
      vid.playsInline = true;
      box.insertBefore(vid, box.firstChild);
    } else if (mimeType.startsWith('audio/')) {
      const aud = document.createElement('audio');
      aud.src = url;
      aud.className = 'media-preview-audio';
      aud.controls = true;
      box.insertBefore(aud, box.firstChild);
    }
  },

  onFileTransferStart(id, name, size, isUpload, batchId = null, fileObj = null) {
    const log = document.getElementById('chat-log');
    if (!log) return;

    const safeName = Utils.escapeHtml(name);
    const safeId = Utils.escapeHtml(id);
    const boxHTML = `
      <div class="file-row">
        <strong class="file-name" title="${safeName}">${safeName}</strong>
        ${
          isUpload
            ? `<button class="btn-cancel" data-cancel-id="${safeId}" type="button" title="Cancel">✕</button>`
            : ''
        }
      </div>
      <div class="file-sub-row">
        <span class="mono">${Utils.formatBytes(size)}</span>
        <span id="text-${safeId}" class="mono">${isUpload ? 'Sending' : 'Receiving'}...</span>
      </div>
      <div class="file-progress-bg"><div id="prog-${safeId}" class="file-progress-fill"></div></div>
    `;

    const el = Utils.createElement('div', '', 'msg-bubble file-bubble');
    el.id = 'ui-f-' + id;
    el.innerHTML = boxHTML;

    const cancelBtn = el.querySelector('.btn-cancel');
    if (cancelBtn) {
      cancelBtn.onclick = () => {
        if (connection) connection.cancelActiveTransfer(id);
      };
    }

    if (isUpload && fileObj) {
      const url = URL.createObjectURL(fileObj);
      App._insertMediaPreview(el, url, fileObj.type, name);
    }

    const target = batchId && App.activeBatches[batchId]?.ui ? App.activeBatches[batchId].ui : log;
    if (target === log) {
      const wrap = Utils.createElement('div', '', `msg-wrap ${isUpload ? 'self' : 'peer'}`);
      wrap.appendChild(el);
      target.appendChild(wrap);
    } else {
      el.style.width = '100%';
      target.appendChild(el);
    }

    App.fileUiCache[id] = {
      box: el,
      bar: el.querySelector(`#prog-${CSS.escape(id)}`),
      txt: el.querySelector(`#text-${CSS.escape(id)}`)
    };

    if (!App.isScrolledUp) log.scrollTop = log.scrollHeight;
  },

  onFileTransferProgress(id, percent, speedBytesPerSec = 0, etaSeconds = 0) {
    const ui = App.fileUiCache[id];
    const bar = ui ? ui.bar : document.getElementById(`prog-${id}`);
    const txt = ui ? ui.txt : document.getElementById(`text-${id}`);

    const clamped = Math.max(0, Math.min(100, percent));
    if (bar) bar.style.width = `${clamped.toFixed(1)}%`;
    if (txt) {
      const speedPart = speedBytesPerSec > 0 ? ` · ${Utils.formatSpeed(speedBytesPerSec)}` : '';
      const etaPart = etaSeconds > 1 ? ` · ${Utils.formatEta(etaSeconds)}` : '';
      txt.textContent = `${Math.floor(clamped)}%${speedPart}${etaPart}`;
    }
  },

  onFileTransferComplete(id, url, success, mimeType = '', filename = '') {
    const ui = App.fileUiCache[id];
    const box = ui ? ui.box : document.getElementById(`ui-f-${id}`);
    if (!box) return;
    const txt = ui ? ui.txt : document.getElementById(`text-${id}`);
    const bar = ui ? ui.bar : document.getElementById(`prog-${id}`);
    delete App.fileUiCache[id];

    const cancelBtn = box.querySelector('.btn-cancel');
    if (cancelBtn) cancelBtn.remove();

    if (!success) {
      if (bar) bar.classList.add('cancelled');
      if (txt) txt.textContent = 'Cancelled';
      return;
    }

    if (bar) {
      bar.style.width = '100%';
      bar.classList.add('done');
    }
    if (txt) {
      txt.innerHTML =
        (FileSystem.sessionFolder && url === null ? 'Saved' : 'Complete') +
        ' <span style="color:var(--success);">✔</span>';
    }

    const nameEl = box.querySelector('.file-name');
    const resolvedName = filename || (nameEl && nameEl.title) || 'download';

    if (url && !box.querySelector('.media-preview') && !box.querySelector('.media-preview-audio')) {
      App._insertMediaPreview(box, url, mimeType, resolvedName);
    }

    if (url) {
      const topRow = box.querySelector('.file-row');
      if (topRow && !topRow.querySelector('.btn-manual-save')) {
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'btn-manual-save';
        saveBtn.textContent = '⬇ Save';
        saveBtn.onclick = (e) => {
          e.stopPropagation();
          App._triggerDownload(url, resolvedName);
        };
        topRow.appendChild(saveBtn);
      }
    }
  },

  onScreenCastReceived(stream) {
    const cont = document.getElementById('media-container');
    if (!cont) return;
    cont.classList.remove('hidden');
    let video = document.getElementById('remote-screen');
    if (!video) {
      video = document.createElement('video');
      video.id = 'remote-screen';
      video.autoplay = true;
      video.playsInline = true;
      video.muted = true;
      cont.appendChild(video);
    }
    video.srcObject = stream;
  }
};

window.App = App;
window.onload = () => App.init();
