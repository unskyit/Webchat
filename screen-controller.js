// screen-controller.js - Top-Anchored Screen Share & Smooth Mobile Pinch-to-Zoom / Pan (v17)

const ScreenController = {
  scale: 1,
  minScale: 1,
  maxScale: 5,
  tx: 0,
  ty: 0,
  isExpanded: false,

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
  _boundResize: null,

  init() {
    this.resetTransform();

    const container = document.getElementById('media-container');
    const viewport = document.getElementById('screen-viewport');
    if (!container || !viewport) return;

    this._bindControls();
    this._bindGestures(viewport);

    if (this._boundResize) window.removeEventListener('resize', this._boundResize);
    this._boundResize = () => {
      this._clampTransform();
      this._applyTransform();
    };
    window.addEventListener('resize', this._boundResize);
  },

  _bindControls() {
    const btnFs = document.getElementById('btn-fullscreen-cast');
    const btnZoomIn = document.getElementById('btn-screen-zoom-in');
    const btnZoomOut = document.getElementById('btn-screen-zoom-out');
    const btnZoomReset = document.getElementById('btn-screen-zoom-reset');
    const btnExpand = document.getElementById('btn-screen-expand');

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
        this._clampTransform();
        this._applyTransform();
      };
    }

    if (btnZoomIn) btnZoomIn.onclick = () => this.zoomBy(1.35);
    if (btnZoomOut) btnZoomOut.onclick = () => this.zoomBy(1 / 1.35);
    if (btnZoomReset) btnZoomReset.onclick = () => this.resetTransform();
  },

  _bindGestures(viewport) {
    viewport.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = viewport.getBoundingClientRect();
        const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
        this.zoomAt(this.scale * factor, e.clientX - rect.left, e.clientY - rect.top);
      },
      { passive: false }
    );

    viewport.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, .screen-controls-bar')) return;
      viewport.setPointerCapture(e.pointerId);
      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this._pointers.size === 2) {
        this._isPanning = false;
        const pts = Array.from(this._pointers.values());
        this._pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        this._pinchStartScale = this.scale;
        const rect = viewport.getBoundingClientRect();
        this._pinchMidX = (pts[0].x + pts[1].x) / 2 - rect.left;
        this._pinchMidY = (pts[0].y + pts[1].y) / 2 - rect.top;
        this._pinchStartTx = this.tx;
        this._pinchStartTy = this.ty;
        return;
      }

      if (this._pointers.size === 1) {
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
        const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
        const midY = (pts[0].y + pts[1].y) / 2 - rect.top;

        const nextScale = Math.max(
          this.minScale,
          Math.min(this.maxScale, this._pinchStartScale * (dist / this._pinchStartDist))
        );
        const ratio = nextScale / this._pinchStartScale;
        this.scale = nextScale;
        this.tx = midX - (this._pinchMidX - this._pinchStartTx) * ratio;
        this.ty = midY - (this._pinchMidY - this._pinchStartTy) * ratio;
        this._clampTransform();
        this._applyTransform();
        return;
      }

      if (this._pointers.size === 1 && this._isPanning) {
        e.preventDefault();
        this.tx = this._panStartTx + (e.clientX - this._panStartX);
        this.ty = this._panStartTy + (e.clientY - this._panStartY);
        this._clampTransform();
        this._applyTransform();
      }
    });

    const endPointer = (e) => {
      this._pointers.delete(e.pointerId);
      if (this._pointers.size < 2) this._pinchStartDist = 0;
      if (this._pointers.size === 0) this._isPanning = false;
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

  resetAll() {
    this.resetTransform();
    this.isExpanded = false;
    const cont = document.getElementById('media-container');
    if (cont) cont.classList.remove('expanded');
  }
};

window.ScreenController = ScreenController;
