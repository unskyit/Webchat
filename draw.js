// draw.js - High-DPI Resolution-Independent Collaborative Canvas Controller

const DrawController = {
  canvas: null,
  ctx: null,
  isActive: false,
  isDrawing: false,
  currentMode: null,
  color: '#ef4444',
  width: 4,
  myStrokes: [],
  redoStack: [],
  peerStrokes: [],
  activeStrokeId: null,
  activeStroke: null,
  onSendCommand: null,
  _resizeHandler: null,
  _cssWidth: 1,
  _cssHeight: 1,

  init(canvasId, onSendCommand) {
    this.canvas = document.getElementById(canvasId);
    if (!this.canvas) return;
    this.ctx = this.canvas.getContext('2d');
    this.onSendCommand = onSendCommand;
    this.myStrokes = [];
    this.redoStack = [];
    this.peerStrokes = [];
    this.isActive = false;
    this.isDrawing = false;

    this.resize();
    if (this._resizeHandler) {
      window.removeEventListener('resize', this._resizeHandler);
    }
    this._resizeHandler = () => this.resize();
    window.addEventListener('resize', this._resizeHandler);

    const start = (e) => this.startDraw(this.getPos(e));
    const move = (e) => this.draw(this.getPos(e));
    const end = () => this.endDraw();

    this.canvas.addEventListener('mousedown', start);
    this.canvas.addEventListener('mousemove', move);
    this.canvas.addEventListener('mouseup', end);
    this.canvas.addEventListener('mouseout', end);
    this.canvas.addEventListener(
      'touchstart',
      (e) => {
        if (this.isActive) e.preventDefault();
        if (e.touches && e.touches[0]) start(e.touches[0]);
      },
      { passive: false }
    );
    this.canvas.addEventListener(
      'touchmove',
      (e) => {
        if (this.isActive) e.preventDefault();
        if (e.touches && e.touches[0]) move(e.touches[0]);
      },
      { passive: false }
    );
    this.canvas.addEventListener('touchend', end);

    const colorPicker = document.getElementById('draw-color-picker');
    const swatches = document.querySelectorAll('.draw-swatch');

    const applyColor = (hex) => {
      this.setColor(hex);
      if (colorPicker) colorPicker.value = hex;
      swatches.forEach((s) => s.classList.toggle('active', s.dataset.color?.toLowerCase() === hex.toLowerCase()));
    };

    if (colorPicker) {
      this.color = colorPicker.value || '#ef4444';
      colorPicker.addEventListener('input', (e) => applyColor(e.target.value));
    }

    swatches.forEach((swatch) => {
      swatch.addEventListener('click', () => {
        if (swatch.dataset.color) applyColor(swatch.dataset.color);
      });
    });

    const sizeBtns = document.querySelectorAll('.brush-size-btn');
    sizeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        sizeBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.width = parseInt(btn.dataset.size, 10) || 4;
      });
    });
  },

  resize() {
    if (!this.canvas || !this.canvas.parentElement) return;
    const parent = this.canvas.parentElement;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this._cssWidth = Math.max(parent.clientWidth, 1);
    this._cssHeight = Math.max(parent.clientHeight, 1);
    this.canvas.width = Math.round(this._cssWidth * dpr);
    this.canvas.height = Math.round(this._cssHeight * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.render();
  },

  toggle(state, mode = 'chat') {
    if (!this.canvas) return;
    this.isActive = state;
    this.currentMode = state ? mode : null;
    this.canvas.classList.toggle('active', state);

    const chatLog = document.getElementById('chat-log');
    if (state && mode === 'canvas') {
      this.canvas.classList.add('solid');
      if (chatLog) chatLog.classList.add('fade-out');
    } else {
      this.canvas.classList.remove('solid');
      if (chatLog) chatLog.classList.remove('fade-out');
    }
  },

  setColor(hex) {
    this.color = hex;
  },

  getPos(e) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / Math.max(rect.width, 1),
      y: (e.clientY - rect.top) / Math.max(rect.height, 1)
    };
  },

  startDraw(pos) {
    if (!this.isActive) return;
    this.isDrawing = true;
    this.redoStack = [];
    this.activeStrokeId = Utils.generateId();
    const pt = { x: pos.x, y: pos.y };

    this.activeStroke = { id: this.activeStrokeId, c: this.color, w: this.width, p: [pt] };
    this.myStrokes.push(this.activeStroke);

    if (this.onSendCommand) {
      this.onSendCommand(
        JSON.stringify({
          v: Protocol.VERSION,
          type: Protocol.TYPES.DRAW_START,
          id: this.activeStrokeId,
          c: this.color,
          w: this.width,
          p: pt
        })
      );
    }
  },

  draw(pos) {
    if (!this.isDrawing || !this.activeStroke) return;
    const pt = { x: pos.x, y: pos.y };
    this.activeStroke.p.push(pt);

    const prev = this.activeStroke.p[this.activeStroke.p.length - 2];
    this.ctx.beginPath();
    this.ctx.moveTo(prev.x * this._cssWidth, prev.y * this._cssHeight);
    this.ctx.lineTo(pt.x * this._cssWidth, pt.y * this._cssHeight);
    this.ctx.strokeStyle = this.color;
    this.ctx.lineWidth = this.width;
    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';
    this.ctx.stroke();

    if (this.onSendCommand) {
      this.onSendCommand(
        JSON.stringify({
          v: Protocol.VERSION,
          type: Protocol.TYPES.DRAW_PT,
          id: this.activeStrokeId,
          p: pt
        })
      );
    }
  },

  endDraw() {
    if (!this.isDrawing) return;
    this.isDrawing = false;
    this.activeStroke = null;
  },

  handleNetworkCommand(msg) {
    if (!this.ctx) return;
    if (msg.type === Protocol.TYPES.DRAW_START) {
      this.peerStrokes.push({ id: msg.id, c: msg.c, w: msg.w, p: [msg.p] });
    } else if (msg.type === Protocol.TYPES.DRAW_PT) {
      const s = this.peerStrokes.find((st) => st.id === msg.id);
      if (s) {
        s.p.push(msg.p);
        const prev = s.p[s.p.length - 2];
        this.ctx.beginPath();
        this.ctx.moveTo(prev.x * this._cssWidth, prev.y * this._cssHeight);
        this.ctx.lineTo(msg.p.x * this._cssWidth, msg.p.y * this._cssHeight);
        this.ctx.strokeStyle = s.c;
        this.ctx.lineWidth = s.w;
        this.ctx.lineCap = 'round';
        this.ctx.lineJoin = 'round';
        this.ctx.stroke();
      }
    } else if (msg.type === Protocol.TYPES.DRAW_UNDO) {
      this.peerStrokes.pop();
      this.render();
    } else if (msg.type === Protocol.TYPES.DRAW_CLEAR) {
      this.peerStrokes = [];
      this.render();
    }
  },

  _exportFlatCanvas() {
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = this.canvas.width;
    tempCanvas.height = this.canvas.height;
    const tCtx = tempCanvas.getContext('2d');
    tCtx.fillStyle = document.body.classList.contains('dark-mode') ? '#09090b' : '#ffffff';
    tCtx.fillRect(0, 0, tempCanvas.width, tempCanvas.height);
    tCtx.drawImage(this.canvas, 0, 0);
    return tempCanvas;
  },

  download() {
    if (!this.canvas || (this.myStrokes.length === 0 && this.peerStrokes.length === 0)) {
      if (window.App && App.showToast) App.showToast('Draw something first');
      return;
    }
    const link = document.createElement('a');
    link.download = `Webchat-Drawing-${Date.now()}.png`;
    link.href = this._exportFlatCanvas().toDataURL('image/png');
    link.click();
  },

  async share() {
    if (!this.canvas || (this.myStrokes.length === 0 && this.peerStrokes.length === 0)) {
      if (window.App && App.showToast) App.showToast('Draw something first');
      return;
    }
    const tempCanvas = this._exportFlatCanvas();
    tempCanvas.toBlob(async (blob) => {
      if (!blob) return;
      const file = new File([blob], `Webchat-Drawing-${Date.now()}.png`, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: 'Shared Drawing' });
        } catch (err) {
          if (err && err.name !== 'AbortError') console.error('Share failed:', err);
        }
      } else {
        App.showAlert('Native sharing is not supported on this browser. Use Save PNG instead.', 'Unsupported');
      }
    });
  },

  sendAsMessage(isPeer = false) {
    if (!this.canvas) return;
    if (this.myStrokes.length === 0 && this.peerStrokes.length === 0) {
      this.clear(false);
      return;
    }
    const dataUrl = this.canvas.toDataURL('image/png');
    App.renderDrawingMessage(dataUrl, !isPeer);

    if (!isPeer && this.onSendCommand) {
      this.onSendCommand(JSON.stringify({ v: Protocol.VERSION, type: Protocol.TYPES.DRAW_FINISH }));
    }

    this.clear(false);
  },

  undo(isSelf) {
    if (isSelf) {
      if (this.myStrokes.length === 0) return;
      const popped = this.myStrokes.pop();
      this.redoStack.push(popped);
      if (this.onSendCommand) this.onSendCommand(Protocol.createDrawCommand(Protocol.TYPES.DRAW_UNDO));
    }
    this.render();
  },

  redo() {
    if (this.redoStack.length === 0) return;
    const stroke = this.redoStack.pop();
    this.myStrokes.push(stroke);
    if (this.onSendCommand && stroke.p && stroke.p.length > 0) {
      this.onSendCommand(
        JSON.stringify({
          v: Protocol.VERSION,
          type: Protocol.TYPES.DRAW_START,
          id: stroke.id,
          c: stroke.c,
          w: stroke.w,
          p: stroke.p[0]
        })
      );
      for (let i = 1; i < stroke.p.length; i++) {
        this.onSendCommand(
          JSON.stringify({
            v: Protocol.VERSION,
            type: Protocol.TYPES.DRAW_PT,
            id: stroke.id,
            p: stroke.p[i]
          })
        );
      }
    }
    this.render();
  },

  clearCanvasOnly(isSelf) {
    this.myStrokes = [];
    this.redoStack = [];
    this.peerStrokes = [];
    this.render();
    if (isSelf && this.onSendCommand) {
      this.onSendCommand(Protocol.createDrawCommand(Protocol.TYPES.DRAW_CLEAR));
    }
  },

  clear(isSelf) {
    this.myStrokes = [];
    this.redoStack = [];
    this.peerStrokes = [];
    this.render();
    this.toggle(false);

    if (isSelf && this.onSendCommand) {
      this.onSendCommand(Protocol.createDrawCommand(Protocol.TYPES.DRAW_CLEAR));
    }

    const tb = document.getElementById('draw-toolbar');
    if (tb) {
      tb.classList.add('hidden');
      tb.classList.remove('collapsed');
    }
    const btnCanvas = document.getElementById('btn-draw-canvas');
    const btnChat = document.getElementById('btn-draw-chat');
    if (btnCanvas) btnCanvas.classList.remove('active-green');
    if (btnChat) btnChat.classList.remove('active-green');
  },

  render() {
    if (!this.ctx || !this.canvas) return;
    this.ctx.clearRect(0, 0, this._cssWidth, this._cssHeight);
    const drawPath = (s) => {
      if (!s.p || s.p.length < 2) return;
      this.ctx.beginPath();
      this.ctx.moveTo(s.p[0].x * this._cssWidth, s.p[0].y * this._cssHeight);
      for (let i = 1; i < s.p.length; i++) {
        this.ctx.lineTo(s.p[i].x * this._cssWidth, s.p[i].y * this._cssHeight);
      }
      this.ctx.strokeStyle = s.c;
      this.ctx.lineWidth = s.w;
      this.ctx.lineCap = 'round';
      this.ctx.lineJoin = 'round';
      this.ctx.stroke();
    };
    this.peerStrokes.forEach(drawPath);
    this.myStrokes.forEach(drawPath);
  }
};
