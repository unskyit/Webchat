// app.js - Controller, Event Routing, High-Speed File Receiver, Local History, Quick Connect & PWA Intake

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
  },
  _ringTimer: null,
  playRingTone(isIncoming = true) {
    if (!App.settings.sound) return;
    this.init();
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const notes = isIncoming ? [523.25, 659.25, 783.99] : [440, 480];
    notes.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.type = 'sine';
      const start = t + idx * (isIncoming ? 0.14 : 0.0);
      const dur = isIncoming ? 0.18 : 0.45;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(isIncoming ? 0.09 : 0.045, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.004, start + dur);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    });
  },
  startRingtone(isIncoming = true) {
    this.stopRingtone();
    this.playRingTone(isIncoming);
    this._ringTimer = setInterval(() => this.playRingTone(isIncoming), isIncoming ? 2100 : 2600);
  },
  stopRingtone() {
    if (this._ringTimer) {
      clearInterval(this._ringTimer);
      this._ringTimer = null;
    }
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
    autoDownload: true,
    saveHistory: true,
    winCompanion: false
  },
  // v16 Voice Call State (Audio-Only)
  callState: 'IDLE', // 'IDLE' | 'OUTGOING' | 'INCOMING' | 'ACTIVE'
  callMuted: false,
  callTimer: null,
  callStartTime: 0,
  sessionTimer: null,
  sessionStartTime: 0,
  metricsInterval: null,
  cloudPollInterval: null,
  lastMetrics: { rxBytes: 0, txBytes: 0 },
  activeIncomingFile: null,
  activeBatches: {},
  fileUiCache: {},
  outgoingFileMeta: {},
  chatHistory: [],
  isScrolledUp: false,
  unreadCount: 0,
  initialJoinPin: null,
  receiptObserver: null,

  // v15 State: Home Tabs, Local History, Peer Identity, Quick Connect & PWA Share Staging
  idleTab: 'connect',
  recentSelectMode: false,
  selectedThreadIds: new Set(),
  viewingHistoryId: null,
  currentPeerId: null,
  currentContact: null,
  currentRoomPin: null,
  activePeerTarget: null,
  isOfferer: false,
  proposedPairKey: null,
  pendingQuickTransfer: { files: [], text: '' },
  _pendingStagingUrls: [],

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
    setChecked('toggle-save-history', this.settings.saveHistory);
    setChecked('toggle-win-companion', this.settings.winCompanion);

    const qrSlider = document.getElementById('qr-slider');
    const qrVal = document.getElementById('qr-slider-val');
    if (qrSlider) qrSlider.value = String(this.settings.qrChunks);
    if (qrVal) qrVal.textContent = String(this.settings.qrChunks);

    const devInput = document.getElementById('input-device-name');
    if (devInput && typeof LocalStore !== 'undefined') {
      devInput.value = LocalStore.getDeviceIdentity().deviceName;
    }

    this.applyTheme();

    const modeDesc = document.getElementById('mode-desc');
    if (modeDesc) modeDesc.textContent = this.settings.useCloud ? 'Cloud OTP' : 'Manual / QR';
  },

  applyTheme() {
    document.body.className = this.settings.darkMode ? 'dark-mode' : 'light-mode';
    const meta = document.getElementById('meta-theme-color');
    if (meta) meta.setAttribute('content', this.settings.darkMode ? '#09090b' : '#f8fafc');
  },

  _setHeaderBrand(title, sub, showRenameBtn = false) {
    const tEl = document.getElementById('header-brand-title');
    const sEl = document.getElementById('header-brand-sub');
    const rBtn = document.getElementById('btn-rename-live-peer');
    if (tEl) tEl.textContent = title || 'Webchat';
    if (sEl) sEl.textContent = sub || 'by unskyit.com';
    if (rBtn) rBtn.classList.toggle('hidden', !showRenameBtn);
  },

  init() {
    this.loadSettings();

    // Check if opened via a shared #join=PIN link
    if (window.location.hash && window.location.hash.startsWith('#join=')) {
      const pin = decodeURIComponent(window.location.hash.slice(6)).trim().toLowerCase();
      if (pin) {
        this.initialJoinPin = pin;
        this.idleTab = 'connect';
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
      if (e.state && e.state.view === 'HISTORY' && e.state.threadId) {
        App.openHistoryView(e.state.threadId, false);
      } else if (e.state && e.state.view) {
        App.renderState(e.state.view, false);
      } else {
        App.renderState('IDLE', false);
      }
    });

    // Settings overlay controls
    const settingsOverlay = document.getElementById('settings-overlay');
    const closeSettings = () => settingsOverlay.classList.add('hidden');
    document.getElementById('btn-close-settings').onclick = closeSettings;
    document.getElementById('btn-close-settings-x').onclick = closeSettings;
    settingsOverlay.addEventListener('click', (e) => {
      if (e.target === settingsOverlay) closeSettings();
    });

    const devNameInput = document.getElementById('input-device-name');
    if (devNameInput) {
      const saveDevName = () => {
        const clean = LocalStore.setDeviceName(devNameInput.value);
        devNameInput.value = clean;
        App.showToast(`Device name set to "${clean}"`);
      };
      devNameInput.addEventListener('change', saveDevName);
    }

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
    const saveHistoryToggle = document.getElementById('toggle-save-history');
    if (saveHistoryToggle) {
      saveHistoryToggle.onchange = (e) => {
        App.settings.saveHistory = e.target.checked;
        App.saveSettings();
      };
    }
    const winCompanionToggle = document.getElementById('toggle-win-companion');
    if (winCompanionToggle) {
      winCompanionToggle.onchange = (e) => {
        App.settings.winCompanion = e.target.checked;
        App.saveSettings();
        if (window.CompanionBridge) CompanionBridge.setEnabled(App.settings.winCompanion);
      };
    }
    const btnRestoreCompanion = document.getElementById('btn-restore-companion');
    if (btnRestoreCompanion) {
      btnRestoreCompanion.onclick = () => {
        if (window.CompanionBridge) CompanionBridge.restoreFloatingWindow();
      };
    }

    // Voice Call UI Controls (WhatsApp-style, audio-only)
    const btnCallAccept = document.getElementById('btn-call-accept');
    const btnCallReject = document.getElementById('btn-call-reject');
    const btnCallCancel = document.getElementById('btn-call-cancel');
    const btnVcMute = document.getElementById('btn-vc-mute');
    const btnVcEnd = document.getElementById('btn-vc-end');
    if (btnCallAccept) btnCallAccept.onclick = () => App.acceptIncomingCall();
    if (btnCallReject) btnCallReject.onclick = () => App.rejectIncomingCall();
    if (btnCallCancel) btnCallCancel.onclick = () => App.endVoiceCall(true);
    if (btnVcMute) btnVcMute.onclick = () => App.toggleCallMute();
    if (btnVcEnd) btnVcEnd.onclick = () => App.endVoiceCall(true);
    document.getElementById('toggle-mode').onchange = (e) => {
      App.settings.useCloud = e.target.checked;
      App.saveSettings();
      document.getElementById('mode-desc').textContent = App.settings.useCloud ? 'Cloud OTP' : 'Manual / QR';
      if (!connection) App.renderState('IDLE', true);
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

    // Windows / Android Quick Transfer Setup Modal
    const winOverlay = document.getElementById('win-setup-overlay');
    const btnWinSetup = document.getElementById('btn-win-setup');
    const btnCloseWin = document.getElementById('btn-close-win-setup');
    if (btnWinSetup && winOverlay) {
      btnWinSetup.onclick = () => {
        closeSettings();
        winOverlay.classList.remove('hidden');
      };
    }
    if (btnCloseWin && winOverlay) {
      btnCloseWin.onclick = () => winOverlay.classList.add('hidden');
      winOverlay.addEventListener('click', (e) => {
        if (e.target === winOverlay) winOverlay.classList.add('hidden');
      });
    }
    const btnDownloadReg = document.getElementById('btn-download-reg');
    if (btnDownloadReg) btnDownloadReg.onclick = () => App.downloadWindowsRegFile(false);
    const btnDownloadUnreg = document.getElementById('btn-download-unreg');
    if (btnDownloadUnreg) btnDownloadUnreg.onclick = () => App.downloadWindowsRegFile(true);

    // Live header rename button
    const btnRenameLive = document.getElementById('btn-rename-live-peer');
    if (btnRenameLive) {
      btnRenameLive.onclick = () => {
        if (!App.currentPeerId) return;
        const currentName = App.currentContact ? LocalStore.getDisplayName(App.currentContact) : 'Peer';
        App.openRenameModal(App.currentPeerId, currentName, (updated) => {
          App.currentContact = updated;
          const dn = LocalStore.getDisplayName(updated);
          App._setHeaderBrand(dn, 'Direct P2P Session', true);
          if (window.CompanionBridge) CompanionBridge.onPeerNameUpdated(dn);
        });
      };
    }

    // Rename modal controls
    const renameOverlay = document.getElementById('rename-modal-overlay');
    if (renameOverlay) {
      renameOverlay.addEventListener('click', (e) => {
        if (e.target === renameOverlay) renameOverlay.classList.add('hidden');
      });
      document.getElementById('rename-cancel').onclick = () => renameOverlay.classList.add('hidden');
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
        if (winOverlay) winOverlay.classList.add('hidden');
        if (renameOverlay) renameOverlay.classList.add('hidden');
        document.getElementById('context-menu').classList.add('hidden');
        const dm = document.getElementById('dice-menu');
        if (dm) dm.classList.remove('active');
      }
    });

    // Single global click handler for closing popups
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

    // Initialize PWA File Handling API (Windows File Explorer right-click / Open With)
    this._initLaunchQueue();

    // Check Android Web Share Target inbox (?shared=1)
    this._checkAndroidShareInbox();

    // Lock mobile visualViewport so virtual keyboard never pushes screen share above top
    this._initMobileViewportLock();

    // Initialize Windows Floating Chat Companion bridge
    if (window.CompanionBridge) {
      CompanionBridge.init(this.settings.winCompanion);
    }

    App.renderState('IDLE', true);
  },

  _initMobileViewportLock() {
    const syncViewport = () => {
      const vv = window.visualViewport;
      if (vv) {
        document.documentElement.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
        document.documentElement.style.setProperty('--vvtop', `${Math.round(vv.offsetTop)}px`);
        if (window.scrollY !== 0 || window.scrollX !== 0) {
          window.scrollTo(0, 0);
        }
        const isKeyboardOpen = vv.height < window.innerHeight * 0.78;
        document.body.classList.toggle('kb-open', isKeyboardOpen);
      } else {
        document.documentElement.style.setProperty('--vvh', `${window.innerHeight}px`);
      }
      if (window.ScreenController) ScreenController.syncCanvasSize();
    };

    syncViewport();
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncViewport);
      window.visualViewport.addEventListener('scroll', syncViewport);
    }
    window.addEventListener('resize', syncViewport);
  },

  // =========================================================================
  // Windows File Handler (launchQueue) + Android Share Target Intake
  // =========================================================================

  _initLaunchQueue() {
    if ('launchQueue' in window && window.launchQueue && typeof window.launchQueue.setConsumer === 'function') {
      window.launchQueue.setConsumer(async (launchParams) => {
        if (!launchParams || !launchParams.files || !launchParams.files.length) return;
        const files = [];
        for (const handle of launchParams.files) {
          try {
            const file = await handle.getFile();
            if (file) files.push(file);
          } catch (e) {
            console.warn('Could not read launched file handle:', e);
          }
        }
        if (files.length) {
          App.handleIncomingQuickTransfer(files, '');
        }
      });
    }
  },

  async _checkAndroidShareInbox() {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('shared') === '1' || params.get('source') === 'file_handler') {
        const cleanUrl = window.location.pathname + (window.location.hash || '');
        history.replaceState(history.state, '', cleanUrl);
      }
      const payload = await LocalStore.popShareInbox();
      if (!payload) return;

      const files = (payload.files || []).map((f) => {
        try {
          return new File([f.buffer], f.name, {
            type: f.type || 'application/octet-stream',
            lastModified: f.lastModified || Date.now()
          });
        } catch (e) {
          return null;
        }
      }).filter(Boolean);

      const textParts = [payload.title, payload.text, payload.url].filter(Boolean);
      const uniqueText = Array.from(new Set(textParts)).join('\n').trim();

      if (files.length || uniqueText) {
        App.handleIncomingQuickTransfer(files, uniqueText);
      }
    } catch (e) {
      console.warn('Share inbox check failed:', e);
    }
  },

  handleIncomingQuickTransfer(files = [], text = '') {
    const fileArr = Array.from(files || []).filter(Boolean);
    const cleanText = String(text || '').trim();
    if (!fileArr.length && !cleanText) return;

    // If already connected in an active P2P session, transfer immediately!
    if (connection && connection.dc && connection.dc.readyState === 'open') {
      if (fileArr.length) {
        App._queueSelectedFiles(fileArr);
        App.showToast(`Quick Transfer: sending ${fileArr.length} file${fileArr.length > 1 ? 's' : ''}`);
      }
      if (cleanText) {
        const input = document.getElementById('chat-input');
        if (input) {
          input.value = input.value ? `${input.value}\n${cleanText}` : cleanText;
          input.dispatchEvent(new Event('input'));
          input.focus();
          App.showToast('Shared text loaded into chat box');
        }
      }
      return;
    }

    // Otherwise stage in Quick Transfer tray until connected
    if (fileArr.length) {
      App.pendingQuickTransfer.files = App.pendingQuickTransfer.files.concat(fileArr);
    }
    if (cleanText) {
      App.pendingQuickTransfer.text = App.pendingQuickTransfer.text
        ? `${App.pendingQuickTransfer.text}\n${cleanText}`
        : cleanText;
    }
    App.showToast(
      fileArr.length
        ? `${fileArr.length} file${fileArr.length > 1 ? 's' : ''} ready for Quick Transfer`
        : 'Shared text ready for Quick Transfer'
    );
    App._renderStagingTrayInDom();
  },

  clearPendingQuickTransfer() {
    App.pendingQuickTransfer = { files: [], text: '' };
    App._pendingStagingUrls.forEach((u) => {
      try { URL.revokeObjectURL(u); } catch (e) {}
    });
    App._pendingStagingUrls = [];
    const existing = document.getElementById('quick-transfer-tray');
    if (existing) existing.remove();
  },

  _buildStagingTrayElement() {
    const { files, text } = App.pendingQuickTransfer;
    if (!files.length && !text) return null;

    App._pendingStagingUrls.forEach((u) => {
      try { URL.revokeObjectURL(u); } catch (e) {}
    });
    App._pendingStagingUrls = [];

    const tray = Utils.createElement('div', '', 'staging-tray');
    tray.id = 'quick-transfer-tray';

    let thumbEl;
    const firstImg = files.find((f) => f.type && f.type.startsWith('image/'));
    if (firstImg) {
      thumbEl = document.createElement('img');
      thumbEl.className = 'staging-thumb';
      const url = URL.createObjectURL(firstImg);
      App._pendingStagingUrls.push(url);
      thumbEl.src = url;
      thumbEl.alt = firstImg.name;
    } else {
      thumbEl = Utils.createElement('div', files.length ? '📎' : '📝', 'staging-thumb');
    }

    const totalSize = files.reduce((sum, f) => sum + (f.size || 0), 0);
    const titleStr = files.length
      ? files.length === 1
        ? files[0].name
        : `${files.length} files queued (${Utils.formatBytes(totalSize)})`
      : text.slice(0, 60);
    const subStr = files.length
      ? `Quick Transfer ready · ${Utils.formatBytes(totalSize)} · Auto-sends on connect`
      : 'Shared text ready · Loads automatically on connect';

    const info = Utils.createElement('div', '', 'staging-info');
    const strong = Utils.createElement('strong', titleStr);
    const small = Utils.createElement('small', subStr);
    info.appendChild(strong);
    info.appendChild(small);

    const clearBtn = Utils.createElement('button', '✕', 'staging-clear-btn');
    clearBtn.type = 'button';
    clearBtn.title = 'Clear queued transfer';
    clearBtn.onclick = () => App.clearPendingQuickTransfer();

    tray.appendChild(thumbEl);
    tray.appendChild(info);
    tray.appendChild(clearBtn);
    return tray;
  },

  _renderStagingTrayInDom() {
    const existing = document.getElementById('quick-transfer-tray');
    if (existing) existing.remove();
    const homeView = App.container.querySelector('.home-view');
    if (!homeView) return;
    const tray = App._buildStagingTrayElement();
    if (tray) homeView.insertBefore(tray, homeView.firstChild);
  },

  downloadWindowsRegFile(isUninstall = false) {
    let content = '';
    let filename = '';
    if (isUninstall) {
      filename = 'Webchat-Quick-Transfer-Remove.reg';
      content = [
        'Windows Registry Editor Version 5.00',
        '',
        '[-HKEY_CURRENT_USER\\Software\\Classes\\*\\shell\\WebchatQuickTransfer]',
        ''
      ].join('\r\n');
    } else {
      const browser = document.getElementById('win-browser-select')?.value || 'edge';
      const appId = (document.getElementById('win-appid-input')?.value || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
      const exePath =
        browser === 'chrome'
          ? 'C:\\\\Program Files\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe'
          : 'C:\\\\Program Files (x86)\\\\Microsoft\\\\Edge\\\\Application\\\\msedge.exe';
      const appUrl = `${window.location.origin}${window.location.pathname}`;
      const cmdLine = appId
        ? `\\"${exePath}\\" --app-id=${appId} \\"%1\\"`
        : `\\"${exePath}\\" --app=\\"${appUrl}?source=file_handler\\" \\"%1\\"`;

      filename = 'Webchat-Quick-Transfer-Install.reg';
      content = [
        'Windows Registry Editor Version 5.00',
        '',
        '[HKEY_CURRENT_USER\\Software\\Classes\\*\\shell\\WebchatQuickTransfer]',
        '@="Quick Transfer with Webchat"',
        `"Icon"="${exePath},0"`,
        '',
        '[HKEY_CURRENT_USER\\Software\\Classes\\*\\shell\\WebchatQuickTransfer\\command]',
        `@="${cmdLine}"`,
        ''
      ].join('\r\n');
    }

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    App._triggerDownload(url, filename);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    App.showToast(`Downloaded ${filename}`);
  },

  // =========================================================================
  // Modals, Alerts, Toasts & Rename Dialog
  // =========================================================================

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

  openRenameModal(threadId, currentName, onSaved) {
    const overlay = document.getElementById('rename-modal-overlay');
    const input = document.getElementById('rename-input');
    const saveBtn = document.getElementById('rename-save');
    if (!overlay || !input || !saveBtn) return;

    input.value = currentName || '';
    overlay.classList.remove('hidden');
    setTimeout(() => {
      input.focus();
      input.select();
    }, 40);

    const commit = async () => {
      const updated = await LocalStore.renameContact(threadId, input.value);
      overlay.classList.add('hidden');
      if (updated) {
        App.showToast(`Renamed to "${LocalStore.getDisplayName(updated)}"`);
        if (onSaved) onSaved(updated);
      }
    };

    saveBtn.onclick = commit;
    input.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      }
    };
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

  // =========================================================================
  // App View State Machine
  // =========================================================================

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
      App.endVoiceCall(false);
      if (window.ScreenController) ScreenController.resetAll();
      if (window.CompanionBridge) CompanionBridge.onRoomDisconnected();
      KeepAlive.stop();
      if (connPill) connPill.classList.add('hidden');
      if (exportBtn) exportBtn.classList.add('hidden');
      App._setHeaderBrand('Webchat', 'by unskyit.com', false);

      App.activeIncomingFile = null;
      App.activeBatches = {};
      App.fileUiCache = {};
      App.outgoingFileMeta = {};
      App.chatHistory = [];
      App.lastMetrics = { rxBytes: 0, txBytes: 0 };
      App.viewingHistoryId = null;
      App.currentPeerId = null;
      App.currentContact = null;
      App.activePeerTarget = null;
      App.proposedPairKey = null;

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

      const initialTitle = App.activePeerTarget
        ? LocalStore.getDisplayName(App.activePeerTarget)
        : 'Webchat';
      App._setHeaderBrand(initialTitle, 'Direct P2P Session', Boolean(App.activePeerTarget));

      headerActions.innerHTML = `
        <button id="btn-call-head" class="icon-btn header-call-btn" type="button" title="Audio Voice Call">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path></svg>
        </button>
        <button id="btn-end-head" class="btn-danger btn-sm-inline" type="button">End Chat</button>`;
      document.getElementById('btn-call-head').onclick = () => App.startVoiceCall();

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

  // =========================================================================
  // Home View: Connect Tab + WhatsApp-Style Recent Chats Tab
  // =========================================================================

  async buildIdleView() {
    const view = Utils.createElement('div', '', 'view home-view');

    // Allow dropping files directly onto the Home screen to stage them for Quick Transfer
    view.addEventListener('dragover', (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault();
    });
    view.addEventListener('drop', (e) => {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        e.preventDefault();
        App.handleIncomingQuickTransfer(e.dataTransfer.files, '');
      }
    });

    // Pending Quick Transfer Tray (from Windows right-click, Android Share, or Home drop)
    const tray = App._buildStagingTrayElement();
    if (tray) view.appendChild(tray);

    // Compact 2-Tab Switcher
    const contacts = await LocalStore.getContacts();
    const tabs = Utils.createElement('div', '', 'home-tabs');
    tabs.innerHTML = `
      <button type="button" id="tab-btn-connect" class="home-tab-btn ${App.idleTab === 'connect' ? 'active' : ''}">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
        Connect
      </button>
      <button type="button" id="tab-btn-recent" class="home-tab-btn ${App.idleTab === 'recent' ? 'active' : ''}">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
        Recent
        ${contacts.length ? `<span class="tab-count-badge">${contacts.length}</span>` : ''}
      </button>
    `;

    const body = Utils.createElement('div', '', 'home-tab-body');
    view.appendChild(tabs);
    view.appendChild(body);
    App.container.innerHTML = '';
    App.container.appendChild(view);

    tabs.querySelector('#tab-btn-connect').onclick = () => {
      App.idleTab = 'connect';
      App.recentSelectMode = false;
      App.selectedThreadIds.clear();
      App.buildIdleView();
    };
    tabs.querySelector('#tab-btn-recent').onclick = () => {
      App.idleTab = 'recent';
      App.buildIdleView();
    };

    if (App.idleTab === 'recent') {
      App._renderRecentPanel(body, contacts);
    } else {
      App._renderConnectCard(body);
    }
  },

  _renderConnectCard(container) {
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

    container.appendChild(card);
  },

  _renderRecentPanel(container, contacts) {
    const panel = Utils.createElement('div', '', 'recent-panel');

    const toolbar = Utils.createElement('div', '', 'recent-toolbar');
    const titleSpan = Utils.createElement(
      'span',
      App.recentSelectMode ? `${App.selectedThreadIds.size} Selected` : 'Local Chat History',
      'recent-toolbar-title'
    );
    const actions = Utils.createElement('div', '', 'recent-toolbar-actions');

    if (contacts.length > 0) {
      if (App.recentSelectMode) {
        const delSelBtn = Utils.createElement(
          'button',
          `Delete (${App.selectedThreadIds.size})`,
          'mini-ghost-btn'
        );
        delSelBtn.type = 'button';
        delSelBtn.style.color = 'var(--danger)';
        delSelBtn.style.borderColor = 'var(--danger)';
        delSelBtn.onclick = () => {
          const ids = Array.from(App.selectedThreadIds);
          if (!ids.length) {
            App.showToast('Select at least one chat');
            return;
          }
          App.showConfirm(
            'Delete Selected Chats?',
            `Permanently remove ${ids.length} selected chat${ids.length > 1 ? 's' : ''} from this device?`,
            async () => {
              await LocalStore.deleteThreads(ids);
              App.selectedThreadIds.clear();
              App.recentSelectMode = false;
              App.showToast('Selected history cleared');
              App.buildIdleView();
            }
          );
        };

        const cancelSelBtn = Utils.createElement('button', 'Cancel', 'mini-ghost-btn');
        cancelSelBtn.type = 'button';
        cancelSelBtn.onclick = () => {
          App.recentSelectMode = false;
          App.selectedThreadIds.clear();
          App.buildIdleView();
        };

        actions.appendChild(delSelBtn);
        actions.appendChild(cancelSelBtn);
      } else {
        const selectBtn = Utils.createElement('button', 'Select', 'mini-ghost-btn');
        selectBtn.type = 'button';
        selectBtn.onclick = () => {
          App.recentSelectMode = true;
          App.selectedThreadIds.clear();
          App.buildIdleView();
        };

        const clearAllBtn = Utils.createElement('button', 'Clear All', 'mini-ghost-btn');
        clearAllBtn.type = 'button';
        clearAllBtn.onclick = () => {
          App.showConfirm(
            'Clear All Local History?',
            'This removes all saved recent participants and past messages stored on this device.',
            async () => {
              await LocalStore.clearAllHistory();
              App.showToast('All local history cleared');
              App.buildIdleView();
            }
          );
        };

        actions.appendChild(selectBtn);
        actions.appendChild(clearAllBtn);
      }
    }

    toolbar.appendChild(titleSpan);
    toolbar.appendChild(actions);
    panel.appendChild(toolbar);

    const listEl = Utils.createElement('div', '', 'recent-list');

    if (!contacts.length) {
      listEl.innerHTML = `
        <div class="recent-empty">
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>
          <strong>No Recent Chats Yet</strong>
          <p>Connect with someone once and they'll appear here for 1-tap serverless Quick Connect and offline message history.</p>
        </div>
      `;
    } else {
      contacts.forEach((contact) => {
        const displayName = LocalStore.getDisplayName(contact);
        const isSelected = App.selectedThreadIds.has(contact.id);

        const row = Utils.createElement('div', '', `recent-item ${isSelected ? 'selected' : ''}`);

        if (App.recentSelectMode) {
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.className = 'recent-checkbox';
          cb.checked = isSelected;
          cb.onclick = (ev) => {
            ev.stopPropagation();
            if (cb.checked) App.selectedThreadIds.add(contact.id);
            else App.selectedThreadIds.delete(contact.id);
            App.buildIdleView();
          };
          row.appendChild(cb);
        }

        const avatar = Utils.createElement('div', Utils.getInitials(displayName), 'avatar-circle');
        avatar.style.background = contact.avatarColor || Utils.getAvatarColor(contact.id);
        row.appendChild(avatar);

        const main = Utils.createElement('div', '', 'recent-main');
        const topRow = Utils.createElement('div', '', 'recent-top-row');
        const nameEl = Utils.createElement('span', displayName, 'recent-name');
        const timeEl = Utils.createElement('span', Utils.formatListTime(contact.lastActivity), 'recent-time');
        topRow.appendChild(nameEl);
        topRow.appendChild(timeEl);

        const subRow = Utils.createElement('div', '', 'recent-sub-row');
        const prevEl = Utils.createElement(
          'span',
          contact.lastMessagePreview || 'Tap to view history',
          'recent-preview'
        );
        subRow.appendChild(prevEl);
        main.appendChild(topRow);
        main.appendChild(subRow);
        row.appendChild(main);

        if (!App.recentSelectMode) {
          const rowBtns = Utils.createElement('div', '', 'recent-row-btns');

          const btnRename = Utils.createElement('button', '', 'recent-mini-btn');
          btnRename.type = 'button';
          btnRename.title = 'Rename participant';
          btnRename.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>`;
          btnRename.onclick = (ev) => {
            ev.stopPropagation();
            App.openRenameModal(contact.id, displayName, () => App.buildIdleView());
          };

          const btnQuick = Utils.createElement('button', '', 'recent-mini-btn quick-bolt');
          btnQuick.type = 'button';
          btnQuick.title = 'Quick Connect (Serverless)';
          btnQuick.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>`;
          btnQuick.onclick = (ev) => {
            ev.stopPropagation();
            App.quickConnectContact(contact);
          };

          rowBtns.appendChild(btnRename);
          rowBtns.appendChild(btnQuick);
          row.appendChild(rowBtns);
        }

        row.onclick = () => {
          if (App.recentSelectMode) {
            if (App.selectedThreadIds.has(contact.id)) App.selectedThreadIds.delete(contact.id);
            else App.selectedThreadIds.add(contact.id);
            App.buildIdleView();
          } else {
            App.openHistoryView(contact.id, true);
          }
        };

        listEl.appendChild(row);
      });
    }

    panel.appendChild(listEl);
    container.appendChild(panel);
  },

  // =========================================================================
  // Distinct Archived Chat History View (Date Dividers, Timestamps, Clear Selected)
  // =========================================================================

  async openHistoryView(threadId, pushHistory = true) {
    const contact = await LocalStore.getContact(threadId);
    if (!contact) {
      App.renderState('IDLE', false);
      return;
    }
    const messages = await LocalStore.getMessages(threadId);
    App.viewingHistoryId = threadId;
    if (pushHistory) history.pushState({ view: 'HISTORY', threadId }, '', `#HISTORY`);

    App.container.innerHTML = '';
    const displayName = LocalStore.getDisplayName(contact);

    const view = Utils.createElement('div', '', 'view history-view history-mode');

    // Archive Sub-Header
    const subbar = Utils.createElement('div', '', 'history-subbar');
    subbar.innerHTML = `
      <div class="history-peer-left">
        <button id="btn-history-back" class="history-back-btn" type="button" title="Back to Recent">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
        </button>
        <div class="avatar-circle sm" style="background:${Utils.escapeHtml(contact.avatarColor || Utils.getAvatarColor(contact.id))}">${Utils.escapeHtml(Utils.getInitials(displayName))}</div>
        <div class="history-peer-meta">
          <div class="history-peer-name-row">
            <span class="history-peer-name" id="hist-peer-title">${Utils.escapeHtml(displayName)}</span>
            <button id="btn-hist-rename" class="header-rename-btn" type="button" title="Rename participant">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
            </button>
          </div>
          <span class="history-badge">Saved Locally · ${messages.length} item${messages.length === 1 ? '' : 's'}</span>
        </div>
      </div>
    `;

    // Archived Messages Log
    const log = Utils.createElement('div', '', 'history-log');
    if (!messages.length) {
      log.innerHTML = `
        <div class="chat-empty-hint">
          <strong>No Saved Messages</strong>
          Tap Quick Connect below to start a live P2P session with ${Utils.escapeHtml(displayName)}.
        </div>
      `;
    } else {
      let lastDateLabel = '';
      messages.forEach((m) => {
        const dateLabel = Utils.formatDateDivider(m.ts);
        if (dateLabel !== lastDateLabel) {
          lastDateLabel = dateLabel;
          log.appendChild(Utils.createElement('div', dateLabel, 'date-divider'));
        }

        const isSelf = m.sender === 'self';
        const wrap = Utils.createElement('div', '', `msg-wrap ${isSelf ? 'self' : 'peer'}`);

        if (m.kind === 'file') {
          const bubble = Utils.createElement('div', '', 'msg-bubble file-bubble history-file-card');
          if (m.thumbDataUrl) {
            const img = document.createElement('img');
            img.src = m.thumbDataUrl;
            img.className = 'history-file-thumb';
            img.alt = m.fileName || 'Image';
            img.onclick = () => App.openLightbox(m.thumbDataUrl, m.fileName || 'Webchat-Image.jpg');
            bubble.appendChild(img);
          }
          const metaRow = Utils.createElement('div', '', 'history-file-meta');
          metaRow.innerHTML = `
            <span>📎</span>
            <strong class="file-name" title="${Utils.escapeHtml(m.fileName)}">${Utils.escapeHtml(m.fileName || 'File')}</strong>
            <span class="mono" style="font-size:0.72rem; color:var(--text-sub); flex-shrink:0;">${Utils.formatBytes(m.fileSize)}</span>
          `;
          bubble.appendChild(metaRow);
          wrap.appendChild(bubble);
        } else if (m.kind === 'drawing') {
          const bubble = Utils.createElement('div', '', 'msg-bubble');
          bubble.style.cssText = 'padding: 4px; background: transparent; border: none; box-shadow: none;';
          if (m.thumbDataUrl) {
            const img = document.createElement('img');
            img.src = m.thumbDataUrl;
            img.className = 'media-preview canvas-snapshot';
            img.alt = 'Saved drawing';
            img.onclick = () => App.openLightbox(m.thumbDataUrl, `Webchat-Drawing-${m.ts}.jpg`);
            bubble.appendChild(img);
          } else {
            bubble.textContent = '🎨 Shared Drawing';
          }
          wrap.appendChild(bubble);
        } else {
          const bubble = Utils.createElement('div', '', 'msg-bubble');
          let inner = '';
          if (m.reply && m.reply.text) {
            inner += `<div class="msg-quote">${Utils.escapeHtml(m.reply.text)}</div>`;
          }
          inner += Utils.linkifySafe(m.text || '');
          bubble.innerHTML = inner;
          bubble.title = 'Tap to copy';
          bubble.onclick = (ev) => {
            if (ev.target.tagName === 'A') return;
            navigator.clipboard?.writeText(m.text || '').then(() => App.showToast('Copied from history'));
          };
          wrap.appendChild(bubble);
        }

        const timeLabel = `${Utils.formatDateDivider(m.ts)}, ${Utils.formatTime(m.ts)}`;
        wrap.appendChild(Utils.createElement('div', timeLabel, 'msg-meta'));
        log.appendChild(wrap);
      });
    }

    // Archive Footer Bar
    const footer = Utils.createElement('div', '', 'history-footer');
    footer.innerHTML = `
      <button id="btn-hist-quick-connect" class="btn-primary btn-quick-connect-main" type="button">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>
        Quick Connect
      </button>
      <button id="btn-hist-export" class="secondary btn-hist-icon" type="button" title="Export History (.txt)">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
      </button>
      <button id="btn-hist-clear" class="btn-danger btn-hist-icon" type="button" title="Clear This Chat History">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path></svg>
      </button>
    `;

    view.appendChild(subbar);
    view.appendChild(log);
    view.appendChild(footer);
    App.container.appendChild(view);

    requestAnimationFrame(() => {
      log.scrollTop = log.scrollHeight;
    });

    subbar.querySelector('#btn-history-back').onclick = () => {
      App.idleTab = 'recent';
      App.renderState('IDLE', true);
    };
    subbar.querySelector('#btn-hist-rename').onclick = () => {
      App.openRenameModal(contact.id, LocalStore.getDisplayName(contact), (updated) => {
        contact.customName = updated.customName;
        const t = document.getElementById('hist-peer-title');
        if (t) t.textContent = LocalStore.getDisplayName(updated);
      });
    };
    footer.querySelector('#btn-hist-quick-connect').onclick = () => App.quickConnectContact(contact);
    footer.querySelector('#btn-hist-export').onclick = () => {
      if (!messages.length) {
        App.showToast('No messages to export');
        return;
      }
      const lines = messages.map((m) => {
        const dt = new Date(m.ts).toLocaleString();
        const who = m.sender === 'self' ? 'You' : LocalStore.getDisplayName(contact);
        const body = m.kind === 'file' ? `[File: ${m.fileName} (${Utils.formatBytes(m.fileSize)})]` : m.kind === 'drawing' ? '[Drawing]' : m.text;
        return `[${dt}] ${who}: ${body}`;
      });
      const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      App._triggerDownload(url, `Webchat-${Utils.sanitizeFilename(displayName)}.txt`);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      App.showToast('History exported');
    };
    footer.querySelector('#btn-hist-clear').onclick = () => {
      App.showConfirm(
        `Clear chat with ${displayName}?`,
        'Choose Confirm to delete all saved messages with this participant from your device.',
        async () => {
          await LocalStore.clearMessagesForThread(contact.id);
          App.showToast('Chat history cleared');
          App.openHistoryView(contact.id, false);
        }
      );
    };
  },

  // =========================================================================
  // Serverless Quick Reconnect (Zero Custom Server, Glare-Free Auto-Role)
  // =========================================================================

  async _fetchJson(url, options = {}, timeoutMs = 8500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  },

  async quickConnectContact(contact) {
    if (!contact) return;
    const displayName = LocalStore.getDisplayName(contact);
    App.activePeerTarget = contact;

    // Offline QR fallback if user is in Offline mode or has no shared pairKey yet
    if (!App.settings.useCloud || !contact.pairKey) {
      const card = Utils.createElement('div', '', 'card');
      card.innerHTML = `
        <div class="mode-chip-bar">Quick Reconnect · Offline</div>
        <h2 class="card-title">${Utils.escapeHtml(displayName)}</h2>
        <p class="card-sub">${
          !contact.pairKey
            ? 'Reconnect once to pair a private Quick Connect key for instant 1-tap joining next time.'
            : 'Offline QR mode is active. One person creates, the other scans.'
        }</p>
      `;
      const btnHost = Utils.createElement('button', 'Create Offline QR', 'btn-primary');
      btnHost.type = 'button';
      btnHost.onclick = () => App.hostManualRoom();

      const btnJoin = Utils.createElement('button', 'Scan Peer QR', 'secondary');
      btnJoin.type = 'button';
      btnJoin.onclick = () =>
        App.renderScannerUI('offer', (decoded) => {
          const sig = Protocol.validateSignal(Utils.decodeBase64Url(decoded), 'offer');
          if (sig) App.handleManualJoin(sig);
          else {
            App.showAlert('Invalid or expired Offer Code.', 'Scan Failed');
            App.renderState('IDLE');
          }
        });

      const btnBack = Utils.createElement('button', 'Cancel', 'secondary');
      btnBack.type = 'button';
      btnBack.style.marginBottom = '0';
      btnBack.onclick = () => App.renderState('IDLE');

      card.appendChild(btnHost);
      card.appendChild(btnJoin);
      card.appendChild(btnBack);
      App.container.innerHTML = '<div class="view idle-view"></div>';
      App.container.firstChild.appendChild(card);
      return;
    }

    const me = LocalStore.getDeviceIdentity();
    const roomId = await LocalStore.deriveQuickRoomId(contact.pairKey);
    App.currentRoomPin = roomId;

    const card = Utils.createElement('div', '', 'card');
    card.innerHTML = `
      <div class="mode-chip-bar">⚡ Serverless Quick Connect</div>
      <div style="display:flex; justify-content:center; margin-bottom:10px;">
        <div class="avatar-circle" style="width:54px;height:54px;font-size:1.1rem;background:${Utils.escapeHtml(contact.avatarColor || Utils.getAvatarColor(contact.id))}">${Utils.escapeHtml(Utils.getInitials(displayName))}</div>
      </div>
      <h2 class="card-title">${Utils.escapeHtml(displayName)}</h2>
      ${animHTML}
      <p id="loading-status" class="card-sub" style="margin-bottom: 16px;">Looking for ${Utils.escapeHtml(displayName)}...</p>
      <button id="btn-qc-cancel" class="btn-danger" type="button" style="margin-bottom: 0;">Cancel</button>
    `;

    App.container.innerHTML = '<div class="view idle-view"></div>';
    App.container.firstChild.appendChild(card);

    let cancelled = false;
    let joinWatchdog = null;
    const triedOfferIds = new Set();
    const FRESH_OFFER_MS = 35 * 1000; // 35s strict freshness prevents stale ghost offers
    const shouldYieldOnGlare = String(me.deviceId) > String(contact.id);

    const cleanupAttempt = () => {
      clearTimeout(joinWatchdog);
      joinWatchdog = null;
      App.stopCloudPolling();
      if (connection) {
        connection.destroy();
        connection = null;
      }
    };

    document.getElementById('btn-qc-cancel').onclick = () => {
      cancelled = true;
      cleanupAttempt();
      App.idleTab = 'recent';
      App.renderState('IDLE');
    };

    // Symmetric Joiner Flow (with 10s stale-offer watchdog that falls back to publishing our own offer)
    const joinPeerOffer = async (offerSignal) => {
      if (cancelled) return;
      triedOfferIds.add(offerSignal.i);
      cleanupAttempt();
      App.isOfferer = false;
      App.updateStatusText(`Found ${displayName}! Securing P2P tunnel...`);
      connection = new P2PConnection(App);
      const localConn = connection;
      try {
        const answerStr = await localConn.acceptOfferAndGenerateAnswer(offerSignal, me.deviceId);
        if (cancelled || connection !== localConn) return;
        await App._fetchJson(APP_SCRIPT_URL, {
          method: 'POST',
          body: JSON.stringify({ room: roomId, type: 'answer', payload: answerStr })
        });
        // Watchdog: if peer's offer was abandoned/cancelled, recover seamlessly and become offerer
        joinWatchdog = setTimeout(() => {
          if (cancelled || connection !== localConn) return;
          if (!localConn._connectedNotified) {
            App.updateStatusText(`Refreshing connection with ${displayName}...`);
            publishAndPollOffer();
          }
        }, 10500);
      } catch (err) {
        if (!cancelled) {
          setTimeout(() => {
            if (!cancelled) publishAndPollOffer();
          }, 1200);
        }
      }
    };

    // Symmetric Offerer Flow (with periodic heartbeat refresh & bidirectional glare resolution)
    const publishAndPollOffer = async () => {
      if (cancelled) return;
      cleanupAttempt();
      App.isOfferer = true;
      App.updateStatusText(`Waiting for ${displayName}... (either device can tap Quick Connect)`);
      connection = new P2PConnection(App);
      const localConn = connection;
      let offerStr;
      try {
        offerStr = await localConn.generateOffer(me.deviceId);
        if (cancelled || connection !== localConn) return;
        await App._fetchJson(APP_SCRIPT_URL, {
          method: 'POST',
          body: JSON.stringify({ room: roomId, type: 'offer', payload: offerStr })
        });
      } catch (err) {
        if (!cancelled) {
          App.updateStatusText('Retrying relay...');
          setTimeout(() => { if (!cancelled) publishAndPollOffer(); }, 1800);
        }
        return;
      }

      let pollCount = 0;
      let lastPublishTs = Date.now();
      let busy = false;

      App.stopCloudPolling();
      App.cloudPollInterval = setInterval(async () => {
        if (cancelled || busy || connection !== localConn || localConn._connectedNotified) return;
        busy = true;
        pollCount++;
        try {
          // 1. Check for peer's matching answer
          const ansData = await App._fetchJson(
            `${APP_SCRIPT_URL}?room=${encodeURIComponent(roomId)}&type=get_answer`
          );
          if (ansData && ansData.payload && !cancelled && connection === localConn) {
            const answerSignal = Protocol.validateSignal(ansData.payload, 'answer', FRESH_OFFER_MS * 2);
            if (answerSignal && answerSignal.i === localConn.sessionId) {
              App.stopCloudPolling();
              App.updateStatusText('Securing P2P tunnel...');
              await localConn.acceptAnswer(answerSignal);
              // Safety watchdog in case ICE stalls
              joinWatchdog = setTimeout(() => {
                if (!cancelled && connection === localConn && !localConn._connectedNotified) {
                  publishAndPollOffer();
                }
              }, 11000);
              busy = false;
              return;
            }
          }

          // 2. Every 2nd poll, inspect room offer slot for bidirectional glare resolution
          if (pollCount % 2 === 0 && !cancelled && connection === localConn) {
            const offData = await App._fetchJson(
              `${APP_SCRIPT_URL}?room=${encodeURIComponent(roomId)}&type=get_offer`
            );
            const peerOffer =
              offData && offData.payload
                ? Protocol.validateSignal(offData.payload, 'offer', FRESH_OFFER_MS)
                : null;

            if (
              peerOffer &&
              peerOffer.f &&
              peerOffer.f !== me.deviceId &&
              peerOffer.i !== localConn.sessionId &&
              !triedOfferIds.has(peerOffer.i)
            ) {
              if (shouldYieldOnGlare) {
                // Higher deviceId yields and answers the peer's offer immediately
                busy = false;
                await joinPeerOffer(peerOffer);
                return;
              } else {
                // Lower deviceId re-asserts its offer so the yielding peer sees it right away
                const refreshed = Protocol.createSignal('offer', localConn.sessionId, localConn.pc.localDescription, me.deviceId);
                await App._fetchJson(APP_SCRIPT_URL, {
                  method: 'POST',
                  body: JSON.stringify({ room: roomId, type: 'offer', payload: refreshed })
                });
                lastPublishTs = Date.now();
              }
            } else if (Date.now() - lastPublishTs > 18000 && localConn.pc && localConn.pc.localDescription) {
              // Refresh offer timestamp so it stays within FRESH_OFFER_MS while waiting
              const refreshed = Protocol.createSignal('offer', localConn.sessionId, localConn.pc.localDescription, me.deviceId);
              await App._fetchJson(APP_SCRIPT_URL, {
                method: 'POST',
                body: JSON.stringify({ room: roomId, type: 'offer', payload: refreshed })
              });
              lastPublishTs = Date.now();
            }
          }
        } catch (e) {
          // Transient relay error — silently retry on next poll tick
        } finally {
          busy = false;
        }
      }, 1250);
    };

    try {
      // Initial check: if peer already published a fresh offer, join immediately!
      const checkData = await App._fetchJson(
        `${APP_SCRIPT_URL}?room=${encodeURIComponent(roomId)}&type=get_offer`
      );
      if (cancelled) return;

      const existingOffer =
        checkData && checkData.payload
          ? Protocol.validateSignal(checkData.payload, 'offer', FRESH_OFFER_MS)
          : null;

      if (existingOffer && existingOffer.f !== me.deviceId) {
        await joinPeerOffer(existingOffer);
        return;
      }

      await publishAndPollOffer();
    } catch (e) {
      cleanupAttempt();
      if (!cancelled) {
        App.showAlert('Quick Connect could not reach the relay. Check your internet connection or use Offline QR mode.', 'Connection Error');
        App.idleTab = 'recent';
        App.renderState('IDLE');
      }
    }
  },

  // =========================================================================
  // QR Scanner, QR Carousel & Standard Cloud / Offline Signaling (Unchanged)
  // =========================================================================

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
    App.currentRoomPin = pin;
    App.isOfferer = true;
    const me = LocalStore.getDeviceIdentity();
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
      const offerStr = await connection.generateOffer(me.deviceId);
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
    App.currentRoomPin = pin;
    App.isOfferer = false;
    const me = LocalStore.getDeviceIdentity();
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
      const answerStr = await connection.acceptOfferAndGenerateAnswer(offerSignal, me.deviceId);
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
    App.currentRoomPin = null;
    App.isOfferer = true;
    const me = LocalStore.getDeviceIdentity();
    const card = Utils.createElement('div', '', 'card');
    card.innerHTML = `<h2 class="card-title">Generating Keys...</h2>${animHTML}`;
    App.container.innerHTML = '<div class="view idle-view"></div>';
    App.container.firstChild.appendChild(card);

    setTimeout(async () => {
      connection = new P2PConnection(App);
      const offerStr = await connection.generateOffer(me.deviceId);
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
    App.currentRoomPin = null;
    App.isOfferer = false;
    const me = LocalStore.getDeviceIdentity();
    const card = Utils.createElement('div', '', 'card');
    card.innerHTML = `<h2 class="card-title">Securing...</h2>${animHTML}`;
    App.container.innerHTML = '<div class="view idle-view"></div>';
    App.container.firstChild.appendChild(card);

    setTimeout(async () => {
      connection = new P2PConnection(App);
      const ansStr = await connection.acceptOfferAndGenerateAnswer(offerSignal, me.deviceId);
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

  // =========================================================================
  // Live Chat View, Files, Drawing & Local Persistence
  // =========================================================================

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

    const btnVoiceCall = document.getElementById('btn-voice-call');
    if (btnVoiceCall) {
      btnVoiceCall.onclick = () => {
        diceMenu.classList.remove('active');
        App.startVoiceCall();
      };
    }

    document.getElementById('btn-screen-cast').onclick = () => {
      diceMenu.classList.remove('active');
      if (connection) connection.toggleScreenCasting();
    };

    // Sharer bar controls
    const btnSharerStop = document.getElementById('btn-sharer-stop');
    if (btnSharerStop) {
      btnSharerStop.onclick = () => {
        if (connection) connection.stopScreenCasting(true);
      };
    }
    const btnSharerPip = document.getElementById('btn-sharer-pip');
    if (btnSharerPip) {
      btnSharerPip.onclick = () => {
        if (window.CompanionBridge) CompanionBridge.openPiPChatWindow();
      };
    }
    const btnSharerPreview = document.getElementById('btn-sharer-preview-toggle');
    if (btnSharerPreview) {
      btnSharerPreview.onclick = () => {
        const prev = document.getElementById('sharer-annot-preview');
        if (prev) {
          prev.classList.toggle('hidden');
          btnSharerPreview.classList.toggle('active', !prev.classList.contains('hidden'));
          if (!prev.classList.contains('hidden') && window.ScreenController) {
            setTimeout(() => ScreenController.syncSharerCanvasSize(), 40);
          }
        }
      };
    }

    // Initialize ScreenController (Pinch-Zoom, Live On-Screen Chat, Live Annotations)
    if (window.ScreenController) {
      ScreenController.init((annotPayloadStr) => {
        if (connection) connection.sendPayload(annotPayloadStr);
      });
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
    const redoBtn = document.getElementById('btn-draw-redo');
    if (redoBtn) redoBtn.onclick = () => DrawController.redo();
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
      App.sendChatMessage(txt, activeReplyMsg);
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

  _flushPendingQuickTransfer() {
    const { files, text } = App.pendingQuickTransfer;
    if (!files.length && !text) return;
    const filesToSend = files.slice();
    const textToLoad = text;
    App.clearPendingQuickTransfer();

    if (filesToSend.length && connection) {
      setTimeout(() => {
        if (connection && connection.dc && connection.dc.readyState === 'open') {
          App._queueSelectedFiles(filesToSend);
          App.showToast(`Quick Transfer: sending ${filesToSend.length} file${filesToSend.length > 1 ? 's' : ''}`);
        }
      }, 350);
    }
    if (textToLoad) {
      const input = document.getElementById('chat-input');
      if (input) {
        input.value = textToLoad;
        input.dispatchEvent(new Event('input'));
        input.focus();
      }
    }
  },

  sendChatMessage(text, replyTo = null) {
    const clean = String(text || '').trim();
    if (!clean || !connection) return false;
    const msgStr = Protocol.createChatMessage(clean, replyTo);
    const ok = connection.sendPayload(msgStr);
    if (!ok) return false;
    if (App.settings.ghostTyping) connection.sendPayload(Protocol.createGhostTyping('', false));
    App.renderMessage(JSON.parse(msgStr), true);
    Synthesizer.playPop();
    if (navigator.vibrate) navigator.vibrate(10);
    return true;
  },

  async _handlePeerHello(msg) {
    if (!msg.deviceId) return;
    const me = LocalStore.getDeviceIdentity();
    const existing = await LocalStore.getContact(msg.deviceId);
    const localKey = (existing && existing.pairKey) || (App.activePeerTarget && App.activePeerTarget.pairKey) || App.proposedPairKey || null;
    const remoteKey = msg.pairKey || null;

    // Canonical pairKey resolution: ensure BOTH peers always converge on the EXACT same key!
    let resolvedPairKey = localKey || remoteKey || (Utils.generateId() + Utils.generateId());
    if (localKey && remoteKey && localKey !== remoteKey) {
      // Deterministic tie-breaker: peer with lexicographically smaller deviceId wins
      resolvedPairKey = String(me.deviceId) < String(msg.deviceId) ? localKey : remoteKey;
    }

    // If peer doesn't have our resolvedPairKey yet, send HELLO_SYNC so both devices match 100%
    if (connection && resolvedPairKey && remoteKey !== resolvedPairKey) {
      connection.sendPayload(Protocol.createHelloSync(me.deviceId, resolvedPairKey));
    }

    const contact = await LocalStore.upsertContact({
      id: msg.deviceId,
      peerName: msg.name || 'Peer Device',
      pairKey: resolvedPairKey,
      lastPin: App.currentRoomPin || (existing && existing.lastPin) || null,
      lastConnectedAt: Date.now()
    });

    App.currentPeerId = contact.id;
    App.currentContact = contact;
    const displayName = LocalStore.getDisplayName(contact);
    App._setHeaderBrand(displayName, 'Direct P2P Session', true);
    if (window.CompanionBridge) CompanionBridge.onPeerNameUpdated(displayName);
  },

  async _handlePeerHelloSync(msg) {
    if (!msg.deviceId || !msg.pairKey) return;
    const existing = await LocalStore.getContact(msg.deviceId);
    const contact = await LocalStore.upsertContact({
      ...(existing || {}),
      id: msg.deviceId,
      pairKey: msg.pairKey
    });
    if (contact && App.currentPeerId === contact.id) {
      App.currentContact = contact;
    }
  },

  onStateChange(status, msg) {
    if (status === 'CONNECTED') {
      Synthesizer.init();
      App.renderState('CONNECTED', true);
      App.startHUD();

      // Send backward-compatible HELLO with device identity + shared pairKey for future serverless Quick Connect
      const me = LocalStore.getDeviceIdentity();
      if (App.activePeerTarget && App.activePeerTarget.pairKey) {
        App.proposedPairKey = App.activePeerTarget.pairKey;
      } else if (App.isOfferer) {
        App.proposedPairKey = Utils.generateId() + Utils.generateId();
      } else {
        App.proposedPairKey = null;
      }
      if (connection) {
        connection.sendPayload(Protocol.createHello(me.deviceId, me.deviceName, App.proposedPairKey));
      }

      // Authenticate & connect Windows Floating Chat Companion to this room
      if (window.CompanionBridge && connection) {
        const peerDisplay = App.activePeerTarget ? LocalStore.getDisplayName(App.activePeerTarget) : 'Peer';
        CompanionBridge.onRoomConnected(connection.sessionId, peerDisplay, me.deviceName || 'You');
      }

      // Auto-send any staged Quick Transfer files / shared text
      App._flushPendingQuickTransfer();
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
    if (msg.type === Protocol.TYPES.HELLO) {
      App._handlePeerHello(msg);
    } else if (msg.type === Protocol.TYPES.HELLO_SYNC) {
      App._handlePeerHelloSync(msg);
    } else if (msg.type === Protocol.TYPES.CHAT) {
      App.renderMessage(msg, false);
      if (connection) connection.sendPayload(Protocol.createReceipt(msg.id, 1));
      Synthesizer.playSwoosh();
      if (navigator.vibrate) navigator.vibrate(14);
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
    } else if (msg.type && msg.type.startsWith('annot_')) {
      if (window.ScreenController) ScreenController.handleIncomingAnnotation(msg);
    } else if (msg.type && msg.type.startsWith('call_')) {
      App._handleCallMessage(msg);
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
        batEl.textContent = `${msg.level}%${chargeTag} · ${Utils.formatTime(Date.now())}`;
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

    const ts = msg.ts || Date.now();
    App.chatHistory.push({
      sender: isSelf ? 'You' : App.currentContact ? LocalStore.getDisplayName(App.currentContact) : 'Peer',
      text: msg.text,
      ts
    });

    if (App.settings.saveHistory && App.currentPeerId) {
      LocalStore.addMessage(App.currentPeerId, {
        id: msg.id,
        sender: isSelf ? 'self' : 'peer',
        kind: 'text',
        text: msg.text,
        reply: msg.reply || null,
        ts
      });
    }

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
    html += `<div class="msg-meta">${Utils.formatTime(ts)}${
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

    // Sync to YouTube-live-style On-Screen Chat Overlay & Windows Floating Chat Companion
    const senderLabel = isSelf
      ? 'You'
      : App.currentContact
        ? LocalStore.getDisplayName(App.currentContact)
        : 'Peer';
    if (window.ScreenController) {
      ScreenController.pushLiveChatMessage(senderLabel, msg.text, isSelf);
    }
    if (window.CompanionBridge) {
      CompanionBridge.onChatMessage(msg, isSelf);
    }
  },

  renderDrawingMessage(dataUrl, isSelf) {
    const log = document.getElementById('chat-log');
    if (!log) return;
    const emptyHint = document.getElementById('chat-empty-hint');
    if (emptyHint) emptyHint.remove();

    const ts = Date.now();
    if (App.settings.saveHistory && App.currentPeerId) {
      LocalStore.createThumbnail(dataUrl, 280).then((thumb) => {
        LocalStore.addMessage(App.currentPeerId, {
          id: `d-${Utils.generateId()}`,
          sender: isSelf ? 'self' : 'peer',
          kind: 'drawing',
          thumbDataUrl: thumb,
          ts
        });
      });
    }

    const wrap = Utils.createElement('div', '', `msg-wrap ${isSelf ? 'self' : 'peer'}`);
    const bubble = Utils.createElement('div', '', 'msg-bubble');
    bubble.style.cssText = 'padding: 4px; background: transparent; border: none; box-shadow: none;';
    const img = document.createElement('img');
    img.src = dataUrl;
    img.className = 'media-preview canvas-snapshot';
    img.alt = 'Shared drawing';
    img.onclick = () => App.openLightbox(dataUrl, `Webchat-Drawing-${ts}.png`);
    bubble.appendChild(img);

    const meta = Utils.createElement('div', `Drawing · ${Utils.formatTime(ts)}`, 'msg-meta');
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
            try { await f.stream.abort(); } catch (e) {}
          } else {
            try { await f.stream.close(); } catch (e) {}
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
      App.onFileTransferComplete(id, url, !aborted, f.mime, f.name, f.size, false);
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

    let previewUrl = null;
    if (isUpload && fileObj) {
      previewUrl = URL.createObjectURL(fileObj);
      App._insertMediaPreview(el, previewUrl, fileObj.type, name);
      App.outgoingFileMeta[id] = { name, size, mime: fileObj.type || '', previewUrl };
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

  onFileTransferComplete(id, url, success, mimeType = '', filename = '', fileSize = 0, isUploadOverride = null) {
    const ui = App.fileUiCache[id];
    const box = ui ? ui.box : document.getElementById(`ui-f-${id}`);
    if (!box) return;
    const txt = ui ? ui.txt : document.getElementById(`text-${id}`);
    const bar = ui ? ui.bar : document.getElementById(`prog-${id}`);
    delete App.fileUiCache[id];

    const outMeta = App.outgoingFileMeta[id];
    delete App.outgoingFileMeta[id];
    const isUpload = isUploadOverride !== null ? isUploadOverride : Boolean(outMeta);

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
        (FileSystem.sessionFolder && url === null && !isUpload ? 'Saved' : 'Complete') +
        ' <span style="color:var(--success);">✔</span>';
    }

    const nameEl = box.querySelector('.file-name');
    const resolvedName = filename || (outMeta && outMeta.name) || (nameEl && nameEl.title) || 'download';
    const resolvedMime = mimeType || (outMeta && outMeta.mime) || '';
    const resolvedSize = fileSize || (outMeta && outMeta.size) || 0;

    if (url && !box.querySelector('.media-preview') && !box.querySelector('.media-preview-audio')) {
      App._insertMediaPreview(box, url, resolvedMime, resolvedName);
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

    // Record completed file transfer in local history (with compressed thumbnail for images)
    if (App.settings.saveHistory && App.currentPeerId) {
      const thumbSource = resolvedMime.startsWith('image/') ? url || (outMeta && outMeta.previewUrl) : null;
      const saveRecord = (thumbDataUrl) => {
        LocalStore.addMessage(App.currentPeerId, {
          id: `frec-${id}`,
          sender: isUpload ? 'self' : 'peer',
          kind: 'file',
          fileName: resolvedName,
          fileSize: resolvedSize,
          fileMime: resolvedMime,
          thumbDataUrl: thumbDataUrl || null,
          ts: Date.now()
        });
      };
      if (thumbSource) {
        LocalStore.createThumbnail(thumbSource, 240).then(saveRecord);
      } else {
        saveRecord(null);
      }
    }
  },

  onLocalScreenCastState(active, stream) {
    App.setScreenCastButtonState(active);
    const bar = document.getElementById('sharer-status-bar');
    const prevWrap = document.getElementById('sharer-annot-preview');
    const prevVid = document.getElementById('sharer-preview-video');
    if (bar) bar.classList.toggle('hidden', !active);
    if (!active && prevWrap) prevWrap.classList.add('hidden');
    if (prevVid) prevVid.srcObject = active ? stream : null;
    if (!active && window.ScreenController) {
      ScreenController.sharerStrokes = [];
      ScreenController.sharerLaserTrails = [];
      ScreenController.redrawSharerCanvas();
    }
    if (window.CompanionBridge) {
      CompanionBridge.onScreenShareState(active);
    }
    if (active) {
      App.showToast('Screen sharing started (Video only — no audio)');
    }
  },

  onScreenCastReceived(stream) {
    const cont = document.getElementById('media-container');
    if (!cont) return;
    cont.classList.remove('hidden');
    const video = document.getElementById('remote-screen');
    if (video) {
      video.muted = true; // Strictly no audio on screen share
      video.srcObject = stream;
      video.play().catch(() => {});
    }
    if (window.ScreenController) {
      ScreenController.resetTransform();
      setTimeout(() => ScreenController.syncCanvasSize(), 80);
    }
    window.scrollTo(0, 0);
  },

  onScreenCastStopped() {
    const cont = document.getElementById('media-container');
    if (cont) cont.classList.add('hidden');
    const video = document.getElementById('remote-screen');
    if (video && video.srcObject) video.srcObject = null;
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      try {
        if (document.exitFullscreen) document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      } catch (e) {}
    }
    if (window.ScreenController) ScreenController.resetAll();
  },

  // =========================================================================
  // WhatsApp-Style Audio-Only Voice Call Controller (Strictly NO Video)
  // =========================================================================

  _updateVoiceCallUI() {
    const modal = document.getElementById('voice-call-modal');
    const bar = document.getElementById('voice-call-bar');
    const incBtns = document.getElementById('vc-modal-incoming-btns');
    const outBtns = document.getElementById('vc-modal-outgoing-btns');
    const mName = document.getElementById('vc-modal-name');
    const mAvatar = document.getElementById('vc-modal-avatar');
    const mStatus = document.getElementById('vc-modal-status');
    const barLabel = document.getElementById('vc-peer-label');
    const headBtn = document.getElementById('btn-call-head');
    const menuBtn = document.getElementById('btn-voice-call');

    const peerName = App.currentContact ? LocalStore.getDisplayName(App.currentContact) : 'Peer';
    if (mName) mName.textContent = peerName;
    if (barLabel) barLabel.textContent = peerName;
    if (mAvatar) {
      mAvatar.textContent = Utils.getInitials(peerName);
      mAvatar.style.background = (App.currentContact && App.currentContact.avatarColor) || Utils.getAvatarColor(App.currentPeerId || peerName);
    }

    if (headBtn) headBtn.classList.toggle('active-green', App.callState !== 'IDLE');
    if (menuBtn) menuBtn.classList.toggle('active-green', App.callState !== 'IDLE');

    if (App.callState === 'IDLE') {
      if (modal) modal.classList.add('hidden');
      if (bar) bar.classList.add('hidden');
      const peerMuted = document.getElementById('vc-peer-muted-badge');
      if (peerMuted) peerMuted.classList.add('hidden');
    } else if (App.callState === 'INCOMING') {
      if (bar) bar.classList.add('hidden');
      if (modal) modal.classList.remove('hidden');
      if (incBtns) incBtns.classList.remove('hidden');
      if (outBtns) outBtns.classList.add('hidden');
      if (mStatus) mStatus.textContent = 'Incoming Voice Call · Audio Only';
    } else if (App.callState === 'OUTGOING') {
      if (bar) bar.classList.add('hidden');
      if (modal) modal.classList.remove('hidden');
      if (incBtns) incBtns.classList.add('hidden');
      if (outBtns) outBtns.classList.remove('hidden');
      if (mStatus) mStatus.textContent = 'Calling... · Audio Only';
    } else if (App.callState === 'ACTIVE') {
      if (modal) modal.classList.add('hidden');
      if (bar) bar.classList.remove('hidden');
    }
  },

  async startVoiceCall() {
    if (!connection) return;
    if (App.callState === 'ACTIVE') {
      App.showToast('Voice call already active');
      return;
    }
    if (App.callState === 'INCOMING') {
      App.acceptIncomingCall();
      return;
    }
    if (App.callState === 'OUTGOING') return;

    App.callState = 'OUTGOING';
    App.callMuted = false;
    App._updateVoiceCallUI();
    Synthesizer.startRingtone(false);
    connection.sendPayload(Protocol.createCallCommand(Protocol.TYPES.CALL_INVITE));
  },

  async acceptIncomingCall() {
    if (!connection || App.callState !== 'INCOMING') return;
    Synthesizer.stopRingtone();
    try {
      KeepAlive.stop();
      await connection.startVoiceAudio();
      App.callState = 'ACTIVE';
      App.callMuted = false;
      App._startCallTimer();
      App._updateVoiceCallUI();
      App._syncMuteButtonUI();
      connection.sendPayload(Protocol.createCallCommand(Protocol.TYPES.CALL_ACCEPT));
      if (window.CompanionBridge) CompanionBridge.onCallState(true);
    } catch (err) {
      App.showAlert(err.message || 'Microphone access was denied.', 'Voice Call Failed');
      App.rejectIncomingCall();
    }
  },

  rejectIncomingCall() {
    Synthesizer.stopRingtone();
    if (connection && App.callState === 'INCOMING') {
      connection.sendPayload(Protocol.createCallCommand(Protocol.TYPES.CALL_REJECT));
    }
    App.callState = 'IDLE';
    App._updateVoiceCallUI();
  },

  async endVoiceCall(notifyPeer = true) {
    const wasInCall = App.callState !== 'IDLE';
    Synthesizer.stopRingtone();
    clearInterval(App.callTimer);
    App.callTimer = null;
    App.callState = 'IDLE';
    App.callMuted = false;

    const audioEl = document.getElementById('remote-call-audio');
    if (audioEl && audioEl.srcObject) audioEl.srcObject = null;

    if (connection) {
      if (notifyPeer && wasInCall) {
        connection.sendPayload(Protocol.createCallCommand(Protocol.TYPES.CALL_END));
      }
      await connection.stopVoiceAudio(notifyPeer);
      KeepAlive.start();
    }

    App._updateVoiceCallUI();
    App._syncMuteButtonUI();
    if (window.CompanionBridge) CompanionBridge.onCallState(false);
  },

  toggleCallMute() {
    if (App.callState !== 'ACTIVE' || !connection) return;
    App.callMuted = !App.callMuted;
    connection.setVoiceMuted(App.callMuted);
    connection.sendPayload(Protocol.createCallCommand(Protocol.TYPES.CALL_MUTE, { muted: App.callMuted }));
    App._syncMuteButtonUI();
  },

  _syncMuteButtonUI() {
    const btn = document.getElementById('btn-vc-mute');
    if (!btn) return;
    btn.classList.toggle('muted', App.callMuted);
    btn.title = App.callMuted ? 'Unmute microphone' : 'Mute microphone';
  },

  _startCallTimer() {
    clearInterval(App.callTimer);
    App.callStartTime = Date.now();
    const timerEl = document.getElementById('vc-timer');
    if (timerEl) timerEl.textContent = '00:00';
    App.callTimer = setInterval(() => {
      const secs = Math.floor((Date.now() - App.callStartTime) / 1000);
      if (timerEl) {
        timerEl.textContent = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
      }
    }, 1000);
  },

  onVoiceTrackReceived(stream) {
    const audioEl = document.getElementById('remote-call-audio');
    if (!audioEl) return;
    audioEl.srcObject = stream;
    audioEl.play().catch(() => {});
  },

  async _handleCallMessage(msg) {
    if (!msg || !msg.type) return;
    if (msg.type === Protocol.TYPES.CALL_INVITE) {
      if (App.callState !== 'IDLE') {
        if (connection) connection.sendPayload(Protocol.createCallCommand(Protocol.TYPES.CALL_REJECT));
        return;
      }
      App.callState = 'INCOMING';
      App._updateVoiceCallUI();
      Synthesizer.startRingtone(true);
      if (navigator.vibrate) navigator.vibrate([180, 120, 180]);
    } else if (msg.type === Protocol.TYPES.CALL_ACCEPT) {
      if (App.callState !== 'OUTGOING' || !connection) return;
      Synthesizer.stopRingtone();
      try {
        KeepAlive.stop();
        await connection.startVoiceAudio();
        App.callState = 'ACTIVE';
        App.callMuted = false;
        App._startCallTimer();
        App._updateVoiceCallUI();
        App._syncMuteButtonUI();
        if (window.CompanionBridge) CompanionBridge.onCallState(true);
      } catch (err) {
        App.showAlert(err.message || 'Microphone access was denied.', 'Voice Call Failed');
        App.endVoiceCall(true);
      }
    } else if (msg.type === Protocol.TYPES.CALL_REJECT) {
      Synthesizer.stopRingtone();
      App.callState = 'IDLE';
      App._updateVoiceCallUI();
      App.showToast('Call declined');
    } else if (msg.type === Protocol.TYPES.CALL_END) {
      await App.endVoiceCall(false);
      App.showToast('Voice call ended');
    } else if (msg.type === Protocol.TYPES.CALL_MUTE) {
      const badge = document.getElementById('vc-peer-muted-badge');
      if (badge) badge.classList.toggle('hidden', !msg.muted);
    } else if (msg.type === Protocol.TYPES.CALL_OFFER || msg.type === Protocol.TYPES.CALL_ANSWER) {
      if (connection) await connection.handleCallSdpSignal(msg);
    }
  }
};

window.App = App;
window.onload = () => App.init();
