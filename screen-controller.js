// screen-controller.js - Top-Anchored Screen Share, Pinch-to-Zoom, Live On-Screen Chat & Live Screen Annotations

const ScreenController = {
  // Zoom / pan state
  scale: 1,
  minScale: 1,
  maxScale: 5,
  tx: 0,
  ty: 0,
  isExpanded: false,

  // On-screen live chat overlay mode: 'off' | 'left' | 'right'
  liveChatPos: 'right',

  // Annotation state
  annotActive: false,
  annotTool: 'pen', // 'pen' | 'laser'
  annotColor: '#ef4444',
  annotWidth: 4,
  strokes: [],       // Permanent pen strokes: [{ id, color, width, points: [{x,y}] }]
  laserTrails: [],   // Fading laser trails: [{ color, points: [{x,y,t}] }]
  activeStroke: null,
  _laserRaf: null,

  // Sharer preview annotation state
  sharerStrokes: [],
  sharerLaserTrails: [],
  _sharerLaserRaf: null,

  // Gesture tracking
  _pointers: new Map(),
  _pinchStartDist: 0,
  _pinchStartScale: 1,
  _pinchMidX: 0,
  _pinchMidY: 0,
  _pinchStartTx: 0,
  _pinchStartTy: 0,
  _panStartX: 0,
  _panStartY: 0,
  _panStartTx: 0,
  _panStartTy: 0,
  _isPanning: false,
  _lastTapTs: 0,
  _onSendAnnot: null,
  _boundResize: null,

  init(onSendAnnot) {
    this._onSendAnnot = onSendAnnot;
    this.resetTransform();
    this.strokes = [];
    this.laserTrails = [];
    this.sharerStrokes = [];
    this.sharerLaserTrails = [];
    this.annotActive = false;

    const container = document.getElementById('media-container');
    const viewport = document.getElementById('screen-viewport');
    const video = document.getElementById('remote-screen');
    const canvas = document.getElementById('screen-annotate-canvas');
    if (!container || !viewport || !video || !canvas) return;

    this._bindControls();
    this._bindGestures(viewport, video, canvas);
    this._applyLiveChatPos();

    video.addEventListener('loadedmetadata', () => this.syncCanvasSize());
    video.addEventListener('resize', () => this.syncCanvasSize());

    if (this._boundResize) window.removeEventListener('resize', this._boundResize);
    this._boundResize = () => {
      this._clampTransform();
      this._applyTransform();
      this.syncCanvasSize();
      this.syncSharerCanvasSize();
    };
    window.addEventListener('resize', this._boundResize);
  },

  _bindControls() {
    const btnFs = document.getElementById('btn-fullscreen-cast');
    const btnZoomIn = document.getElementById('btn-screen-zoom-in');
    const btnZoomOut = document.getElementById('btn-screen-zoom-out');
    const btnZoomReset = document.getElementById('btn-screen-zoom-reset');
    const btnExpand = document.getElementById('btn-screen-expand');
    const btnLiveChat = document.getElementById('btn-live-chat-toggle');
    const btnAnnot = document.getElementById('btn-screen-annot-toggle');
    const btnAnnotPen = document.getElementById('btn-annot-pen');
    const btnAnnotLaser = document.getElementById('btn-annot-laser');
    const btnAnnotUndo = document.getElementById('btn-annot-undo');
    const btnAnnotClear = document.getElementById('btn-annot-clear');
    const liveChatForm = document.getElementById('live-chat-quick-form');
    const liveChatInput = document.getElementById('live-chat-quick-input');

    if (btnFs) {
      btnFs.onclick = () => {
        const cont = document.getElementById('media-container');
        if (!cont) return;
        if (!document.fullscreenElement && !document.webkitFullscreenElement) {
          if (cont.requestFullscreen) cont.requestFullscreen().catch(() => {});
          else if (cont.webkitRequestFullscreen) cont.webkitRequestFullscreen();
        } else {
          if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
          else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
        }
      };
    }

    if (btnExpand) {
      btnExpand.onclick = () => {
        this.isExpanded = !this.isExpanded;
        const cont = document.getElementById('media-container');
        if (cont) cont.classList.toggle('expanded', this.isExpanded);
        btnExpand.classList.toggle('active', this.isExpanded);
        setTimeout(() => this.syncCanvasSize(), 60);
      };
    }

    if (btnZoomIn) {
      btnZoomIn.onclick = () => this.zoomBy(1.35);
    }
    if (btnZoomOut) {
      btnZoomOut.onclick = () => this.zoomBy(1 / 1.35);
    }
    if (btnZoomReset) {
      btnZoomReset.onclick = () => this.resetTransform();
    }

    if (btnLiveChat) {
      btnLiveChat.onclick = () => {
        const order = ['right', 'left', 'off'];
        const idx = order.indexOf(this.liveChatPos);
        this.liveChatPos = order[(idx + 1) % order.length];
        this._applyLiveChatPos();
        if (window.App) {
          const labels = { right: 'On-screen chat: Right', left: 'On-screen chat: Left', off: 'On-screen chat: Hidden' };
          App.showToast(labels[this.liveChatPos], 1500);
        }
      };
    }

    if (btnAnnot) {
      btnAnnot.onclick = () => this.setAnnotActive(!this.annotActive);
    }
    if (btnAnnotPen) {
      btnAnnotPen.onclick = () => {
        this.annotTool = 'pen';
        btnAnnotPen.classList.add('active');
        if (btnAnnotLaser) btnAnnotLaser.classList.remove('active');
      };
    }
    if (btnAnnotLaser) {
      btnAnnotLaser.onclick = () => {
        this.annotTool = 'laser';
        btnAnnotLaser.classList.add('active');
        if (btnAnnotPen) btnAnnotPen.classList.remove('active');
      };
    }
    if (btnAnnotUndo) {
      btnAnnotUndo.onclick = () => this.undoAnnotation(true);
    }
    if (btnAnnotClear) {
      btnAnnotClear.onclick = () => this.clearAnnotations(true);
    }

    document.querySelectorAll('.annot-swatch').forEach((sw) => {
      sw.onclick = () => {
        this.annotColor = sw.dataset.color || '#ef4444';
        document.querySelectorAll('.annot-swatch').forEach((s) => s.classList.remove('active'));
        sw.classList.add('active');
      };
    });

    if (liveChatForm && liveChatInput) {
      liveChatForm.onsubmit = (e) => {
        e.preventDefault();
        const txt = liveChatInput.value.trim();
        if (!txt) return;
        if (window.App && App.sendChatMessage) {
          App.sendChatMessage(txt);
        }
        liveChatInput.value = '';
      };
    }
  },

  setAnnotActive(active) {
    this.annotActive = Boolean(active);
    const bar = document.getElementById('screen-annot-toolbar');
    const btn = document.getElementById('btn-screen-annot-toggle');
    const viewport = document.getElementById('screen-viewport');
    if (bar) bar.classList.toggle('hidden', !this.annotActive);
    if (btn) btn.classList.toggle('active', this.annotActive);
    if (viewport) viewport.classList.toggle('annotating', this.annotActive);
    if (this.annotActive) {
      this.syncCanvasSize();
      if (window.App) App.showToast('Annotation ON — draw directly on peer screen', 1800);
    }
  },

  _applyLiveChatPos() {
    const overlay = document.getElementById('live-chat-overlay');
    const btn = document.getElementById('btn-live-chat-toggle');
    if (overlay) {
      overlay.classList.remove('pos-left', 'pos-right', 'hidden');
      if (this.liveChatPos === 'off') {
        overlay.classList.add('hidden');
      } else {
        overlay.classList.add(this.liveChatPos === 'left' ? 'pos-left' : 'pos-right');
      }
    }
    if (btn) {
      btn.classList.toggle('active', this.liveChatPos !== 'off');
      btn.title = `On-Screen Chat (${this.liveChatPos.toUpperCase()})`;
    }
  },

  pushLiveChatMessage(senderName, text, isSelf) {
    const list = document.getElementById('live-chat-messages');
    if (!list) return;
    const item = document.createElement('div');
    item.className = `live-chat-pill ${isSelf ? 'self' : 'peer'}`;
    item.innerHTML = `<span class="lcp-author">${Utils.escapeHtml(senderName)}</span><span class="lcp-text">${Utils.escapeHtml(text)}</span>`;
    list.appendChild(item);

    // Keep at most 6 live items on screen for clean YouTube-live feel
    while (list.children.length > 6) {
      list.removeChild(list.firstChild);
    }
    list.scrollTop = list.scrollHeight;

    // Gentle fade after 9s (still readable when hovered)
    setTimeout(() => {
      item.classList.add('faded');
    }, 9000);
  },

  // =========================================================================
  // Pinch-to-Zoom, Pan & Double-Tap Gestures
  // =========================================================================

  _bindGestures(viewport, video, canvas) {
    viewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      this.zoomAt(this.scale * factor, e.clientX - rect.left, e.clientY - rect.top);
    }, { passive: false });

    viewport.addEventListener('pointerdown', (e) => {
      // Ignore clicks on overlay buttons
      if (e.target.closest('button, input, form, .screen-controls-bar, .screen-annot-toolbar, #live-chat-overlay')) return;
      viewport.setPointerCapture(e.pointerId);
      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this._pointers.size === 2) {
        // Two-finger pinch always zooms/pans (cancels any 1-finger stroke)
        if (this.activeStroke) {
          this.activeStroke = null;
        }
        this._isPanning = false;
        const pts = Array.from(this._pointers.values());
        this._pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        this._pinchStartScale = this.scale;
        const rect = viewport.getBoundingClientRect();
        this._pinchMidX = ((pts[0].x + pts[1].x) / 2) - rect.left;
        this._pinchMidY = ((pts[0].y + pts[1].y) / 2) - rect.top;
        this._pinchStartTx = this.tx;
        this._pinchStartTy = this.ty;
        return;
      }

      if (this._pointers.size === 1) {
        if (this.annotActive) {
          this._startAnnotStroke(e.clientX, e.clientY, video);
          return;
        }

        // Double-tap to zoom in/reset
        const now = Date.now();
        if (now - this._lastTapTs < 280) {
          this._lastTapTs = 0;
          const rect = viewport.getBoundingClientRect();
          if (this.scale > 1.05) {
            this.resetTransform();
          } else {
            this.zoomAt(2.3, e.clientX - rect.left, e.clientY - rect.top);
          }
          return;
        }
        this._lastTapTs = now;

        if (this.scale > 1.01) {
          this._isPanning = true;
          this._panStartX = e.clientX;
          this._panStartY = e.clientY;
          this._panStartTx = this.tx;
          this._panStartTy = this.ty;
        }
      }
    });

    viewport.addEventListener('pointermove', (e) => {
      if (!this._pointers.has(e.pointerId)) return;
      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this._pointers.size === 2) {
        e.preventDefault();
        const pts = Array.from(this._pointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        const rect = viewport.getBoundingClientRect();
        const midX = ((pts[0].x + pts[1].x) / 2) - rect.left;
        const midY = ((pts[0].y + pts[1].y) / 2) - rect.top;

        const nextScale = Math.max(this.minScale, Math.min(this.maxScale, this._pinchStartScale * (dist / this._pinchStartDist)));
        const ratio = nextScale / this._pinchStartScale;
        this.scale = nextScale;
        this.tx = midX - (this._pinchMidX - this._pinchStartTx) * ratio;
        this.ty = midY - (this._pinchMidY - this._pinchStartTy) * ratio;
        this._clampTransform();
        this._applyTransform();
        return;
      }

      if (this._pointers.size === 1) {
        if (this.annotActive && this.activeStroke) {
          e.preventDefault();
          this._extendAnnotStroke(e.clientX, e.clientY, video);
        } else if (this._isPanning) {
          e.preventDefault();
          this.tx = this._panStartTx + (e.clientX - this._panStartX);
          this.ty = this._panStartTy + (e.clientY - this._panStartY);
          this._clampTransform();
          this._applyTransform();
        }
      }
    });

    const endPointer = (e) => {
      this._pointers.delete(e.pointerId);
      if (this._pointers.size < 2) {
        this._pinchStartDist = 0;
      }
      if (this._pointers.size === 0) {
        this._isPanning = false;
        if (this.activeStroke) {
          this._finishAnnotStroke();
        }
      }
    };

    viewport.addEventListener('pointerup', endPointer);
    viewport.addEventListener('pointercancel', endPointer);
  },

  zoomBy(factor) {
    const viewport = document.getElementById('screen-viewport');
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    this.zoomAt(this.scale * factor, rect.width / 2, rect.height / 2);
  },

  zoomAt(targetScale, cx, cy) {
    const next = Math.max(this.minScale, Math.min(this.maxScale, targetScale));
    const ratio = next / this.scale;
    this.scale = next;
    this.tx = cx - (cx - this.tx) * ratio;
    this.ty = cy - (cy - this.ty) * ratio;
    this._clampTransform();
    this._applyTransform();
  },

  resetTransform() {
    this.scale = 1;
    this.tx = 0;
    this.ty = 0;
    this._applyTransform();
  },

  _clampTransform() {
    const viewport = document.getElementById('screen-viewport');
    if (!viewport) return;
    const w = viewport.clientWidth || 1;
    const h = viewport.clientHeight || 1;
    if (this.scale <= 1.01) {
      this.scale = 1;
      this.tx = 0;
      this.ty = 0;
      return;
    }
    const minTx = w - w * this.scale;
    const minTy = h - h * this.scale;
    this.tx = Math.max(minTx, Math.min(0, this.tx));
    this.ty = Math.max(minTy, Math.min(0, this.ty));
  },

  _applyTransform() {
    const stage = document.getElementById('screen-stage');
    if (stage) {
      stage.style.transform = `translate3d(${this.tx.toFixed(1)}px, ${this.ty.toFixed(1)}px, 0) scale(${this.scale.toFixed(3)})`;
    }
    const badge = document.getElementById('screen-zoom-badge');
    if (badge) {
      badge.textContent = `${this.scale.toFixed(1)}x`;
      badge.classList.toggle('zoomed', this.scale > 1.04);
    }
  },

  // =========================================================================
  // Letterbox-Aware Normalized Coordinate Mapping (0..1 on real video frame)
  // =========================================================================

  _getVideoContentRect(video) {
    const rect = video.getBoundingClientRect();
    const vw = video.videoWidth || 16;
    const vh = video.videoHeight || 9;
    const videoRatio = vw / vh;
    const boxRatio = (rect.width || 1) / (rect.height || 1);

    let drawW = rect.width;
    let drawH = rect.height;
    let offsetX = 0;
    let offsetY = 0;

    if (boxRatio > videoRatio) {
      drawH = rect.height;
      drawW = drawH * videoRatio;
      offsetX = (rect.width - drawW) / 2;
    } else {
      drawW = rect.width;
      drawH = drawW / videoRatio;
      offsetY = (rect.height - drawH) / 2;
    }

    return {
      left: rect.left + offsetX,
      top: rect.top + offsetY,
      width: Math.max(1, drawW),
      height: Math.max(1, drawH)
    };
  },

  _clientToNormalized(clientX, clientY, video) {
    const r = this._getVideoContentRect(video);
    const nx = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    const ny = Math.max(0, Math.min(1, (clientY - r.top) / r.height));
    return { x: Number(nx.toFixed(4)), y: Number(ny.toFixed(4)) };
  },

  syncCanvasSize() {
    const stage = document.getElementById('screen-stage');
    const canvas = document.getElementById('screen-annotate-canvas');
    if (!stage || !canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(stage.clientWidth * dpr));
    const h = Math.max(1, Math.round(stage.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    this.redrawViewerCanvas();
  },

  syncSharerCanvasSize() {
    const canvas = document.getElementById('sharer-annot-canvas');
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    this.redrawSharerCanvas();
  },

  _startAnnotStroke(clientX, clientY, video) {
    const pt = this._clientToNormalized(clientX, clientY, video);
    const id = Utils.generateId().slice(0, 8);
    const isLaser = this.annotTool === 'laser';
    this.activeStroke = {
      id,
      tool: this.annotTool,
      color: this.annotColor,
      width: isLaser ? 6 : this.annotWidth,
      points: [{ x: pt.x, y: pt.y, t: Date.now() }]
    };

    if (isLaser) {
      this.laserTrails.push(this.activeStroke);
      this._ensureLaserLoop();
    } else {
      this.strokes.push(this.activeStroke);
    }

    this.redrawViewerCanvas();
    if (this._onSendAnnot) {
      this._onSendAnnot(Protocol.createAnnotCommand(Protocol.TYPES.ANNOT_START, {
        id,
        tool: this.annotTool,
        color: this.annotColor,
        width: this.activeStroke.width,
        x: pt.x,
        y: pt.y
      }));
    }
  },

  _extendAnnotStroke(clientX, clientY, video) {
    if (!this.activeStroke) return;
    const pt = this._clientToNormalized(clientX, clientY, video);
    const last = this.activeStroke.points[this.activeStroke.points.length - 1];
    if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.0025) return;

    this.activeStroke.points.push({ x: pt.x, y: pt.y, t: Date.now() });
    this.redrawViewerCanvas();
    if (this._onSendAnnot) {
      this._onSendAnnot(Protocol.createAnnotCommand(Protocol.TYPES.ANNOT_PT, {
        id: this.activeStroke.id,
        x: pt.x,
        y: pt.y
      }));
    }
  },

  _finishAnnotStroke() {
    if (!this.activeStroke) return;
    const id = this.activeStroke.id;
    this.activeStroke = null;
    if (this._onSendAnnot) {
      this._onSendAnnot(Protocol.createAnnotCommand(Protocol.TYPES.ANNOT_END, { id }));
    }
  },

  undoAnnotation(emit = true) {
    if (this.strokes.length > 0) {
      this.strokes.pop();
      this.redrawViewerCanvas();
    }
    if (emit && this._onSendAnnot) {
      this._onSendAnnot(Protocol.createAnnotCommand(Protocol.TYPES.ANNOT_UNDO));
    }
  },

  clearAnnotations(emit = true) {
    this.strokes = [];
    this.laserTrails = [];
    this.redrawViewerCanvas();
    if (emit && this._onSendAnnot) {
      this._onSendAnnot(Protocol.createAnnotCommand(Protocol.TYPES.ANNOT_CLEAR));
    }
  },

  _drawStrokesOnCanvas(canvas, videoOrNull, strokes, laserTrails) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Map normalized (0..1) into canvas pixels matching object-fit: contain box
    let ox = 0;
    let oy = 0;
    let dw = canvas.width;
    let dh = canvas.height;

    if (videoOrNull && videoOrNull.videoWidth && videoOrNull.videoHeight) {
      const videoRatio = videoOrNull.videoWidth / videoOrNull.videoHeight;
      const boxRatio = canvas.width / Math.max(1, canvas.height);
      if (boxRatio > videoRatio) {
        dh = canvas.height;
        dw = dh * videoRatio;
        ox = (canvas.width - dw) / 2;
      } else {
        dw = canvas.width;
        dh = dw / videoRatio;
        oy = (canvas.height - dh) / 2;
      }
    }

    const scaleFactor = Math.max(1, dw / 900);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const renderStroke = (st, alpha = 1) => {
      if (!st.points || !st.points.length) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = st.color || '#ef4444';
      ctx.lineWidth = (st.width || 4) * scaleFactor;
      if (st.tool === 'laser') {
        ctx.shadowColor = st.color || '#ef4444';
        ctx.shadowBlur = 12 * scaleFactor;
      }
      ctx.beginPath();
      const p0 = st.points[0];
      ctx.moveTo(ox + p0.x * dw, oy + p0.y * dh);
      for (let i = 1; i < st.points.length; i++) {
        const p = st.points[i];
        ctx.lineTo(ox + p.x * dw, oy + p.y * dh);
      }
      if (st.points.length === 1) {
        ctx.lineTo(ox + p0.x * dw + 0.5, oy + p0.y * dh + 0.5);
      }
      ctx.stroke();
      ctx.restore();
    };

    for (const st of strokes) renderStroke(st, 0.94);

    const now = Date.now();
    const LASER_TTL = 1800;
    for (let i = laserTrails.length - 1; i >= 0; i--) {
      const tr = laserTrails[i];
      const lastT = tr.points.length ? tr.points[tr.points.length - 1].t : 0;
      const age = now - lastT;
      if (age > LASER_TTL) {
        laserTrails.splice(i, 1);
        continue;
      }
      const alpha = Math.max(0, 1 - age / LASER_TTL);
      renderStroke(tr, alpha);
    }
  },

  redrawViewerCanvas() {
    const canvas = document.getElementById('screen-annotate-canvas');
    const video = document.getElementById('remote-screen');
    this._drawStrokesOnCanvas(canvas, video, this.strokes, this.laserTrails);
  },

  redrawSharerCanvas() {
    const canvas = document.getElementById('sharer-annot-canvas');
    const video = document.getElementById('sharer-preview-video');
    this._drawStrokesOnCanvas(canvas, video, this.sharerStrokes, this.sharerLaserTrails);
  },

  _ensureLaserLoop() {
    if (this._laserRaf) return;
    const tick = () => {
      if (this.laserTrails.length === 0) {
        this._laserRaf = null;
        return;
      }
      this.redrawViewerCanvas();
      this._laserRaf = requestAnimationFrame(tick);
    };
    this._laserRaf = requestAnimationFrame(tick);
  },

  _ensureSharerLaserLoop() {
    if (this._sharerLaserRaf) return;
    const tick = () => {
      if (this.sharerLaserTrails.length === 0) {
        this._sharerLaserRaf = null;
        return;
      }
      this.redrawSharerCanvas();
      this._sharerLaserRaf = requestAnimationFrame(tick);
    };
    this._sharerLaserRaf = requestAnimationFrame(tick);
  },

  // Called on the Sharer side when viewer sends annotation commands
  handleIncomingAnnotation(msg) {
    if (!msg || !msg.type) return;

    // Forward to Windows Tauri Companion for transparent click-through desktop overlay
    if (window.CompanionBridge) {
      CompanionBridge.sendAnnotation(msg);
    }

    if (msg.type === Protocol.TYPES.ANNOT_START) {
      const st = {
        id: msg.id,
        tool: msg.tool || 'pen',
        color: msg.color || '#ef4444',
        width: msg.width || 4,
        points: [{ x: msg.x, y: msg.y, t: Date.now() }]
      };
      if (st.tool === 'laser') {
        this.sharerLaserTrails.push(st);
        this._ensureSharerLaserLoop();
      } else {
        this.sharerStrokes.push(st);
      }
      this.syncSharerCanvasSize();
      this.redrawSharerCanvas();
    } else if (msg.type === Protocol.TYPES.ANNOT_PT) {
      const list = [...this.sharerStrokes, ...this.sharerLaserTrails];
      const st = list.find((s) => s.id === msg.id);
      if (st) {
        st.points.push({ x: msg.x, y: msg.y, t: Date.now() });
        this.redrawSharerCanvas();
      }
    } else if (msg.type === Protocol.TYPES.ANNOT_UNDO) {
      if (this.sharerStrokes.length > 0) {
        this.sharerStrokes.pop();
        this.redrawSharerCanvas();
      }
    } else if (msg.type === Protocol.TYPES.ANNOT_CLEAR) {
      this.sharerStrokes = [];
      this.sharerLaserTrails = [];
      this.redrawSharerCanvas();
    }
  },

  resetAll() {
    this.resetTransform();
    this.setAnnotActive(false);
    this.strokes = [];
    this.laserTrails = [];
    this.sharerStrokes = [];
    this.sharerLaserTrails = [];
    this.isExpanded = false;
    const cont = document.getElementById('media-container');
    if (cont) cont.classList.remove('expanded');
    const list = document.getElementById('live-chat-messages');
    if (list) list.innerHTML = '';
    this.redrawViewerCanvas();
    this.redrawSharerCanvas();
  }
};

window.ScreenController = ScreenController;
